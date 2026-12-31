import { sql } from 'drizzle-orm';

import type { DbService } from '@/backend/data/db/DbService';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { SafeNameSchema, type FileEntry } from '@/shared/data/types/file';
import { fileNameKey, workspacePathSegments } from '@/shared/data/types/fileLibrary';

type WorkspaceSource = Pick<FileEntry, 'id' | 'filename' | 'size' | 'mediaType' | 'updatedAt'> & {
  libraryFileId: string;
};
export type WorkspaceTree = {
  workspaceId: string;
  folders: ReadonlyMap<string, string>;
  files: ReadonlyMap<string, WorkspaceSource>;
  attributes: ReadonlyMap<string, { mode: number; target?: string }>;
};
export type WorkspaceEdit =
  | { op: 'move'; from: string; path: string }
  | { op: 'trash'; path: string }
  | { op: 'attributes'; path: string; mode: number; target?: string };

export const attributePrefix = 'linux.attributes.';

export async function readWorkspaceTree(
  sqlite: ReturnType<DbService['getSqlite']>,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WorkspaceTree> {
  const rows = await readSqliteRows<
    ({ path: string; id: string; filename: null } | ({ path: string } & WorkspaceSource)) & {
      mode: number | null;
      target: string | null;
    }
  >(
    sqlite,
    sql`WITH RECURSIVE tree(id,path) AS (
      SELECT id, '' FROM file_folder WHERE id = ${workspaceId} AND deleted_at IS NULL
      UNION ALL
      SELECT f.id, t.path || f.name || '/' FROM file_folder f JOIN tree t ON f.parent_id = t.id
      WHERE f.deleted_at IS NULL
    ), items AS (
    SELECT path, id, NULL AS filename, NULL AS size, NULL AS updatedAt, NULL AS mediaType, NULL AS libraryFileId FROM tree
    UNION ALL
    SELECT t.path || f.name, e.id, e.filename, e.size, e.updated_at, e.media_type, f.id
    FROM tree t JOIN library_file f ON f.folder_id = t.id
    JOIN file_entry e ON f.current_entry_id = e.id
    WHERE f.deleted_at IS NULL AND e.deleted_at IS NULL)
    SELECT items.*, json_extract(a.value,'$.mode') AS mode,json_extract(a.value,'$.target') AS target
    FROM items LEFT JOIN app_state a ON a.key = ${attributePrefix} || items.id`,
    signal,
  );
  const folders = new Map<string, string>();
  const files = new Map<string, WorkspaceSource>();
  const attributes = new Map<string, { mode: number; target?: string }>();
  for (const row of rows) {
    const path = row.filename === null ? row.path.slice(0, -1) : row.path;
    if (row.filename === null) folders.set(path, row.id);
    else files.set(path, row);
    if (row.mode != null)
      attributes.set(path, {
        mode: row.mode,
        ...(row.target !== null ? { target: row.target } : {}),
      });
  }
  if (!folders.has('')) throw DataApiErrorFactory.notFound('FileFolder', workspaceId);
  return { workspaceId, folders, files, attributes };
}

export function workspaceDestination(path: string) {
  const parts = workspacePathSegments(path);
  if (
    !parts.length ||
    parts.join('/') !== path ||
    path !== path.normalize('NFC') ||
    parts.some((part) => part.trim() !== part)
  )
    throw DataApiErrorFactory.invalidOperation(
      'workspace path',
      'Expected a canonical project path.',
    );
  const name = SafeNameSchema.parse(parts.pop());
  return { name, parent: parts.join('/') };
}

// Reconcile final identities, including swaps. A concurrent new child must never be
// trashed or moved just because its parent was in a command's older snapshot.
export function planWorkspaceEdits(
  tree: WorkspaceTree,
  current: WorkspaceTree,
  edits: readonly WorkspaceEdit[],
) {
  const conflict = (): never => {
    throw DataApiErrorFactory.conflict('Project changed during the command.');
  };
  const changes = new Map<string, string | null>();
  const attributes = new Map<string, { mode: number; target?: string }>();
  for (const edit of edits) {
    workspaceDestination(edit.path);
    if (edit.op === 'attributes') {
      attributes.set(edit.path, { mode: edit.mode, target: edit.target });
      continue;
    }
    const from = edit.op === 'move' ? edit.from : edit.path;
    if (!from || changes.has(from) || (!tree.folders.has(from) && !tree.files.has(from)))
      conflict();
    changes.set(from, edit.op === 'move' ? edit.path : null);
  }
  const names = new Set<string>();
  const folders = new Map<string, string>([['', tree.workspaceId]]);
  const files = new Map<string, WorkspaceSource>();
  function finalPath(path: string) {
    const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    if (changes.has(parent) && !changes.has(path)) conflict();
    if (
      (changes.size || attributes.has(path)) &&
      current.attributes.get(path)?.mode !== tree.attributes.get(path)?.mode
    )
      conflict();
    const to = changes.has(path) ? changes.get(path)! : path;
    if (to === null) return null;
    const key = fileNameKey(to);
    if (names.has(key)) conflict();
    names.add(key);
    return to;
  }
  // Only structural changes require the complete subtree to still match.
  if (
    changes.size &&
    (tree.folders.size !== current.folders.size || tree.files.size !== current.files.size)
  )
    conflict();
  for (const [path, id] of tree.folders) {
    if (!path) continue;
    if ((changes.size || attributes.has(path)) && current.folders.get(path) !== id) conflict();
    const dest = finalPath(path);
    if (dest !== null) folders.set(dest, id);
  }
  for (const [path, entry] of tree.files) {
    const live = current.files.get(path);
    if (
      (changes.size || attributes.has(path)) &&
      (live?.id !== entry.id || live.updatedAt !== entry.updatedAt)
    )
      conflict();
    const dest = finalPath(path);
    if (dest !== null) files.set(dest, entry);
  }
  const removed = [...changes].filter(([, to]) => to === null).map(([from]) => from);
  const roots = removed.filter(
    (path) => changes.get(path.slice(0, Math.max(0, path.lastIndexOf('/')))) !== null,
  );
  return { folders, files, changes, attributes, roots, names };
}
