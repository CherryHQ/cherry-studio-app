import * as FileSystem from 'expo-file-system/legacy';

import { recoverWorkspacePublication } from '@/backend/services/file/workspace';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import {
  RuntimePluginError,
  type RuntimeSelection,
  type RuntimeInstallProgress,
  type RuntimePluginsModule,
} from '@/shared/contracts/runtimePlugins';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { sha256HexOfText } from '@/shared/utils/sha256';

import {
  diskRecipe,
  matchesOriginalDisk,
  planRuntimePlugins,
  RuntimeAssetSchema,
  RuntimePluginPinSchema,
  type RuntimeAsset,
} from './catalog';
import { getRuntimeDevice, type Installation, type RuntimePluginEngine } from './device';
import { createRuntimeDownloads, type RuntimeDownloadOptions } from './downloads';
import { ensureProbed, publishInstallation, readInstallation } from './installation';
import { executeProject, runMountedProject } from './mount';
import { createProjectBindings, ProjectJob, type ProjectRunner } from './projects';
import { selectRegistry } from './registries';
import { describeRelease, pluginFailure } from './workflow';

export {
  planRuntimePlugins,
  RuntimeCatalogSchema,
  RuntimePlanError,
  type RuntimeCatalog,
  type RuntimePluginPin,
  type RuntimePluginPlan,
  type RuntimeTarget,
} from './catalog';

export type { ProjectRunner, ProjectResult } from './projects';
export type { RuntimePluginEngine } from './device';

