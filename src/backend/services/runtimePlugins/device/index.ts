import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { z } from 'zod';

import { getStorageBoot } from '@/backend/data/storage/storagePaths';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { sha256HexOfText } from '@/shared/utils/sha256';

import {
  getWorkspaceRunner,
  type WorkspaceInstallation,
  type WorkspaceOperation,
  type NativeWorkspaceRunner,
} from '../../../../../modules/workspace-runner';
import {
  RuntimeAssetSchema,
  type RuntimeAsset,
  type RuntimeRelease,
  type RuntimeTarget,
} from '../catalog';
import { withConnection, type WorkspaceConnection } from './connection';

export type { WorkspaceConnection } from './connection';

const logger = loggerService.withContext('WorkspaceRunner');

export type Installation = {
  key: string;
  systemImage: string;
  systemDigest?: string;
  releases: readonly RuntimeRelease[];
  objects: ReadonlyMap<string, string>;
};

/** The trusted engine owns guest setup and teardown. No guest code gets native file paths. */
export type RuntimePluginEngine = {
  execute(
    installation: Installation,
    operation: WorkspaceOperation,
    signal: AbortSignal,
    connection?: WorkspaceConnection,
  ): ReturnType<NativeWorkspaceRunner['execute']>;
  connections?: boolean;
  sharedLinux?: boolean;
  projectFiles?: boolean;
  /** Verifies all four immutable inputs on the open handles, including published probes. */
  verifiesImages?: boolean;
  snapshots?: boolean;
  needsSnapshot?: boolean;
  releaseWorkspace?(): void;
  target: RuntimeTarget;
  /** Native engine and OS identity. The plugin service also binds the signed host digest. */
  fingerprint: string;
  /** Write a self-contained system layer. Settle only after releasing all writable handles. */
  prepare(installation: Installation, signal: AbortSignal): Promise<void>;
  /** Boot a fresh, offline, read-only instance and return one exit code per declared check. */
  probe(installation: Installation, signal: AbortSignal): Promise<readonly number[]>;
};

