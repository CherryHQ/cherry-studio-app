import * as FileSystem from 'expo-file-system/legacy';

import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { hashLocalFile } from '@/backend/services/file/hash';
import type { NetworkRegion } from '@/backend/services/region';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  VoiceError,
  type VoiceModelModule,
  type VoiceModelState,
  type VoiceModelStatus,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getVoiceInput } from '../../../../modules/voice-input';

export type VoiceModelManifest = {
  directory: string;
  files: readonly { name: string; bytes: number; sha256: string }[];
  url(name: string, region: NetworkRegion): string;
};

const logger = loggerService.withContext('VoiceModel');

/** One app generation owns download, verification and deletion. No startup work until requested. */
export function createVoiceModel(
  manifest: VoiceModelManifest,
  getRegion: () => Promise<NetworkRegion>,
) {
  const totalBytes = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  let state: VoiceModelState = {
    status: 'not-downloaded',
    receivedBytes: 0,
    hasLocalFiles: false,
    totalBytes,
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
      hasLocalFiles,
      totalBytes,
      ...(failure ? { failure } : {}),
    };
    listeners.forEach((listener) => listener());
  }

  async function directory() {
    const native = getVoiceInput();
    if (!native)
      throw new VoiceError('unsupported', 'Offline voice needs a compatible native client.');
    return `${(await native.modelDirectory()).replace(/\/$/, '')}/${manifest.directory}/`;
  }

  async function inventory() {
    const root = await directory();
    const files = await Promise.all(
      manifest.files.map(async (asset) => {
        const uri = root + asset.name;
        return { asset, uri, file: await FileSystem.getInfoAsync(uri) };
      }),
    );
    // A killed transfer can leave a .part file without a single usable asset.
    let hasLocalFiles = files.some(({ file }) => file.exists);
    if (!hasLocalFiles) {
      for (const { uri } of files) {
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
    // Verification can throw even when the files exist. Keep deletion available in that case.
    publish('checking', state.receivedBytes, undefined, hasLocalFiles);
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
    if (corrupt) return publish('failed', received, 'model-verification-failed');
    publish(verified ? 'ready' : 'not-downloaded', received);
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
      .then(() => operation(controller.signal))
      .catch(async (error: unknown) => {
        // Progress includes temporary bytes that the downloader may already have removed.
        const hasLocalFiles =
          status === 'downloading' && !stopped
            ? await inventory().then(
                (snapshot) => snapshot.hasLocalFiles,
                () => state.hasLocalFiles,
              )
            : state.hasLocalFiles;
        if (controller.signal.aborted) {
          publish(previous.status, previous.receivedBytes, previous.failure, hasLocalFiles);
          return;
        }
        verified = false;
        logger.warn('Offline model operation failed', { error });
        const failure =
          !(error instanceof FileDownloadError) || error.reason === 'disk-space'
            ? 'model-storage-failed'
            : error.code === 'verification'
              ? 'model-verification-failed'
              : 'model-download-failed';
        publish('failed', previous.receivedBytes, failure, hasLocalFiles);
        throw error;
      })
      .finally(() => {
        active = undefined;
      });
    active = { status, controller, promise };
    return promise;
  }

  const module: VoiceModelModule = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    download() {
      if (leases) return Promise.reject(new VoiceError('busy', 'The offline model is in use.'));
      return run('downloading', async (signal) => {
        const root = await directory();
        signal.throwIfAborted();
        const region = await raceAbort(getRegion(), signal);
        let completed = 0;
        for (const asset of manifest.files) {
          signal.throwIfAborted();
          publish('downloading', completed);
          await downloadFile({
            url: manifest.url(asset.name, region),
            destination: `${root}${asset.name}`,
            sha256: asset.sha256,
            bytes: asset.bytes,
            maxBytes: asset.bytes,
            timeoutMs: 30 * 60_000,
            signal,
            onProgress(progress) {
              publish(
                progress.status,
                completed +
                  (progress.status === 'downloading' ? progress.receivedBytes : asset.bytes),
              );
            },
          });
          completed += asset.bytes;
        }
        signal.throwIfAborted();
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
        await FileSystem.deleteAsync(root, { idempotent: true });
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
        if (!leases) await run('checking', inspect);
      } catch {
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
