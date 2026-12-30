import * as FileSystem from 'expo-file-system/legacy';

import {
  downloadFile,
  FileDownloadError,
  type FileDownloadProgress,
} from '@/backend/services/download';
import { hashLocalFile } from '@/backend/services/file/hash';
import { regionalOrder, type NetworkRegion } from '@/backend/services/region';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { raceAbort } from '@/backend/utils/raceAbort';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { RuntimeAssetSchema, RuntimeCatalogSchema, type RuntimeAsset } from '../catalog';

type Observer = (progress: FileDownloadProgress) => void;
type Transfer = {
  bytes: number;
  controller: AbortController;
  observers: Set<Observer>;
  promise: Promise<string>;
};

export type RuntimeDownloadOptions = {
  /** Profile generation directory supplied by the app, private and excluded from backup. */
  directory: string;
  /** Signed app resources. An integrity failure must never trigger a network repair. */
  bundle: {
    directory: string;
    version: string;
    digests: readonly string[];
    restore?(sha256: string): Promise<void>;
  };
  getRegion(): Promise<NetworkRegion | null>;
};

// Only an opt-in development client can use the local release fixture over loopback.
const localFixture =
  typeof __DEV__ !== 'undefined' && __DEV__ && process.env.EXPO_PUBLIC_RUNTIME_FIXTURE === '1';

function releaseUrls(asset: RuntimeAsset, region: NetworkRegion | null) {
  const name = encodeURIComponent(asset.name);
  const path = `/CherryHQ/cherry-studio-app/releases/download/${encodeURIComponent(asset.tag)}/${name}`;
  if (localFixture) return ['http://127.0.0.1:18867' + path];
  if (asset.tag === 'alpine-v3.24-main' || asset.tag === 'alpine-v3.24-community') {
    const repository = asset.tag === 'alpine-v3.24-main' ? 'main' : 'community';
    const file = `/alpine/v3.24/${repository}/aarch64/${name}`;
    return regionalOrder(
      region,
      'https://mirrors.tuna.tsinghua.edu.cn' + file,
      'https://dl-cdn.alpinelinux.org' + file,
    );
  }
  return regionalOrder(region, 'https://gitcode.com' + path, 'https://github.com' + path);
}

