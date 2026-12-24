import * as FileSystem from 'expo-file-system/legacy';

import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { sha256HexOfText } from '@/shared/utils/sha256';

import {
  planRuntimePlugins,
  RuntimeAssetSchema,
  RuntimePluginPinSchema,
  type RuntimeAsset,
  type RuntimePluginPin,
  type RuntimeRelease,
  type RuntimeTarget,
} from './catalog';
import {
  createRuntimeDownloads,
  type RuntimeDownloadOptions,
  type RuntimeDownloadProgress,
} from './downloads';
import { publishInstallation, readInstallation } from './installation';

export {
  planRuntimePlugins,
  RuntimeCatalogSchema,
  RuntimePlanError,
  type RuntimeCatalog,
  type RuntimePluginPin,
  type RuntimePluginPlan,
  type RuntimeTarget,
} from './catalog';

export type RuntimeSelection = { catalog: string; plugins: readonly RuntimePluginPin[] };

type Installation = {
  key: string;
  systemImage: string;
  releases: readonly RuntimeRelease[];
  objects: ReadonlyMap<string, string>;
};

/** The trusted engine owns guest setup and teardown. No guest code gets native file paths. */
export type RuntimePluginEngine = {
  target: RuntimeTarget;
  /** Bound to the OS, app, engine and capability probe revision. */
  fingerprint: string;
  /** Write a self-contained system layer. Settle only after releasing all writable handles. */
  prepare(installation: Installation, signal: AbortSignal): Promise<void>;
  /** Boot a fresh, offline, read-only instance and return one exit code per declared check. */
  probe(installation: Installation, signal: AbortSignal): Promise<readonly number[]>;
};

export type RuntimeInstallProgress =
  | { status: 'preparing' | 'probing' }
  | (RuntimeDownloadProgress & { name: string });

export class RuntimeInstallError extends Error {
  constructor(
    readonly code: 'untrusted-catalog' | 'missing-catalog' | 'disk-space' | 'probe' | 'not-ready',
  ) {
    super(code);
    this.name = 'RuntimeInstallError';
  }
}

