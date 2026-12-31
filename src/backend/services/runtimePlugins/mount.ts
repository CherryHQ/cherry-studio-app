import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import {
  openWorkspaceFiles,
  openWorkspaceAttachments,
  publishWorkspaceCompaction,
  type WorkspaceEdit,
} from '@/backend/services/file/workspace';
import type { FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

import type { Installation, RuntimePluginEngine, WorkspaceConnection } from './device';
import type { ProjectJob, ProjectResult } from './projects';

const path = z.string().min(1);
const Checkpoint = z.object({
  pendingLength: z.int().positive(),
  compaction: z
    .strictObject({ slot: z.int().nonnegative(), length: z.int().positive() })
    .optional(),
});
const Changes = z.array(
  z.union([
    z.strictObject({ path, slot: z.int().nonnegative(), size: z.int().nonnegative() }),
    z.strictObject({ path }),
    z.strictObject({ op: z.literal('trash'), path }),
    z.strictObject({ op: z.literal('move'), from: path, path }),
    z.strictObject({
      op: z.literal('attributes'),
      path,
      mode: z.int().min(0).max(511),
      target: z.string().min(1).optional(),
    }),
  ]),
);

// A linked project uses publish() below so its database rows and disk advance together.
// Plain commands, attachments and package transactions only advance the Linux disk.
export async function executeProject(
  engine: RuntimePluginEngine,
  root: string,
  installation: Installation,
  operation: Parameters<RuntimePluginEngine['execute']>[1],
  signal: AbortSignal,
  connection?: WorkspaceConnection,
) {
  if (
    !engine.projectFiles ||
    (operation.kind === 'run' && operation.mount && !operation.mount.detached)
  )
    return engine.execute(installation, operation, signal, connection);
  const result = await engine.execute(
    installation,
    { ...operation, compact: true },
    signal,
    connection,
  );
  if (!result.compaction) return result;
  try {
    const { pendingLength, compaction } = Checkpoint.parse(result);
    if (
      result.exitCode !== 0 ||
      !compaction ||
      compaction.slot !== 0 ||
      compaction.length >= pendingLength ||
      result.changes?.length
    )
      throw new RuntimePluginError('incompatible');
    await publishWorkspaceCompaction(root + '/projects/' + operation.project, compaction.length);
    const { stdout, stderr, exitCode, changes } = result;
    return { stdout, stderr, exitCode, changes };
  } catch (error) {
    engine.releaseWorkspace?.();
    throw error;
  }
}

/** The caller holds the project writer through native teardown, publication and cleanup. */
export async function runMountedProject({
  engine,
  installation,
  root,
  project,
  folderId,
  folderKey,
  attachments,
  tools,
  job,
  connection,
  signal,
}: {
  engine: RuntimePluginEngine;
  installation: Installation;
  root: string;
  project: string;
  folderId: string | null;
  folderKey?: string;
  attachments: readonly FileAttachmentFact[];
  tools: string[];
  connection?: WorkspaceConnection;
  job: Extract<ProjectJob, { kind: 'run' }>;
  signal: AbortSignal;
}): Promise<ProjectResult> {
  const directory = `${root}/projects/${project}`;
  const exchange = directory + '/exchange';
  try {
    const workspace = folderId ? await openWorkspaceFiles(folderId, signal) : null;
    const entries = workspace?.entries ?? [];
    const sources = workspace?.sources ?? [];
    const inputs = attachments.length ? await openWorkspaceAttachments(attachments) : null;
    const volumes: ('node_modules' | '.venv')[] = [];
    if (folderKey) {
      if (tools.includes('node') && !entries.some(({ path }) => path === 'node_modules'))
        volumes.push('node_modules');
      if (tools.includes('python') && !entries.some(({ path }) => path === '.venv'))
        volumes.push('.venv');
    }
    // A process kill can leave slots behind. They must never be reused by the next write.
    await FileSystem.deleteAsync(exchange, { idempotent: true });
    await FileSystem.makeDirectoryAsync(exchange, { intermediates: true });
    signal.throwIfAborted();
    const { stdout, stderr, exitCode, changes, pendingLength, compaction } = await executeProject(
      engine,
      root,
      installation,
      {
        kind: 'run',
        project,
        argv: job.argv,
        ...(folderKey ? { folderKey } : {}),
        mount: {
          ...(folderKey ? { deferCommit: true } : {}),
          ...(inputs
            ? {
                entries: entries.concat(inputs.entries),
                sources: sources.concat(inputs.sources),
                attachmentStart: entries.length,
              }
            : { entries, sources }),
          ...(!workspace ? { detached: true } : {}),
          ...(volumes.length ? { volumes } : {}),
        },
      },
      signal,
      connection,
    );
    signal.throwIfAborted();
    const result = { stdout, stderr, exitCode };
    const parsed = Changes.safeParse(changes);
    if (!parsed.success) throw new RuntimePluginError('incompatible');
    if (exitCode !== 0 || (!parsed.data.length && !compaction)) return result;
    const edits: WorkspaceEdit[] = [];
    const paths = new Set<string>();
    const slots = new Set<number>();
    const directories: string[] = [];
    const files: { path: string; uri: string; size: number }[] = [];
    for (const change of parsed.data) {
      if ('op' in change) {
        edits.push(change);
        continue;
      }
      if (paths.has(change.path)) throw new RuntimePluginError('invalid');
      paths.add(change.path);
      if (!('slot' in change)) {
        directories.push(change.path);
        continue;
      }
      if (slots.has(change.slot)) throw new RuntimePluginError('invalid');
      slots.add(change.slot);
      files.push({ path: change.path, uri: exchange + '/' + change.slot, size: change.size });
    }
    if (!workspace) throw new RuntimePluginError('invalid');
    if (!folderKey && (edits.length || compaction)) throw new RuntimePluginError('incompatible');
    let saved;
    if (folderKey) {
      const checkpoint = Checkpoint.safeParse({ pendingLength, compaction });
      if (!checkpoint.success) throw new RuntimePluginError('incompatible');
      if (
        compaction &&
        (slots.has(compaction.slot) || compaction.length >= checkpoint.data.pendingLength)
      )
        throw new RuntimePluginError('invalid');
      saved = await workspace.publish(directories, files, {
        directory,
        length: compaction?.length ?? checkpoint.data.pendingLength,
        ...(compaction ? { compactSlot: compaction.slot } : {}),
        edits,
      });
    } else saved = await workspace.publish(directories, files);
    if (!parsed.data.length) return result;
    return {
      ...result,
      published: {
        directories,
        ...(edits.length ? { edits } : {}),
        files: saved.map(({ id, updatedAt, size, mediaType }, index) => ({
          path: files[index]!.path,
          fileEntryId: id,
          revision: updatedAt,
          size,
          mediaType,
        })),
      },
    };
  } catch (error) {
    if (engine.projectFiles) engine.releaseWorkspace?.();
    signal.throwIfAborted();
    if (
      error instanceof DataApiError &&
      (error.code === ErrorCode.CONFLICT || error.code === ErrorCode.NOT_FOUND)
    )
      throw new RuntimePluginError('conflict');
    throw error;
  } finally {
    try {
      await FileSystem.deleteAsync(exchange, { idempotent: true });
    } catch {
      loggerService.withContext('RuntimePlugins').warn('Could not remove project scratch files');
    }
  }
}
