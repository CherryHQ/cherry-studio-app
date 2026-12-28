import * as FileSystem from 'expo-file-system/legacy';
import { z } from 'zod';

import { openWorkspaceFiles } from '@/backend/services/file/workspace';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

import type { Installation, RuntimePluginEngine } from './device';
import type { ProjectJob, ProjectResult } from './projects';

const path = z.string().min(1);
const Changes = z.array(
  z.union([
    z.strictObject({ path, slot: z.int().nonnegative(), size: z.int().nonnegative() }),
    z.strictObject({ path }),
  ]),
);

/** The caller holds the project writer through native teardown, publication and cleanup. */
export async function runMountedProject({
  engine,
  installation,
  root,
  project,
  folderId,
  job,
  signal,
}: {
  engine: RuntimePluginEngine;
  installation: Installation;
  root: string;
  project: string;
  folderId: string;
  job: Extract<ProjectJob, { kind: 'run' }>;
  signal: AbortSignal;
}): Promise<ProjectResult> {
  const writable = job.workspace === 'write';
  const exchange = `${root}/projects/${project}/exchange`;
  const { entries, sources, publish } = await openWorkspaceFiles(folderId, signal);
  if (writable) {
    // A process kill can leave slots behind. They must never be reused by the next write.
    await FileSystem.deleteAsync(exchange, { idempotent: true });
    await FileSystem.makeDirectoryAsync(exchange, { intermediates: true });
  }
  try {
    signal.throwIfAborted();
    const { stdout, stderr, exitCode, changes } = await engine.execute(
      installation,
      {
        kind: 'run',
        project,
        argv: job.argv,
        files: [],
        root: job.root === true,
        mount: { entries, sources, writable },
      },
      signal,
    );
    signal.throwIfAborted();
    const result = { stdout, stderr, exitCode };
    const parsed = Changes.safeParse(changes);
    if (!parsed.success) throw new RuntimePluginError('incompatible');
    if (exitCode !== 0 || !parsed.data.length) return result;
    if (!writable) throw new RuntimePluginError('invalid');
    const paths = new Set<string>();
    const slots = new Set<number>();
    const directories: string[] = [];
    const files: { path: string; uri: string; size: number }[] = [];
    for (const change of parsed.data) {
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
    const saved = await publish(directories, files);
    return {
      ...result,
      published: {
        directories,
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
    signal.throwIfAborted();
    if (
      error instanceof DataApiError &&
      (error.code === ErrorCode.CONFLICT || error.code === ErrorCode.NOT_FOUND)
    )
      throw new RuntimePluginError('conflict');
    throw error;
  } finally {
    if (writable) {
      try {
        await FileSystem.deleteAsync(exchange, { idempotent: true });
      } catch {
        loggerService.withContext('RuntimePlugins').warn('Could not remove project scratch files');
      }
    }
  }
}