export function createRuntimePluginsModule(options: {
  getRegion: RuntimeDownloadOptions['getRegion'];
  assertWritable(): void;
}) {
  const device = getRuntimeDevice();
  const runtime = device ? createRuntimePlugins({ ...device, getRegion: options.getRegion }) : null;
  let stopped = false;

  async function call<T>(
    signal: AbortSignal,
    writes: boolean,
    operation: (owner: NonNullable<typeof runtime>) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    if (!runtime || stopped) throw new RuntimePluginError('unavailable');
    try {
      if (writes) options.assertWritable();
      return await operation(runtime);
    } catch (error) {
      signal.throwIfAborted();
      if (stopped) throw new RuntimePluginError('unavailable');
      throw pluginFailure(error);
    }
  }

  const module: RuntimePluginsModule = {
    availability: () =>
      device && !stopped
        ? {
            status: 'supported',
            catalogs: device.catalogs.map(({ sha256 }) => sha256),
            sharedLinux: device.engine.sharedLinux,
          }
        : { status: 'unavailable' },
    readCatalog(digest, signal) {
      return call(signal, false, async (owner) => {
        const catalog = await owner.readCatalog(digest, signal);
        return catalog.releases.map(describeRelease);
      });
    },
    selected: (signal) => call(signal, false, (owner) => owner.selected(signal)),
    preview: (selection, signal) =>
      call(signal, false, (owner) => owner.preview(selection, signal)),
    install(selection, signal, progress) {
      // A departing page must not turn an observer error into a mirror failure for every caller.
      let listener = progress;
      const report = (event: RuntimeInstallProgress) => {
        try {
          listener?.(event);
        } catch {
          listener = undefined;
          loggerService.withContext('RuntimePlugins').warn('Detached a failing progress listener');
        }
      };
      return call(signal, true, (owner) => owner.install(selection, signal, report));
    },
  };
  const projects: ProjectRunner = {
    projectFiles: () => !stopped && device?.engine.projectFiles === true,
    sharedLinux: () => !stopped && device?.engine.sharedLinux === true,
    supported: () => module.availability().status === 'supported',
    async available(signal) {
      if (!runtime || stopped) return false;
      return !!(await module.selected(signal));
    },
    execute: (folderId, job, signal, attachments) =>
      call(signal, true, (owner) => owner.execute(folderId, job, signal, attachments)),
  };
  return {
    projects,
    module,
    busy: () => runtime?.busy() ?? false,
    async dispose() {
      stopped = true;
      await runtime?.dispose();
    },
  };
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
  if (!pins[0]) throw new RuntimePluginError('untrusted-catalog');
  const defaultBase = {
    catalog: pins[0].sha256,
    plugins: [{ id: 'linux', version: options.bundle.version }],
  };
  const bindings = createProjectBindings(root, defaultBase);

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

  async function catalog(digest: string, signal: AbortSignal) {
    // Never hydrate executable assets from disk metadata. A recipe is an alias for a
    // signed manifest, and resolves to the newest compatible host in this app.
    const exact = pins.find((entry) => entry.sha256 === digest);
    for (const pin of exact ? [exact] : pins) {
      const source = await downloads.readCatalog(pin, signal);
      const recipe = diskRecipe(source);
      const original = matchesOriginalDisk(digest, recipe);
      if (exact || recipe === digest || original) {
        const disk = original || (exact && pin !== pins[0]) ? digest : recipe;
        return { source, disk, recipe, pin };
      }
    }
    throw new RuntimePluginError('untrusted-catalog');
  }

  async function resolve(selection: RuntimeSelection, signal: AbortSignal) {
    const digest = selection.catalog;
    const requested = RuntimePluginPinSchema.array().parse(selection.plugins);
    // Choosing the same tools in a different order should reopen the same image.
    requested.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const { source, disk } = await catalog(digest, signal);
    const plan = planRuntimePlugins(source, requested, engine.target);
    const key = sha256HexOfText(
      JSON.stringify([
        disk,
        engine.target.architecture,
        engine.target.kernelAbi,
        engine.target.protocol,
        plan.releases.map(({ id, version }) => [id, version]),
      ]),
    );
    return { ...plan, disk, key, directory: `${root}/installations/${key}` };
  }

  async function inputs(selection: RuntimeSelection, signal: AbortSignal) {
    const plan = await resolve(selection, signal);
    const installed = await readInstallation(plan.directory, plan.key, signal);
    // The published image already contains the Alpine packages. Missing archives should
    // neither break an offline launch nor cause a repair prompt or unexpected download.
    const base = plan.releases[0];
    const assets =
      installed.status === 'ready' && base?.kind === 'linux'
        ? [base.host, base.kernel, base.rootfs]
        : plan.assets;
    return { plan, installed, assets };
  }

  async function inspect(selection: RuntimeSelection, signal: AbortSignal) {
    const { plan, installed, assets } = await inputs(selection, signal);
    const objects = new Map<string, string>();
    let missingBytes = 0;
    for (const asset of assets) {
      const uri = await downloads.inspect(asset, signal);
      if (uri) objects.set(asset.sha256, uri);
      else missingBytes += asset.bytes;
    }
    signal.throwIfAborted();
    const builtIn =
      installed.status === 'absent' &&
      !missingBytes &&
      selection.catalog === defaultBase.catalog &&
      plan.releases.length === 1;
    return { plan, objects, installed, assets, missingBytes, builtIn };
  }

  async function probe(installation: Installation, signal: AbortSignal) {
    const codes = await engine.probe(installation, signal);
    signal.throwIfAborted();
    if (
      codes.length !==
        installation.releases.reduce((total, item) => total + item.checks.length, 0) ||
      Array.from(codes).some((code) => code !== 0)
    )
      throw new RuntimePluginError('probe');
  }

  function probeKey(releases: Installation['releases']) {
    const base = releases[0];
    if (base?.kind !== 'linux') throw new RuntimePluginError('invalid');
    return JSON.stringify([engine.fingerprint, base.host.sha256]);
  }

  async function verified(
    directory: string,
    installation: Installation & { systemDigest: string },
    signal: AbortSignal,
  ) {
    await ensureProbed(
      directory,
      installation.systemDigest,
      probeKey(installation.releases),
      () => probe(installation, signal),
      signal,
    );
    signal.throwIfAborted();
    return installation;
  }

  // Both explicit installation and first use of the bundled base run under the same writer.
  async function prepareImage(
    plan: Awaited<ReturnType<typeof resolve>>,
    objects: Installation['objects'],
    signal: AbortSignal,
    progress?: (event: RuntimeInstallProgress) => void,
  ) {
    const { directory, key, releases } = plan;
    if (plan.extraDiskBytes && (await FileSystem.getFreeDiskStorageAsync()) < plan.extraDiskBytes)
      throw new RuntimePluginError('disk-space');
    signal.throwIfAborted();
    await publishInstallation(
      directory,
      key,
      probeKey(releases),
      async (systemImage) => {
        const installation = { key, systemImage, releases, objects };
        progress?.({ status: 'preparing' });
        signal.throwIfAborted();
        await engine.prepare(installation, signal);
        signal.throwIfAborted();
        progress?.({ status: 'probing' });
        signal.throwIfAborted();
        await probe(installation, signal);
      },
      signal,
    );
  }

  async function install(
    selection: RuntimeSelection,
    signal: AbortSignal,
    progress?: (event: RuntimeInstallProgress) => void,
  ) {
    const { plan, assets, installed, objects, missingBytes } = await inspect(selection, signal);
    // A mirror retry starts at zero for that archive. Keep one high-water mark for this install.
    let completed = 0;
    let reported = -1;
    function reportBytes(receivedBytes: number) {
      if (receivedBytes <= reported || receivedBytes >= missingBytes) return;
      reported = receivedBytes;
      progress?.({ status: 'downloading', receivedBytes, totalBytes: missingBytes });
    }
    reportBytes(0);
    for (const asset of assets) {
      if (objects.has(asset.sha256)) continue;
      const uri = await downloads.acquire(asset, signal, (event) => {
        if (event.status === 'downloading') reportBytes(completed + event.receivedBytes);
      });
      objects.set(asset.sha256, uri);
      completed += asset.bytes;
      reportBytes(completed);
    }
    if (missingBytes) progress?.({ status: 'verifying' });

    const release = await writer.acquire(signal);
    try {
      const { directory, key, releases } = plan;
      const activate = async () => {
        await bindings.select(
          { catalog: plan.disk, plugins: releases.map(({ id, version }) => ({ id, version })) },
          signal,
        );
        return key;
      };
      const current = await readInstallation(directory, key, signal);
      signal.throwIfAborted();
      if (current.status === 'ready') {
        await verified(
          directory,
          { key, objects, releases, systemImage: current.path, systemDigest: current.sha256 },
          signal,
        );
        return await activate();
      }
      // Invalidation after preview requires a new plan, including all setup archives.
      if (installed.status === 'ready') throw new RuntimePluginError('not-ready');
      await prepareImage(plan, objects, signal, progress);
      return await activate();
    } finally {
      release();
    }
  }

  async function open(selection: RuntimeSelection, signal: AbortSignal, pinned = false) {
    const { plan, objects, installed, missingBytes, builtIn } = await inspect(selection, signal);
    // Never generate a new ext4 image underneath an already-bound project.
    let current = installed;
    if (builtIn && !pinned) {
      await prepareImage(plan, objects, signal);
      current = await readInstallation(plan.directory, plan.key, signal);
    }
    if (missingBytes || current.status !== 'ready') throw new RuntimePluginError('not-ready');
    const installation = await verified(
      plan.directory,
      {
        key: plan.key,
        releases: plan.releases,
        objects,
        systemImage: current.path,
        systemDigest: current.sha256,
      },
      signal,
    );
    return { ...installation, disk: plan.disk };
  }

  async function projectTools(
    project: string,
    selection: RuntimeSelection,
    installation: Installation,
    signal: AbortSignal,
  ) {
    const applied = (await bindings.tools(project)) ?? selection;
    const active = await bindings.current();
    const previous = applied.plugins;
    if (
      active.plugins.length <= previous.length ||
      !previous.every(({ id, version }) =>
        active.plugins.some((tool) => tool.id === id && tool.version === version),
      )
    )
      return previous;
    const { source, recipe } = await catalog(active.catalog, signal);
    if (
      selection.catalog !== active.catalog &&
      selection.catalog !== recipe &&
      !matchesOriginalDisk(selection.catalog, recipe)
    )
      return previous;
    const { releases } = planRuntimePlugins(source, active.plugins, engine.target);
    const additions = releases.filter(
      (item) => item.kind === 'linux' || !previous.some((tool) => tool.id === item.id),
    );
    // An older project remains usable if a cached archive was evicted. Only an explicit
    // plugin install may go online. Native verifies the exact handles again before use.
    for (const item of additions) {
      if (item.kind !== 'tool') continue;
      for (const asset of item.packages) {
        if (!(await downloads.inspect(asset, signal))) return previous;
      }
    }
    // Only the native installer may mount verified archives. Never put a different
    // ext4 system under a live project, or replay a user command to apply an upgrade.
    const result = await executeProject(
      engine,
      root,
      { ...installation, releases: additions },
      { kind: 'extend', project },
      signal,
    );
    if (result.exitCode !== 0) throw new RuntimePluginError('probe');
    await bindings.recordTools(project, active, signal);
    return active.plugins;
  }

  return {
    busy: () => pending.size > 0,
    selected(signal: AbortSignal) {
      return run(signal, async (linked) => {
        const result = await bindings.current();
        linked.throwIfAborted();
        if (pins.some((pin) => pin.sha256 === result.catalog)) return result;
        const { pin, recipe } = await catalog(result.catalog, linked);
        return pin === pins[0] && recipe === result.catalog
          ? { ...result, catalog: pin.sha256 }
          : result;
      });
    },
    execute(
      folderId: string | null,
      input: ProjectJob,
      signal: AbortSignal,
      attachments: readonly FileAttachmentFact[] = [],
    ) {
      return run(signal, async (linked) => {
        const parsed = ProjectJob.safeParse(input);
        if (!parsed.success || (!folderId && (!engine.sharedLinux || folderId !== null)))
          throw new RuntimePluginError('invalid');
        const job = parsed.data;
        const release = await writer.acquire(linked);
        try {
          const binding = await bindings.resolve(folderId, engine.sharedLinux === true);
          const { project, selection, pinned } = binding;
          if (engine.projectFiles) await recoverWorkspacePublication(root + '/projects/' + project);
          const installation = await open(selection, linked, pinned);
          const tools = pinned
            ? await projectTools(project, selection, installation, linked)
            : installation.releases;
          if (
            job.kind === 'install' &&
            !tools.some((item) => item.id === (job.manager === 'npm' ? 'node' : 'python'))
          )
            throw new RuntimePluginError('missing');
          const folderKey = folderId && engine.projectFiles ? sha256HexOfText(folderId) : undefined;
          const operation =
            job.kind === 'install'
              ? {
                  ...job,
                  project,
                  ...(folderKey ? { folderKey } : {}),
                  registry: await selectRegistry(job.manager, options.getRegion, linked),
                }
              : { ...job, project };
          linked.throwIfAborted();
          if (!pinned) binding.selection = { ...selection, catalog: installation.disk };
          await bindings.bind(binding, linked);
          if (
            job.kind === 'run' &&
            engine.sharedLinux &&
            (folderId || (engine.projectFiles && attachments.length))
          ) {
            return await runMountedProject({
              engine,
              installation,
              root,
              project,
              folderId,
              folderKey,
              attachments,
              tools: tools.map(({ id }) => id),
              job,
              signal: linked,
            });
          }
          return await executeProject(engine, root, installation, operation, linked);
        } finally {
          release();
        }
      });
    },
    readCatalog(digest: string, signal: AbortSignal) {
      return run(signal, async (linked) => (await catalog(digest, linked)).source);
    },
    preview(selection: RuntimeSelection, signal: AbortSignal) {
      return run(signal, async (linked) => {
        const { plan, installed, missingBytes, builtIn } = await inspect(selection, linked);
        return {
          key: plan.key,
          releases: plan.releases.map(({ id, version }) => ({ id, version })),
          status: builtIn
            ? ('ready' as const)
            : missingBytes && installed.status === 'ready'
              ? ('repair' as const)
              : installed.status,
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
        const release = await writer.acquire(linked);
        try {
          return await open(selection, linked);
        } finally {
          release();
        }
      });
    },
    async dispose() {
      lifetime.abort();
      await downloads.dispose();
      await Promise.allSettled([...pending]);
      engine.releaseWorkspace?.();
    },
  };
}