const FileUri = z.string().regex(/^file:\/\/\/[^/?#][^?#]*$/);
const Configuration = z.object({
  protocol: z.literal(1),
  environmentVersion: z.int().optional(),
  projectProtocol: z.int().optional(),
  verifiesImages: z.boolean().optional(),
  snapshotVersion: z.int().optional(),
  host: z.enum(['ios-jsc', 'android-v8']),
  architecture: z.string().min(1),
  kernelAbi: z.int().positive(),
  fingerprint: z.string().min(1),
  privateRoot: FileUri,
  bundledRoot: FileUri,
  bundle: z.object({
    version: z.string().min(1),
    digests: z.array(RuntimeAssetSchema.shape.sha256).min(1),
  }),
  catalogs: z.array(RuntimeAssetSchema).min(1),
});

function reference({ sha256, bytes }: RuntimeAsset) {
  return { sha256, bytes };
}

function toNative(
  scope: string,
  { key, releases, systemDigest }: Installation,
): WorkspaceInstallation {
  const linux = releases[0];
  if (linux?.kind !== 'linux') throw new Error('Missing Linux base');
  const packages = new Map<string, RuntimeAsset>();
  for (const release of releases) {
    if (release.kind === 'tool') {
      for (const asset of release.packages) packages.set(asset.sha256, asset);
    }
  }
  return {
    scope,
    key,
    ...(systemDigest ? { systemDigest } : {}),
    host: reference(linux.host),
    kernel: reference(linux.kernel),
    rootfs: reference(linux.rootfs),
    packages: [...packages.values()].map((asset) => ({ ...reference(asset), name: asset.name })),
    checks: releases.flatMap((release) => release.checks),
  };
}

// Resolve the container on the phone. Preserve the active profile, storage and directory slots.
function documentKeys(sources: string[]) {
  const root = Paths.document.uri.replace(/\/+$/, '') + '/';
  return sources.map((uri) => {
    if (!uri) return '';
    if (!uri.startsWith(root)) throw new RuntimePluginError('invalid');
    const path = decodeURIComponent(uri.slice(root.length));
    if (path.split('/').some((part) => !part || part === '.' || part === '..'))
      throw new RuntimePluginError('invalid');
    return path;
  });
}

/** A client without an approved, compatible channel binding has no local runtime. */
export function getRuntimeDevice() {
  const native = getWorkspaceRunner();
  if (!native) return null;
  let config: unknown;
  try {
    config = native.configuration();
  } catch {
    // An unavailable channel must not make the rest of the plugin catalog unusable.
    return null;
  }
  const parsed = Configuration.safeParse(config);
  if (!parsed.success) return null;
  const { host, fingerprint, privateRoot, catalogs, architecture, kernelAbi, protocol } =
    parsed.data;
  if (Platform.OS !== (host === 'ios-jsc' ? 'ios' : 'android')) return null;

  const { bundle, bundledRoot } = parsed.data;
  if (host === 'android-v8' && typeof native.restoreBundledAsset !== 'function') return null;

  // Both values are selected at boot. A profile switch or restore creates a new owner.
  const scope = sha256HexOfText(
    JSON.stringify([getActiveProfile().id, getStorageBoot().storageId]),
  );

  const invoke = async <T>(signal: AbortSignal, run: (id: string) => Promise<T>) => {
    signal.throwIfAborted();
    const id = randomUUID();
    const cancel = () => native.cancel(id);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      // Join native teardown before the installer can release its writer or discard the candidate.
      const result = await run(id);
      signal.throwIfAborted();
      return result;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };

  const sharedLinux = parsed.data.environmentVersion === 1;
  const projectProtocol = parsed.data.projectProtocol;

  // A missing or evicted hot profile must never block boot or invalidate a checkpoint.
  const profile = () => new File(Paths.cache, `workspace-jit-v1-${scope}`);
  const bootInput = (installation: Installation, mode: 'prepare' | 'execute') => {
    const input = toNative(scope, installation);
    if (sharedLinux && (mode === 'execute' || input.packages.length > 0)) {
      const memory = native.memoryInfo?.();
      if (memory) input.memory = memory;
    }
    return input;
  };

  const engine: RuntimePluginEngine = {
    sharedLinux,
    connections: sharedLinux && !!native.addListener && !!native.reply,
    verifiesImages: parsed.data.verifiesImages === true,
    snapshots: sharedLinux && parsed.data.snapshotVersion === 1,
    projectFiles: sharedLinux && (projectProtocol === 2 || projectProtocol === 3),
    target: { architecture, kernelAbi, protocol },
    fingerprint: JSON.stringify([host, fingerprint]),
    releaseWorkspace: () => native.releaseWorkspace?.(),
    execute: async (installation, operation, signal, connection) => {
      if (operation.kind === 'run' && operation.mount && !sharedLinux)
        throw new RuntimePluginError('unavailable');
      // Bundled hosts through build 392 expect an empty files array and the explicit
      // mount bit. No file content or access mode comes from the caller.
      const request =
        operation.kind === 'run'
          ? {
              ...operation,
              files: [],
              ...(operation.mount && {
                mount: {
                  ...operation.mount,
                  writable: true,
                  sources:
                    projectProtocol === 3
                      ? documentKeys(operation.mount.sources)
                      : operation.mount.sources,
                },
              }),
            }
          : operation;
      const input = bootInput(installation, 'execute');
      if (
        request.kind === 'snapshot' &&
        (!engine.snapshots || (input.memory?.availableMiB ?? 0) < 128)
      ) {
        return { exitCode: null, stdout: '', stderr: '' };
      }
      if (input.memory?.availableMiB) {
        try {
          const file = profile();
          const bytes = file.size;
          if (bytes > 0 && bytes <= 16 * 1024) input.hotspots = await file.text();
        } catch {
          // The OS can evict this file between stat and read.
        }
      }
      const { hotspots, lifecycle, ...result } = await invoke(signal, (id) => {
        if (connection) {
          if (!engine.connections || request.kind !== 'run')
            throw new RuntimePluginError('unavailable');
          return withConnection(native, id, connection, signal, () =>
            native.execute(id, input, {
              ...request,
              connection: connection.mode,
              environmentVersion: 1,
            }),
          );
        }
        if (!sharedLinux || request.kind === 'extend') return native.execute(id, input, request);
        return native.execute(id, input, { ...request, environmentVersion: 1 });
      });
      engine.needsSnapshot = lifecycle?.needsSnapshot === true;
      if (lifecycle)
        logger.info('Linux workspace lifecycle', { ...lifecycle, operation: request.kind });
      if (hotspots && result.exitCode === 0) {
        try {
          await profile().write(hotspots);
        } catch {
          // Storage pressure can drop the hint. The operation has already completed.
        }
      }
      return result;
    },
    prepare: (installation, signal) =>
      invoke(signal, (id) => native.prepare(id, bootInput(installation, 'prepare'))),
    probe: (installation, signal) =>
      invoke(signal, (id) => native.probe(id, toNative(scope, installation))),
  };

  return {
    directory: `${privateRoot.replace(/\/+$/, '')}/${scope}`,
    catalogs,
    engine,
    bundle: {
      ...bundle,
      directory: bundledRoot.replace(/\/+$/, ''),
      restore: host === 'android-v8' ? native.restoreBundledAsset?.bind(native) : undefined,
    },
  };
}
