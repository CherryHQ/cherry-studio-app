import * as FileSystem from 'expo-file-system/legacy';

import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { hashLocalFile } from '@/backend/services/file/hash';
import type { NetworkRegion } from '@/backend/services/region';
import type { ConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  VoiceError,
  type VoiceModelModule,
  type VoiceModelState,
  type VoiceModelStatus,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getVoiceInput } from '../../../../modules/voice-input';
import { getSenseVoiceAssets, SENSE_VOICE_ASSETS, SENSE_VOICE_DIRECTORY } from './senseVoiceAssets';

const logger = loggerService.withContext('VoiceModel');

export type VoiceAsset = {
  name: string;
  url: string;
  sha256: string;
  bytes: number;
  /** Optional alternatives in the same priority order for every file in a package. */
  mirrors?: readonly string[];
};

export function createVoiceModel(getRegion: () => Promise<NetworkRegion>) {
  return createVoiceModelFiles({
    directoryName: SENSE_VOICE_DIRECTORY,
    assets: SENSE_VOICE_ASSETS,
    getRegion,
    resolveAssets: getSenseVoiceAssets,
  });
}

export type SharedVoiceFiles = {
  writes: ConcurrencySlots;
  file: string;
  removeIfUnused(root: string): Promise<void>;
};