/** Owns transfers for one storage generation. Only a content digest is used as a local file name. */
export function createRuntimeDownloads({ directory, bundle, getRegion }: RuntimeDownloadOptions) {
  const root = directory.replace(/\/+$/, '');
  if (!root.startsWith('file:///')) throw new FileDownloadError('invalid-request');
  const bundled = new Set(bundle.digests);
  const active = new Map<string, Transfer>();
  // Limit native transfers across overlapping installs, after coalescing identical objects.
  const slots = createConcurrencySlots(3);
  let disposed = false;

  function checkActive(signal: AbortSignal) {
    signal.throwIfAborted();
    if (disposed) throw new Error('Runtime downloads have stopped');
  }

  function destination(asset: RuntimeAsset) {
    return bundled.has(asset.sha256)
      ? `${bundle.directory}/${asset.sha256}`
      : `${root}/objects/${asset.sha256}`;
  }

  // Offline inspection must never trigger region lookup, even when the file needs repair.
  async function inspect(
    input: RuntimeAsset,
    signal: AbortSignal,
    verifier: 'local' | 'native' = 'local',
  ) {
    checkActive(signal);
    const asset = RuntimeAssetSchema.parse(input);
    const uri = destination(asset);
    async function matches() {
      const info = await FileSystem.getInfoAsync(uri);
      const valid =
        info.exists &&
        !info.isDirectory &&
        info.size === asset.bytes &&
        ((verifier === 'native' && bundled.has(asset.sha256)) ||
          (await hashLocalFile(uri, signal)) === asset.sha256);
      checkActive(signal);
      return valid;
    }
    if (await matches()) return uri;
    if (!bundled.has(asset.sha256)) return null;
    if (bundle.restore) {
      await bundle.restore(asset.sha256);
      checkActive(signal);
      if (await matches()) return uri;
    }
    throw new FileDownloadError('verification');
  }

  async function transfer(asset: RuntimeAsset, signal: AbortSignal, observers: Set<Observer>) {
    const local = await inspect(asset, signal);
    if (local) return local;
    const urls = releaseUrls(asset, localFixture ? null : await raceAbort(getRegion(), signal));
    for (const url of urls) {
      checkActive(signal);
      try {
        return await downloadFile({
          url,
          allowHttp: localFixture,
          destination: destination(asset),
          reuseCached: false,
          bytes: asset.bytes,
          maxBytes: asset.bytes,
          sha256: asset.sha256,
          timeoutMs: 30 * 60_000,
          signal,
          onProgress(progress) {
            for (const observer of observers) observer(progress);
          },
        });
      } catch (error) {
        checkActive(signal);
        if (
          !(error instanceof FileDownloadError) ||
          error.reason === 'disk-space' ||
          (error.code !== 'download' && error.code !== 'verification') ||
          url === urls.at(-1)
        )
          throw error;
      }
    }
    throw new FileDownloadError('download');
  }

  async function acquire(
    asset: RuntimeAsset,
    signal: AbortSignal,
    onProgress?: Observer,
  ): Promise<string> {
    checkActive(signal);
    const pin = RuntimeAssetSchema.parse(asset);
    const key = pin.sha256;
    let job = active.get(key);
    if (job?.controller.signal.aborted) {
      // The native downloader still owns the destination until cleanup finishes.
      await raceAbort(
        job.promise.catch(() => {}),
        signal,
      );
      return acquire(pin, signal, onProgress);
    }
    if (job && job.bytes !== pin.bytes) throw new FileDownloadError('invalid-request');
    if (!job) {
      const controller = new AbortController();
      const observers = new Set<Observer>();
      const promise = slots
        .acquire(controller.signal)
        .then((release) => transfer(pin, controller.signal, observers).finally(release))
        .finally(() => active.delete(key));
      job = { controller, observers, promise, bytes: pin.bytes };
      active.set(key, job);
    }
    // Each caller holds one independent interest, even when callbacks are identical.
    const observer: Observer = (progress) => onProgress?.(progress);
    job.observers.add(observer);
    try {
      const uri = await raceAbort(job.promise, signal);
      checkActive(signal);
      return uri;
    } finally {
      job.observers.delete(observer);
      if (!job.observers.size && active.get(key) === job) {
        job.controller.abort();
        await job.promise.catch(() => {});
      }
    }
  }

  async function readCatalog(input: RuntimeAsset, signal: AbortSignal) {
    const pin = RuntimeAssetSchema.parse(input);
    if (!bundled.has(pin.sha256)) throw new FileDownloadError('verification');
    const uri = await inspect(pin, signal);
    if (!uri) throw new FileDownloadError('verification');
    const raw = await FileSystem.readAsStringAsync(uri);
    checkActive(signal);
    // Authenticate the exact text being parsed even if the object changed after native verification.
    if (sha256HexOfText(raw) !== pin.sha256) throw new FileDownloadError('verification');
    const result = safeParseJson(raw);
    const parsed = result.ok && RuntimeCatalogSchema.safeParse(result.value);
    if (!parsed || !parsed.success) throw new FileDownloadError('verification');
    for (const release of parsed.data.releases) {
      if (
        release.kind === 'linux' &&
        [release.host, release.kernel, release.rootfs].some((asset) => !bundled.has(asset.sha256))
      ) {
        throw new FileDownloadError('verification');
      }
    }
    return parsed.data;
  }

  async function dispose() {
    disposed = true;
    const jobs = [...active.values()];
    for (const job of jobs) job.controller.abort();
    await Promise.allSettled(jobs.map((job) => job.promise));
  }

  return { acquire, inspect, readCatalog, dispose };
}
