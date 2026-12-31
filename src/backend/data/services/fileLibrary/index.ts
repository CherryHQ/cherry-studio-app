import { and, desc, eq, getTableColumns, inArray, isNull, or, sql } from 'drizzle-orm';
import * as z from 'zod';

import { application } from '@/backend/core/application';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { readSqliteRows, sqliteSelection } from '@/backend/data/db/readSqliteRows';
import {
  agentSessionTable,
  appStateTable,
  agentTable,
  fileEntryTable,
  fileFolderTable,
  libraryFileTable,
  monotonicUpdateTimestamp,
  type FileEntryRow,
  type FileFolderRow,
  type LibraryFileRow,
} from '@/backend/data/db/schemas';
import { publishFileEntryChanges } from '@/backend/data/fileEntryChanges';
import { DataApiErrorFactory, toDataApiError } from '@/shared/data/api/errors';
import type { TrashItem, TrashKind } from '@/shared/data/api/schemas/trash';
import type { CursorPaginationResponse } from '@/shared/data/api/types';
import { type FileEntry, type FileEntryId, FileEntryIdSchema } from '@/shared/data/types/file';
import {
  FileFolderSchema,
  LibraryFileSchema,
  fileNameKey,
  workspacePathSegments,
  type FileFolder,
  type FileMoveResult,
  type LibraryFile,
} from '@/shared/data/types/fileLibrary';

import { FileEntryService, rowToFileEntry } from '../fileEntry';
import {
  availableLibraryName,
  placeLibraryVersion,
  requireActiveFolder,
  requireWorkspaceDestination,
} from '../utils/fileLibraryRows';
import {
  asNumericKey,
  decodeListCursor,
  encodeCursor,
  keysetOrdering,
} from '../utils/keysetCursor';
import {
  attributePrefix,
  readWorkspaceTree,
  workspaceDestination,
  planWorkspaceEdits,
  type WorkspaceTree,
  type WorkspaceEdit,
} from './workspace';

export type { WorkspaceEdit, WorkspaceTree } from './workspace';

const workspaceCommitKey = 'linux.lastPublication';

type LibraryListRow = FileEntryRow & {
  fileId: string;
  folderId: string | null;
  fileName: string;
  fileUpdatedAt: number;
  versionCount: number;
};

const libraryListSelection = sqliteSelection({
  ...getTableColumns(fileEntryTable),
  fileId: libraryFileTable.id,
  folderId: libraryFileTable.folderId,
  fileName: libraryFileTable.name,
  fileUpdatedAt: libraryFileTable.updatedAt,
  versionCount: sql`(SELECT count(*) FROM file_entry AS versions
    WHERE versions.library_file_id = ${libraryFileTable.id} AND versions.deleted_at IS NULL)`,
});

function folderTree(id: string, activeOnly: boolean) {
  return sql`WITH RECURSIVE tree(id) AS (
    SELECT ${id} AS id
    UNION
    SELECT f.id FROM file_folder f INNER JOIN tree t ON f.parent_id = t.id
    WHERE ${activeOnly ? sql`f.deleted_at IS NULL` : sql`1 = 1`}
  )`;
}

type WorkspaceWrite = {
  path: string;
  entry: Pick<FileEntry, 'id' | 'filename' | 'mediaType' | 'size' | 'provenance'>;
};

async function insertFolder(tx: Database, parentId: string | null, name: string) {
  const [row] = await tx
    .insert(fileFolderTable)
    .values({ parentId, name, nameKey: fileNameKey(name) })
    .returning();
  if (!row) throw new Error('Insert did not return a FileFolder');
  return folderView(row);
}

export class FileLibraryService {
  constructor(private readonly hostDbService?: DbService) {}

  private get dbService() {
    return this.hostDbService ?? application.get('DbService');
  }