/** A package can share a directory and immutable files with sibling voices. */
export function createVoiceModelFiles({
  directoryName,
  assets,
  getRegion,
  resolveAssets,
  shared,
}: {
  directoryName: string;
  assets: readonly VoiceAsset[];
  getRegion(): Promise<NetworkRegion>;
  resolveAssets(region: NetworkRegion): readonly VoiceAsset[];
  shared?: SharedVoiceFiles;
}) {
  const totalBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  let state: VoiceModelState = {
    status: 'not-downloaded',
    receivedBytes: 0,
    totalBytes,
    hasLocalFiles: false,
  };
  const listeners = new Set<() => void>();
  let active:
    | { status: VoiceModelState['status']; controller: AbortController; promise: Promise<void> }
    | undefined;
  let stopped = false;
  let verified = false;
  let leases = 0;

  function publish(
    status: VoiceModelState['status'],
    receivedBytes = state.receivedBytes,
    failure?: VoiceModelState['failure'],
    hasLocalFiles = state.hasLocalFiles,
  ) {
    if (
      state.status === status &&
      state.receivedBytes === receivedBytes &&
      state.hasLocalFiles === hasLocalFiles &&
      state.failure === failure
    )
      return;
    state = {
      status,
      receivedBytes,
      totalBytes,
      hasLocalFiles,
      ...(failure ? { failure } : {}),
    };
    listeners.forEach((listener) => listener());
  }

  async function directory() {
    const native = getVoiceInput();
    if (!native)
      throw new VoiceError('unsupported', 'Offline voice needs a compatible native client.');
    return `${(await native.modelDirectory()).replace(/\/$/, '')}/${directoryName}/`;
  }

  async function inventory() {
    const root = await directory();
    const files = await Promise.all(
      assets.map(async (asset) => {
        const uri = root + asset.name;
        return { asset, uri, file: await FileSystem.getInfoAsync(uri) };
      }),
    );
    const owned = shared ? files.filter(({ asset }) => asset.name === shared.file) : files;
    let hasLocalFiles = owned.some(({ file }) => file.exists);
    // A killed transfer can leave a .part file without any usable asset.
    if (!hasLocalFiles) {
      for (const { uri } of owned) {
        if ((await FileSystem.getInfoAsync(uri + '.part')).exists) {
          hasLocalFiles = true;
          break;
        }
      }
    }
    return { files, hasLocalFiles };
  }

  async function inspect(signal: AbortSignal) {
    const { files, hasLocalFiles } = await inventory();
    let received = 0;
    let corrupt = false;
    for (const { asset, uri, file } of files) {
      signal.throwIfAborted();
      if (!file.exists) continue;
      if (
        !file.isDirectory &&
        file.size === asset.bytes &&
        (verified || (await hashLocalFile(uri, signal)) === asset.sha256)
      )
        received += asset.bytes;
      else corrupt = true;
    }
    signal.throwIfAborted();
    verified = received === totalBytes;
    if (corrupt && hasLocalFiles)
      return publish('failed', received, 'model-verification-failed', hasLocalFiles);
    publish(verified ? 'ready' : 'not-downloaded', received, undefined, hasLocalFiles);
  }

  function run(
    status: VoiceModelState['status'],
    operation: (signal: AbortSignal) => Promise<void>,
  ) {
    if (stopped) return Promise.reject(new Error('Voice model owner has stopped'));
    if (active)
      return active.status === status || status === 'checking'
        ? active.promise
        : Promise.reject(new VoiceError('busy', 'The offline model is busy.'));
    const controller = new AbortController();
    const previous = state;
    publish(status);
    const promise = Promise.resolve()
      .then(async () => {
        const { signal } = controller;
        // Only sibling mutations serialize. A confirmed voice remains readable during another download.
        const release =
          shared && status !== 'checking' ? await shared.writes.acquire(signal) : undefined;
        try {
          signal.throwIfAborted();
          await operation(signal);
        } finally {
          release?.();
        }
      })
      .catch(async (error: unknown) => {
        // Transfer progress includes temporary bytes. Only the on-disk package can offer removal.
        const hasLocalFiles =
          status === 'downloading' && !stopped
            ? await inventory().then(
                (snapshot) => snapshot.hasLocalFiles,
                () => previous.hasLocalFiles,
              )
            : previous.hasLocalFiles;
        if (controller.signal.aborted) {
          // Completed files remain reusable. A later refresh reconciles them before use.
          publish(
            previous.status === 'ready' ? 'ready' : 'not-downloaded',
            previous.receivedBytes,
            undefined,
            hasLocalFiles,
          );
          return;
        }
        verified = false;
        logger.warn('Offline model operation failed', { error });
        publish(
          'failed',
          state.receivedBytes,
          error instanceof FileDownloadError
            ? error.code === 'verification'
              ? 'model-verification-failed'
              : 'model-download-failed'
            : 'model-storage-failed',
          hasLocalFiles,
        );
        throw error;
      })
      .finally(() => {
        active = undefined;
      });
    active = { status, controller, promise };
    return promise;
  }

  async function downloadAssets(root: string, sources: readonly VoiceAsset[], signal: AbortSignal) {
    // Skip a failed mirror for the rest of this download, including the selected voice after yomi.
    let mirrorIndex = 0;
    let completed = 0;
    for (const asset of sources) {
      while (true) {
        signal.throwIfAborted();
        const mirror = asset.mirrors?.[mirrorIndex];
        publish('downloading', completed);
        try {
          await downloadFile({
            url: mirror ?? asset.url,
            destination: root + asset.name,
            sha256: asset.sha256,
            bytes: asset.bytes,
            maxBytes: asset.bytes,
            // Bound a stalled mirror for small voice files. Keep the original source budget.
            timeoutMs: mirror ? 60_000 : 30 * 60_000,
            signal,
            onProgress(progress) {
              publish(
                progress.status,
                completed +
                  (progress.status === 'downloading' ? progress.receivedBytes : asset.bytes),
              );
            },
          });
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (
            !mirror ||
            !(error instanceof FileDownloadError) ||
            error.code !== 'download' ||
            error.reason
          )
            throw error;
          mirrorIndex++;
        }
      }
      completed += asset.bytes;
    }
    signal.throwIfAborted();
  }

  const module: VoiceModelModule = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh() {
      if (leases) return Promise.resolve();
      return run('checking', inspect);
    },
    download() {
      if (leases) return Promise.reject(new VoiceError('busy', 'The offline model is in use.'));
      // Recheck installed files locally. Only missing or corrupt assets need another transfer.
      if (state.failure === 'model-load-failed') return module.refresh();
      return run('downloading', async (signal) => {
        const root = await directory();
        signal.throwIfAborted();
        const sources = resolveAssets(await raceAbort(getRegion(), signal));
        try {
          await downloadAssets(root, sources, signal);
        } catch (error) {
          // Do not leave a shared frontend without a single voice after cancellation or failure.
          if (shared) await shared.removeIfUnused(root).catch(() => {});
          throw error;
        }
        verified = true;
        publish('ready', totalBytes, undefined, true);
      });
    },
    async cancel() {
      const current = active;
      current?.controller.abort();
      await current?.promise.catch(() => {});
    },
    remove() {
      if (leases || active)
        return Promise.reject(new VoiceError('busy', 'The offline model is busy.'));
      return run('removing', async (signal) => {
        const root = await directory();
        signal.throwIfAborted();
        verified = false;
        if (shared) {
          await FileSystem.deleteAsync(root + shared.file, { idempotent: true });
          await FileSystem.deleteAsync(root + shared.file + '.part', { idempotent: true });
          await shared.removeIfUnused(root);
        } else {
          await FileSystem.deleteAsync(root, { idempotent: true });
        }
        publish('not-downloaded', 0, undefined, false);
      });
    },
  };

  return {
    module,
    async status(signal: AbortSignal): Promise<VoiceModelStatus> {
      signal.throwIfAborted();
      if (state.failure) return state.failure;
      if (active && active.status !== 'checking') return 'needs-model';
      try {
        await module.refresh();
      } catch {
        // A storage failure belongs to this package. Sibling voices can still be used.
        signal.throwIfAborted();
        return 'model-storage-failed';
      }
      signal.throwIfAborted();
      return state.failure ?? (state.status === 'ready' ? 'ready' : 'needs-model');
    },
    async acquire(signal: AbortSignal) {
      if (active?.status === 'checking') await active.promise;
      signal.throwIfAborted();
      if (state.failure) throw new VoiceError(state.failure, 'The offline model is unavailable.');
      if (stopped || active || !verified)
        throw new VoiceError('model-not-downloaded', 'The offline model is not ready.');
      // Reserve before resolving the path, so deletion cannot race native initialization.
      leases++;
      try {
        const root = await directory();
        signal.throwIfAborted();
        return {
          directory: root,
          markLoadFailure() {
            verified = false;
            publish('failed', state.receivedBytes, 'model-load-failed');
          },
          release: () => {
            leases--;
          },
        };
      } catch (error) {
        leases--;
        throw error;
      }
    },
    async dispose() {
      stopped = true;
      await module.cancel();
      listeners.clear();
    },
  };
}

export type VoiceModel = ReturnType<typeof createVoiceModel>;