/** Create once per supported storage generation. Merely creating the owner performs no I/O. */
export function createRuntimePlugins(
  options: RuntimeDownloadOptions & {
    /** Channel-approved current and retained release pins. Never obtained from a project. */
    catalogs: readonly RuntimeAsset[];
    engine: RuntimePluginEngine;
  },
) {
  const downloads = createRuntimeDownloads(options);
  const pins = options.catalogs.map((pin) => RuntimeAssetSchema.parse(pin));
  const writer = createConcurrencySlots(1);
  const lifetime = new AbortController();
  const pending = new Set<Promise<unknown>>();
  const root = options.directory.replace(/\/+$/, '');
  const { engine } = options;

  function run<T>(signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const linked = linkAbortSignals([signal, lifetime.signal]);
    // Start synchronously so the caller cannot change the selected builds before validation.
    const result = (async () => {
      linked.signal.throwIfAborted();
      return operation(linked.signal);
    })().finally(() => {
      linked.dispose();
      pending.delete(result);
    });
    pending.add(result);
    return result;
  }

  async function catalog(digest: string, mode: 'download' | 'offline', signal: AbortSignal) {
    const pin = pins.find((entry) => entry.sha256 === digest);
    if (!pin) throw new RuntimeInstallError('untrusted-catalog');
    const result = await downloads.readCatalog(pin, mode, signal);
    if (!result) throw new RuntimeInstallError('missing-catalog');
    return result;
  }

  async function resolve(selection: RuntimeSelection, signal: AbortSignal) {
    const digest = selection.catalog;
    const requested = RuntimePluginPinSchema.array().parse(selection.plugins);
    // Choosing the same tools in a different order should reopen the same image.
    requested.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const source = await catalog(digest, 'offline', signal);
    const plan = planRuntimePlugins(source, requested, engine.target);
    const key = sha256HexOfText(
      JSON.stringify([
        digest,
        engine.fingerprint,
        engine.target.architecture,
        engine.target.kernelAbi,
        engine.target.protocol,
        plan.releases.map(({ id, version }) => [id, version]),
      ]),
    );
    return { ...plan, key, directory: `${root}/installations/${key}` };
  }

  async function inspect(selection: RuntimeSelection, signal: AbortSignal) {
    const plan = await resolve(selection, signal);
    const objects = new Map<string, string>();
    let missingBytes = 0;
    for (const asset of plan.assets) {
      const uri = await downloads.inspect(asset, signal);
      if (uri) objects.set(asset.sha256, uri);
      else missingBytes += asset.bytes;
    }
    const installed = await readInstallation(plan.directory, plan.key, signal);
    signal.throwIfAborted();
    return { plan, objects, installed, missingBytes };
  }

  async function install(
    selection: RuntimeSelection,
    signal: AbortSignal,
    progress?: (event: RuntimeInstallProgress) => void,
  ) {
    const plan = await resolve(selection, signal);
    const objects = new Map<string, string>();
    for (const asset of plan.assets) {
      const uri = await downloads.acquire(asset, signal, (event) =>
        progress?.({ ...event, name: asset.name }),
      );
      objects.set(asset.sha256, uri);
    }

    const release = await writer.acquire(signal);
    try {
      const { directory, key, releases } = plan;
      const current = await readInstallation(directory, key, signal);
      signal.throwIfAborted();
      if (current.status === 'ready') return key;
      if (plan.extraDiskBytes && (await FileSystem.getFreeDiskStorageAsync()) < plan.extraDiskBytes)
        throw new RuntimeInstallError('disk-space');
      signal.throwIfAborted();
      await publishInstallation(
        directory,
        key,
        async (systemImage) => {
          const installation = { key, systemImage, releases, objects };
          progress?.({ status: 'preparing' });
          signal.throwIfAborted();
          await engine.prepare(installation, signal);
          signal.throwIfAborted();
          progress?.({ status: 'probing' });
          signal.throwIfAborted();
          const codes = await engine.probe(installation, signal);
          signal.throwIfAborted();
          if (
            codes.length !== releases.reduce((total, item) => total + item.checks.length, 0) ||
            Array.from(codes).some((code) => code !== 0)
          )
            throw new RuntimeInstallError('probe');
        },
        signal,
      );
      return key;
    } finally {
      release();
    }
  }

  return {
    readCatalog(digest: string, mode: 'offline' | 'download', signal: AbortSignal) {
      return run(signal, (linked) => catalog(digest, mode, linked));
    },
    preview(selection: RuntimeSelection, signal: AbortSignal) {
      return run(signal, async (linked) => {
        const { plan, installed, missingBytes } = await inspect(selection, linked);
        return {
          key: plan.key,
          releases: plan.releases.map(({ id, version }) => ({ id, version })),
          status:
            missingBytes && installed.status === 'ready' ? ('repair' as const) : installed.status,
          downloadBytes: missingBytes,
          reusedBytes: plan.bytes - missingBytes,
          extraDiskBytes: installed.status === 'ready' ? 0 : plan.extraDiskBytes,
        };
      });
    },
    install(
      selection: RuntimeSelection,
      signal: AbortSignal,
      progress?: (event: RuntimeInstallProgress) => void,
    ) {
      return run(signal, (linked) => install(selection, linked, progress));
    },
    /** Backend-only launch input. Opening never initiates repairs or network access. */
    open(selection: RuntimeSelection, signal: AbortSignal): Promise<Installation> {
      return run(signal, async (linked) => {
        const { plan, objects, installed, missingBytes } = await inspect(selection, linked);
        if (missingBytes || installed.status !== 'ready')
          throw new RuntimeInstallError('not-ready');
        return { key: plan.key, releases: plan.releases, objects, systemImage: installed.path };
      });
    },
    async dispose() {
      lifetime.abort();
      await downloads.dispose();
      await Promise.allSettled([...pending]);
    },
  };
}