  async folders(): Promise<FileFolder[]> {
    const rows = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(fileFolderTable)
        .where(isNull(fileFolderTable.deletedAt))
        .orderBy(fileFolderTable.nameKey),
    );
    return rows.map(folderView);
  }

  async folder(id: string): Promise<FileFolder | null> {
    return this.dbService.withReadDb((db) => this.folderWithDb(db, id));
  }

  private async folderWithDb(db: Database, id: string): Promise<FileFolder | null> {
    const [row] = await db.select().from(fileFolderTable).where(eq(fileFolderTable.id, id));
    return row ? folderView(row) : null;
  }

  async list(
    query: {
      folderId?: string | null;
      workspaceId?: string;
      cursor?: string;
      limit?: number;
      search?: string;
    } = {},
  ): Promise<CursorPaginationResponse<LibraryFile>> {
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const cursor = decodeListCursor(query.cursor, asNumericKey, 'library-files');
    const ordering = keysetOrdering(libraryFileTable.updatedAt, libraryFileTable.id, {
      major: 'desc',
      tie: 'desc',
    });
    if (query.folderId || query.workspaceId) {
      await this.dbService.withReadDb(async (db) => {
        if (query.folderId) await requireActiveFolder(db, query.folderId);
        if (query.workspaceId) await requireActiveFolder(db, query.workspaceId);
      });
    }
    const where = and(
      isNull(libraryFileTable.deletedAt),
      isNull(fileEntryTable.deletedAt),
      query.workspaceId ? sql`${libraryFileTable.folderId} IN (SELECT id FROM tree)` : undefined,
      query.search !== undefined
        ? sql`${libraryFileTable.name} LIKE ${`%${query.search.replace(/[\\%_]/g, '\\$&')}%`} ESCAPE '\\'`
        : query.folderId === undefined
          ? undefined
          : query.folderId
            ? eq(libraryFileTable.folderId, query.folderId)
            : isNull(libraryFileTable.folderId),
      cursor ? ordering.where(cursor) : undefined,
    );
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<LibraryListRow>(
        sqlite,
        sql`${query.workspaceId ? folderTree(query.workspaceId, true) : sql.empty()}
        SELECT ${libraryListSelection} FROM ${libraryFileTable}
        INNER JOIN ${fileEntryTable} ON ${eq(libraryFileTable.currentEntryId, fileEntryTable.id)}
        WHERE ${where} ORDER BY ${sql.join(ordering.orderBy, sql`, `)} LIMIT ${limit + 1}`,
      ),
    );
    const page = rows.slice(0, limit);
    const tail = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.fileId,
        folderId: row.folderId,
        name: row.fileName,
        entry: rowToFileEntry(row),
        versionCount: row.versionCount,
      })),
      ...(rows.length > limit && tail
        ? { nextCursor: encodeCursor(tail.fileUpdatedAt, tail.fileId) }
        : {}),
    };
  }

  async findActiveFileByName(
    folderId: string | null,
    name: string,
  ): Promise<{ libraryFileId: string; currentEntryId: FileEntryId; mediaType: string } | null> {
    const key = fileNameKey(name);
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select({
          libraryFileId: libraryFileTable.id,
          currentEntryId: fileEntryTable.id,
          mediaType: fileEntryTable.mediaType,
        })
        .from(libraryFileTable)
        .innerJoin(fileEntryTable, eq(libraryFileTable.currentEntryId, fileEntryTable.id))
        .where(
          and(
            isNull(libraryFileTable.deletedAt),
            isNull(fileEntryTable.deletedAt),
            folderId ? eq(libraryFileTable.folderId, folderId) : isNull(libraryFileTable.folderId),
            eq(libraryFileTable.nameKey, key),
          ),
        )
        .limit(1),
    );
    return row
      ? {
          libraryFileId: row.libraryFileId,
          currentEntryId: FileEntryIdSchema.parse(row.currentEntryId),
          mediaType: row.mediaType,
        }
      : null;
  }

  async fileForEntry(id: string): Promise<LibraryFileRow | null> {
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select({ file: libraryFileTable })
        .from(fileEntryTable)
        .innerJoin(libraryFileTable, eq(fileEntryTable.libraryFileId, libraryFileTable.id))
        .where(
          and(
            eq(fileEntryTable.id, id),
            isNull(fileEntryTable.deletedAt),
            isNull(libraryFileTable.deletedAt),
          ),
        ),
    );
    return row?.file ?? null;
  }

  /** Look up the stable logical identity, independently of its current version. */
  file(id: string): Promise<LibraryFileRow> {
    return this.dbService.withReadDb((db) => this.requireFile(db, id));
  }

  async history(id: string): Promise<FileEntry[]> {
    return this.dbService.withReadDb(async (db) => {
      const file = await this.requireFile(db, id);
      await requireActiveFolder(db, file.folderId);
      return (
        await db
          .select()
          .from(fileEntryTable)
          .where(and(eq(fileEntryTable.libraryFileId, id), isNull(fileEntryTable.deletedAt)))
          .orderBy(
            desc(sql`${fileEntryTable.id} = ${file.currentEntryId}`),
            desc(fileEntryTable.createdAt),
            desc(fileEntryTable.id),
          )
      ).map(rowToFileEntry);
    });
  }

  async createFolder(
    parentId: string | null,
    requestedName: string,
    workspaceFolderId?: string,
    signal?: AbortSignal,
  ): Promise<FileFolder> {
    const folder = await this.mutate(async (tx) => {
      await requireWorkspaceDestination(tx, parentId, workspaceFolderId);
      const name = await availableLibraryName(tx, parentId, requestedName);
      return insertFolder(tx, parentId, name);
    }, signal);
    publishDataApiChanges(['/files/folders']);
    return folder;
  }

  async updateFolder(
    id: string,
    changes: { name?: string; parentId?: string | null },
    signal?: AbortSignal,
  ): Promise<void> {
    await this.mutate(async (tx) => {
      const [folder] = await tx
        .select()
        .from(fileFolderTable)
        .where(and(eq(fileFolderTable.id, id), isNull(fileFolderTable.deletedAt)));
      if (!folder) throw DataApiErrorFactory.notFound('FileFolder', id);
      const parentId = changes.parentId === undefined ? folder.parentId : changes.parentId;
      const descendants = await this.descendants(this.dbService.getSqlite(), id);
      if (parentId && descendants.includes(parentId))
        throw DataApiErrorFactory.conflict('A folder cannot be moved into itself or a descendant.');
      const name = await availableLibraryName(tx, parentId, changes.name ?? folder.name, {
        excludeId: id,
        suffix: changes.parentId !== undefined,
      });
      await tx
        .update(fileFolderTable)
        .set({ parentId, name, nameKey: fileNameKey(name) })
        .where(eq(fileFolderTable.id, id));
    }, signal);
    publishDataApiChanges(['/files/folders', '/files/workspace', '/files/library']);
  }

  async updateFile(
    id: string,
    changes: { name?: string; folderId?: string | null },
    signal?: AbortSignal,
  ): Promise<void> {
    const changed = await this.mutate((tx) => this.updateFileTx(tx, id, changes), signal);
    if (changed) publishDataApiChanges(['/files/library']);
  }

  /** Each file commits independently; one failed move must not hide earlier successes. */
  async moveFiles(
    fileEntryIds: readonly string[],
    folderId: string | null,
  ): Promise<FileMoveResult[]> {
    const results: FileMoveResult[] = [];
    for (const fileEntryId of new Set(fileEntryIds)) {
      try {
        const changed = await this.mutate(async (tx) => {
          const [entry] = await tx
            .select({ libraryFileId: fileEntryTable.libraryFileId })
            .from(fileEntryTable)
            .where(and(eq(fileEntryTable.id, fileEntryId), isNull(fileEntryTable.deletedAt)));
          if (!entry?.libraryFileId) throw DataApiErrorFactory.notFound('FileEntry', fileEntryId);
          return this.updateFileTx(tx, entry.libraryFileId, { folderId });
        });
        results.push({ fileEntryId, status: changed ? 'moved' : 'unchanged' });
      } catch (error) {
        results.push({ fileEntryId, status: 'failed', code: toDataApiError(error).code });
      }
    }
    if (results.some((result) => result.status === 'moved'))
      publishDataApiChanges(['/files/library']);
    return results;
  }

  private async updateFileTx(
    tx: Database,
    id: string,
    changes: { name?: string; folderId?: string | null },
  ): Promise<boolean> {
    const file = await this.requireFile(tx, id);
    const folderId = changes.folderId === undefined ? file.folderId : changes.folderId;
    if (folderId === file.folderId && (changes.name === undefined || changes.name === file.name)) {
      await requireActiveFolder(tx, folderId);
      return false;
    }
    const name = await availableLibraryName(tx, folderId, changes.name ?? file.name, {
      excludeId: id,
      suffix: changes.folderId !== undefined,
      allowRootDuplicates: true,
    });
    await tx
      .update(libraryFileTable)
      .set({ folderId, name, nameKey: fileNameKey(name) })
      .where(eq(libraryFileTable.id, id));
    return true;
  }

  /** Promotes a conversation-only entry into the file library, preserving its preview revision. */
  async saveEntryToLibrary(
    entryId: FileEntryId,
    folderId?: string | null,
    signal?: AbortSignal,
  ): Promise<LibraryFile> {
    const id = FileEntryIdSchema.parse(entryId);
    const requestedFolderId =
      folderId === undefined || folderId === null ? folderId : z.uuid().parse(folderId);
    const { promoted, libraryFile } = await this.mutate(async (tx) => {
      const [entry] = await tx
        .select()
        .from(fileEntryTable)
        .where(and(eq(fileEntryTable.id, id), isNull(fileEntryTable.deletedAt)));
      if (!entry) throw DataApiErrorFactory.notFound('FileEntry', id);
      if (entry.libraryFileId) {
        const file = await this.requireFile(tx, entry.libraryFileId);
        if (requestedFolderId !== undefined) {
          await requireActiveFolder(tx, requestedFolderId);
          if (file.folderId !== requestedFolderId)
            throw DataApiErrorFactory.conflict(
              'File is already saved in a different library folder.',
            );
        }
        const [current] = await tx
          .select()
          .from(fileEntryTable)
          .where(and(eq(fileEntryTable.id, file.currentEntryId), isNull(fileEntryTable.deletedAt)));
        const [countRow] = await tx
          .select({ count: sql<number>`count(*)` })
          .from(fileEntryTable)
          .where(and(eq(fileEntryTable.libraryFileId, file.id), isNull(fileEntryTable.deletedAt)));
        return {
          promoted: false,
          libraryFile: LibraryFileSchema.parse({
            id: file.id,
            folderId: file.folderId,
            name: file.name,
            entry: rowToFileEntry(current ?? entry),
            versionCount: countRow?.count ?? 1,
          }),
        };
      }
      const { id: libraryFileId } = await placeLibraryVersion(
        tx,
        { id: entry.id, filename: entry.filename },
        { folderId: requestedFolderId ?? null },
      );
      const [updated] = await tx
        .update(fileEntryTable)
        .set({ libraryFileId, updatedAt: sql`${fileEntryTable.updatedAt}` })
        .where(eq(fileEntryTable.id, entry.id))
        .returning();
      if (!updated) throw DataApiErrorFactory.notFound('FileEntry', id);
      const file = await this.requireFile(tx, libraryFileId);
      return {
        promoted: true,
        libraryFile: LibraryFileSchema.parse({
          id: file.id,
          folderId: file.folderId,
          name: file.name,
          entry: rowToFileEntry(updated),
          versionCount: 1,
        }),
      };
    }, signal);
    if (promoted) publishFileEntryChanges([id]);
    return libraryFile;
  }

  async workspace(sessionId: string): Promise<FileFolder | null> {
    return this.dbService.withReadDb(async (db) => {
      const folder = await this.workspaceBindingWithDb(db, sessionId);
      if (folder) await requireActiveFolder(db, folder.id);
      return folder;
    });
  }

  async workspaceBinding(sessionId: string): Promise<FileFolder | null> {
    return this.dbService.withReadDb((db) => this.workspaceBindingWithDb(db, sessionId));
  }

  private async workspaceBindingWithDb(
    db: Database,
    sessionId: string,
  ): Promise<FileFolder | null> {
    const [session] = await db
      .select({ folderId: agentSessionTable.workspaceFolderId })
      .from(agentSessionTable)
      .where(and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt)));
    if (!session?.folderId) return null;
    return this.folderWithDb(db, session.folderId);
  }

  async bindWorkspace(
    sessionId: string,
    folderId: string | null,
    expected?: string | null,
  ): Promise<FileFolder | null> {
    await this.mutate(async (tx) => {
      await requireActiveFolder(tx, folderId);
      const rows = await tx
        .update(agentSessionTable)
        .set({
          workspaceFolderId: folderId,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(
          and(
            eq(agentSessionTable.id, sessionId),
            isNull(agentSessionTable.deletedAt),
            expected === undefined
              ? undefined
              : and(
                  isNull(agentSessionTable.ownerSessionId),
                  inArray(
                    agentSessionTable.agentId,
                    tx
                      .select({ id: agentTable.id })
                      .from(agentTable)
                      .where(isNull(agentTable.deletedAt)),
                  ),
                  expected === null
                    ? isNull(agentSessionTable.workspaceFolderId)
                    : eq(agentSessionTable.workspaceFolderId, expected),
                ),
          ),
        )
        .returning({ id: agentSessionTable.id });
      if (!rows.length && expected !== undefined)
        throw DataApiErrorFactory.conflict('Workspace changed.');
      if (!rows.length) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    });
    publishDataApiChanges(['/files/workspace', '/agent-sessions', `/agent-sessions/${sessionId}`]);
    return folderId ? this.folder(folderId) : null;
  }

  async contains(folderId: string, entryId: string): Promise<boolean> {
    const file = await this.fileForEntry(entryId);
    if (!file?.folderId) return false;
    await this.dbService.withReadDb((db) => requireActiveFolder(db, folderId));
    const descendants = await this.dbService.withRead((sqlite) =>
      this.descendants(sqlite, folderId, true),
    );
    return descendants.includes(file.folderId);
  }

  /** Check one root name against the same live entries as workspaceTree, without walking the tree. */
  async hasWorkspaceEntry(
    workspaceId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    await this.dbService.withReadDb((db) => requireActiveFolder(db, workspaceId));
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ id: string }>(
        sqlite,
        sql`SELECT id FROM file_folder
          WHERE parent_id = ${workspaceId} AND name = ${name} AND deleted_at IS NULL
          UNION ALL
          SELECT f.id FROM library_file f JOIN file_entry e ON f.current_entry_id = e.id
          WHERE f.folder_id = ${workspaceId} AND f.name = ${name}
            AND f.deleted_at IS NULL AND e.deleted_at IS NULL
          LIMIT 1`,
        signal,
      ),
    );
    return rows.length > 0;
  }

  /** One SQLite snapshot of active paths and current versions. No history, previews or content. */
  async workspaceTree(workspaceId: string, signal?: AbortSignal): Promise<WorkspaceTree> {
    await this.dbService.withReadDb((db) => requireActiveFolder(db, workspaceId));
    return this.dbService.withRead((sqlite) => readWorkspaceTree(sqlite, workspaceId, signal));
  }

  async hasWorkspacePublication(token: string) {
    return this.dbService.withReadDb(async (db) => {
      const [row] = await db
        .select({ value: appStateTable.value })
        .from(appStateTable)
        .where(eq(appStateTable.key, workspaceCommitKey));
      return row?.value === token;
    });
  }

  /** Commit the complete change set or none. Re-resolve destinations under the writer lock. */
  async publishWorkspace(
    tree: WorkspaceTree,
    directories: readonly string[],
    writes: readonly WorkspaceWrite[],
    signal?: AbortSignal,
    edits: readonly WorkspaceEdit[] = [],
    token?: string,
  ) {
    const { workspaceId } = tree;
    const affected: string[] = [];
    const saved = await this.mutate(async (tx) => {
      await requireActiveFolder(tx, workspaceId);
      const plan = edits.length
        ? planWorkspaceEdits(
            tree,
            await readWorkspaceTree(this.dbService.getSqlite(), workspaceId, signal),
            edits,
          )
        : undefined;
      const parents = new Map([['', workspaceId]]);
      const reservations = new Map<string, Set<string>>();
      const destination = async (path: string) => {
        const { parent, name } = workspaceDestination(path);
        let folderId =
          parents.get(parent) ?? (plan?.changes.size ? plan.folders.get(parent) : undefined);
        if (!folderId) {
          const folder = await this.resolveDirectoryWithDb(tx, workspaceId, parent);
          if (tree.folders.get(parent) !== folder.id || plan?.changes.has(parent))
            throw DataApiErrorFactory.conflict('Project folder changed.');
          folderId = folder.id;
          parents.set(parent, folderId);
        }
        return { folderId, name };
      };
      for (const path of [...directories].sort((a, b) => a.length - b.length)) {
        signal?.throwIfAborted();
        const { folderId, name } = await destination(path);
        if (plan?.changes.size) {
          if (plan.names.has(fileNameKey(path)))
            throw DataApiErrorFactory.conflict('Project destination exists.');
          plan.names.add(fileNameKey(path));
        } else await availableLibraryName(tx, folderId, name, { reservations });
        const folder = await insertFolder(tx, folderId, name);
        parents.set(path, folder.id);
      }
      if (plan?.changes.size) {
        for (const [from, to] of plan.changes) {
          if (!to) continue;
          signal?.throwIfAborted();
          const { folderId, name } = await destination(to);
          const folder = tree.folders.get(from);
          const file = tree.files.get(from);
          const old = workspaceDestination(from);
          if (folderId === tree.folders.get(old.parent) && name === old.name) continue;
          if (folder)
            await tx
              .update(fileFolderTable)
              .set({ parentId: folderId, name, nameKey: fileNameKey(name) })
              .where(eq(fileFolderTable.id, folder));
          else if (file)
            await tx
              .update(libraryFileTable)
              .set({ folderId, name, nameKey: fileNameKey(name) })
              .where(eq(libraryFileTable.id, file.libraryFileId));
        }
        for (const path of plan.roots) {
          signal?.throwIfAborted();
          const folder = tree.folders.get(path);
          const ids = folder
            ? await this.trashFolderTx(tx, folder)
            : await this.trashFileEntryTx(tx, tree.files.get(path)!.id);
          affected.push(...ids);
        }
      }
      const entries = new FileEntryService(this.dbService);
      const results: FileEntry[] = [];
      const created = new Map<string, string>();
      for (const { path, entry } of writes) {
        signal?.throwIfAborted();
        const { folderId, name } = await destination(path);
        if (entry.filename !== name)
          throw DataApiErrorFactory.invalidOperation('workspace filename');
        const base = (plan?.files ?? tree.files).get(path);
        results.push(
          await entries.createTx(
            tx,
            {
              ...entry,
              folderId,
              workspaceFolderId: workspaceId,
              conflictIfExists: true,
              baseFileEntryId: base?.id,
              baseUpdatedAt: base?.updatedAt,
              expectedName: name,
            },
            reservations,
          ),
        );
        created.set(path, entry.id);
      }
      for (const [path, attrs] of plan?.attributes ?? []) {
        const id =
          created.get(path) ??
          parents.get(path) ??
          plan?.folders.get(path) ??
          plan?.files.get(path)?.id;
        if (!id || (attrs.target !== undefined && !created.has(path)))
          throw DataApiErrorFactory.invalidOperation('workspace attributes');
        await tx
          .insert(appStateTable)
          .values({ key: attributePrefix + id, value: attrs })
          .onConflictDoUpdate({ target: appStateTable.key, set: { value: attrs } });
      }
      if (token)
        await tx
          .insert(appStateTable)
          .values({ key: workspaceCommitKey, value: token })
          .onConflictDoUpdate({ target: appStateTable.key, set: { value: token } });
      return results;
    }, signal);
    if (directories.length || edits.length || saved.length)
      publishFileEntryChanges(
        [...affected, ...saved.map((entry) => entry.id)],
        directories.length || edits.length ? ['/files/folders', '/files/workspace'] : [],
      );
    return saved;
  }

  async resolveDirectory(workspaceId: string, path: string): Promise<FileFolder> {
    return this.dbService.withReadDb((db) => this.resolveDirectoryWithDb(db, workspaceId, path));
  }

  private async resolveDirectoryWithDb(
    db: Database,
    workspaceId: string,
    path: string,
  ): Promise<FileFolder> {
    await requireActiveFolder(db, workspaceId);
    let folder = (await this.folderWithDb(db, workspaceId))!;
    for (const name of workspacePathSegments(path)) {
      const [child] = await db
        .select()
        .from(fileFolderTable)
        .where(
          and(
            eq(fileFolderTable.parentId, folder.id),
            eq(fileFolderTable.nameKey, fileNameKey(name)),
            isNull(fileFolderTable.deletedAt),
          ),
        );
      if (!child) throw DataApiErrorFactory.notFound('FileFolder', path);
      folder = folderView(child);
    }
    return folder;
  }

  async resolvePath(
    workspaceId: string,
    path: string,
  ): Promise<{ folderId: string; name: string; file: LibraryFileRow | null }> {
    const segments = workspacePathSegments(path);
    const name = segments.pop();
    if (!name)
      throw DataApiErrorFactory.invalidOperation('resolvePath', 'A file path is required.');
    return this.dbService.withReadDb(async (db) => {
      const folder = await this.resolveDirectoryWithDb(db, workspaceId, segments.join('/'));
      const [file] = await db
        .select()
        .from(libraryFileTable)
        .where(
          and(
            eq(libraryFileTable.folderId, folder.id),
            eq(libraryFileTable.nameKey, fileNameKey(name)),
            isNull(libraryFileTable.deletedAt),
          ),
        );
      return { folderId: folder.id, name, file: file ?? null };
    });
  }

  /** Trash the logical file that owns this version, with all its versions. */
  async trashFileEntry(entryId: string, signal?: AbortSignal): Promise<string[]> {
    const ids = await this.mutate((tx) => this.trashFileEntryTx(tx, entryId), signal);
    publishFileEntryChanges(ids);
    return ids;
  }

  private async trashFileEntryTx(tx: Database, entryId: string) {
    const [entry] = await tx
      .select()
      .from(fileEntryTable)
      .where(and(eq(fileEntryTable.id, entryId), isNull(fileEntryTable.deletedAt)));
    if (!entry?.libraryFileId) throw DataApiErrorFactory.notFound('FileEntry', entryId);
    const file = await this.requireFile(tx, entry.libraryFileId);
    const deletedAt = Date.now();
    await tx
      .update(libraryFileTable)
      .set({ deletedAt, trashedWith: null, updatedAt: sql`${libraryFileTable.updatedAt}` })
      .where(eq(libraryFileTable.id, file.id));
    const rows = await tx
      .update(fileEntryTable)
      .set({ deletedAt, trashedWith: file.id, updatedAt: sql`${fileEntryTable.updatedAt}` })
      .where(eq(fileEntryTable.libraryFileId, file.id))
      .returning({ id: fileEntryTable.id });
    return rows.map((row) => row.id);
  }

  async trashFolder(id: string, signal?: AbortSignal): Promise<string[]> {
    const entryIds = await this.mutate((tx) => this.trashFolderTx(tx, id), signal);
    publishFileEntryChanges(entryIds, ['/files/folders', '/files/workspace']);
    return entryIds;
  }

  private async trashFolderTx(tx: Database, id: string) {
    await requireActiveFolder(tx, id);
    const ids = await this.descendants(this.dbService.getSqlite(), id, true);
    const deletedAt = Date.now();
    for (const folderId of ids)
      await tx
        .update(fileFolderTable)
        .set({
          deletedAt,
          trashedWith: folderId === id ? null : id,
          updatedAt: sql`${fileFolderTable.updatedAt}`,
        })
        .where(eq(fileFolderTable.id, folderId));
    const files = await tx
      .update(libraryFileTable)
      .set({ deletedAt, trashedWith: id, updatedAt: sql`${libraryFileTable.updatedAt}` })
      .where(and(inArray(libraryFileTable.folderId, ids), isNull(libraryFileTable.deletedAt)))
      .returning({ id: libraryFileTable.id });
    if (!files.length) return [];
    const entries = await tx
      .update(fileEntryTable)
      .set({ deletedAt, trashedWith: id, updatedAt: sql`${fileEntryTable.updatedAt}` })
      .where(
        inArray(
          fileEntryTable.libraryFileId,
          files.map((file) => file.id),
        ),
      )
      .returning({ id: fileEntryTable.id });
    return entries.map((entry) => entry.id);
  }

  async restore(
    kind: Extract<TrashKind, 'file' | 'folder'>,
    id: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const entryIds = await this.mutate(async (tx) => {
      if (kind === 'folder') {
        const [folder] = await tx.select().from(fileFolderTable).where(eq(fileFolderTable.id, id));
        if (!folder || folder.deletedAt === null || folder.trashedWith !== null)
          throw DataApiErrorFactory.notFound('TrashItem', id);
        const parentId = await this.restoreParent(tx, folder.parentId);
        const name = await availableLibraryName(tx, parentId, folder.name, {
          suffix: true,
          excludeId: id,
        });
        await tx
          .update(fileFolderTable)
          .set({
            parentId,
            name,
            nameKey: fileNameKey(name),
            deletedAt: null,
            trashedWith: null,
            updatedAt: sql`${fileFolderTable.updatedAt}`,
          })
          .where(eq(fileFolderTable.id, id));
        await tx
          .update(fileFolderTable)
          .set({
            deletedAt: null,
            trashedWith: null,
            updatedAt: sql`${fileFolderTable.updatedAt}`,
          })
          .where(eq(fileFolderTable.trashedWith, id));
        await tx
          .update(libraryFileTable)
          .set({
            deletedAt: null,
            trashedWith: null,
            updatedAt: sql`${libraryFileTable.updatedAt}`,
          })
          .where(eq(libraryFileTable.trashedWith, id));
      } else {
        const [file] = await tx.select().from(libraryFileTable).where(eq(libraryFileTable.id, id));
        if (!file || file.deletedAt === null || file.trashedWith !== null)
          throw DataApiErrorFactory.notFound('TrashItem', id);
        const folderId = await this.restoreParent(tx, file.folderId);
        const name = await availableLibraryName(tx, folderId, file.name, {
          suffix: true,
          excludeId: id,
        });
        await tx
          .update(libraryFileTable)
          .set({
            folderId,
            name,
            nameKey: fileNameKey(name),
            deletedAt: null,
            trashedWith: null,
            updatedAt: sql`${libraryFileTable.updatedAt}`,
          })
          .where(eq(libraryFileTable.id, id));
      }
      const entries = await tx
        .update(fileEntryTable)
        .set({ deletedAt: null, trashedWith: null, updatedAt: sql`${fileEntryTable.updatedAt}` })
        .where(eq(fileEntryTable.trashedWith, id))
        .returning({ id: fileEntryTable.id });
      return entries.map((entry) => entry.id);
    }, signal);
    publishFileEntryChanges(
      entryIds,
      kind === 'folder' ? ['/files/folders', '/files/workspace'] : [],
    );
    return entryIds;
  }

  /** Remove group ownership atomically, then return its blobs for best-effort cleanup. */
  async purge(
    item: Omit<TrashItem, 'kind'> & { kind: Extract<TrashKind, 'file' | 'folder'> },
  ): Promise<FileEntry[] | null> {
    const paths: string[] = item.kind === 'folder' ? ['/files/folders', '/files/workspace'] : [];
    const removedEntries = await this.mutate(async (tx) => {
      const entries = new FileEntryService(this.dbService);
      let fileIds: string[];
      if (item.kind === 'folder') {
        const [folder] = await tx
          .select()
          .from(fileFolderTable)
          .where(
            and(
              eq(fileFolderTable.id, item.id),
              eq(fileFolderTable.deletedAt, item.deletedAt),
              isNull(fileFolderTable.trashedWith),
            ),
          );
        if (!folder) return null;
        fileIds = (
          await tx
            .select({ id: libraryFileTable.id })
            .from(libraryFileTable)
            .where(eq(libraryFileTable.trashedWith, item.id))
        ).map((file) => file.id);
      } else {
        const [file] = await tx
          .select()
          .from(libraryFileTable)
          .where(
            and(
              eq(libraryFileTable.id, item.id),
              eq(libraryFileTable.deletedAt, item.deletedAt),
              isNull(libraryFileTable.trashedWith),
            ),
          );
        if (!file) return null;
        fileIds = [file.id];
      }
      const rows = fileIds.length
        ? await tx
            .select()
            .from(fileEntryTable)
            .where(inArray(fileEntryTable.libraryFileId, fileIds))
        : [];
      for (const row of rows) await entries.deleteTx(tx, row.id);
      if (rows.length)
        await tx.delete(appStateTable).where(
          inArray(
            appStateTable.key,
            rows.map((row) => attributePrefix + row.id),
          ),
        );
      if (fileIds.length)
        await tx.delete(libraryFileTable).where(inArray(libraryFileTable.id, fileIds));
      if (item.kind === 'folder') {
        const folders = await tx
          .select({ id: fileFolderTable.id })
          .from(fileFolderTable)
          .where(or(eq(fileFolderTable.id, item.id), eq(fileFolderTable.trashedWith, item.id)));
        const folderIds = folders.map((folder) => folder.id);
        if (folderIds.length)
          await tx.delete(appStateTable).where(
            inArray(
              appStateTable.key,
              folderIds.map((id) => attributePrefix + id),
            ),
          );
        const sessions = await tx
          .select({ id: agentSessionTable.id })
          .from(agentSessionTable)
          .where(inArray(agentSessionTable.workspaceFolderId, folderIds));
        if (sessions.length)
          paths.push(
            '/agent-sessions',
            ...sessions.map((session) => `/agent-sessions/${session.id}`),
          );
        const agents = await tx
          .select({ id: agentTable.id })
          .from(agentTable)
          .where(inArray(agentTable.defaultWorkspaceFolderId, folderIds));
        if (agents.length) paths.push('/agents', ...agents.map((agent) => `/agents/${agent.id}`));
        await tx
          .delete(fileFolderTable)
          .where(or(eq(fileFolderTable.id, item.id), eq(fileFolderTable.trashedWith, item.id)));
      }
      return rows.map(rowToFileEntry);
    });
    if (removedEntries)
      publishFileEntryChanges(
        removedEntries.map((entry) => entry.id),
        paths,
      );
    return removedEntries;
  }

  private async restoreParent(tx: Database, id: string | null): Promise<string | null> {
    if (!id) return null;
    const [folder] = await tx.select().from(fileFolderTable).where(eq(fileFolderTable.id, id));
    if (!folder || folder.deletedAt !== null) return null;
    await requireActiveFolder(tx, id);
    return id;
  }

  private async requireFile(tx: Database, id: string): Promise<LibraryFileRow> {
    const [file] = await tx
      .select()
      .from(libraryFileTable)
      .where(and(eq(libraryFileTable.id, id), isNull(libraryFileTable.deletedAt)));
    if (!file) throw DataApiErrorFactory.notFound('LibraryFile', id);
    return file;
  }

  private async descendants(
    sqlite: ReturnType<DbService['getSqlite']>,
    id: string,
    activeOnly = false,
  ): Promise<string[]> {
    const rows = await readSqliteRows<{ id: string }>(
      sqlite,
      sql`${folderTree(id, activeOnly)} SELECT id FROM tree`,
    );
    return rows.map((row) => row.id);
  }

  private async mutate<T>(
    operation: (tx: Database) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    storageMutationGate.assertWritable();
    return this.dbService.withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      storageMutationGate.assertWritable();
      const value = await operation(tx);
      // Abort before commit so a queued or in-flight tool mutation rolls back as one unit.
      signal?.throwIfAborted();
      return value;
    });
  }
}

function folderView({
  nameKey: _nameKey,
  trashedWith: _trashedWith,
  ...row
}: FileFolderRow): FileFolder {
  return FileFolderSchema.parse(row);
}

export const fileLibraryService = new FileLibraryService();
