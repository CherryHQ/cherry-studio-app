import * as FileSystem from 'expo-file-system/legacy';

import { fileLibraryService } from '@/backend/data/services/fileLibrary';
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
import {
  getRuntimeDevice,
  type Installation,
  type RuntimePluginEngine,
  type WorkspaceConnection,
} from './device';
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
export type { RuntimePluginEngine, WorkspaceConnection } from './device';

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
    connections: () => !stopped && device?.engine.connections === true,
    projectFiles: () => !stopped && device?.engine.projectFiles === true,
    sharedLinux: () => !stopped && device?.engine.sharedLinux === true,
    supported: () => module.availability().status === 'supported',
    async available(signal) {
      if (!runtime || stopped) return false;
      return !!(await module.selected(signal));
    },
    execute: (folderId, job, signal, attachments, connection) =>
      call(signal, true, (owner) => owner.execute(folderId, job, signal, attachments, connection)),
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
  let idle: ReturnType<typeof setTimeout> | undefined;
  let preloading: { manager: 'npm' | 'pip'; controller: AbortController } | undefined;

  // The writer covers the library transaction as well as the disk. Never ask
  // the VM to seal an unpublished journal or keep an old job's project handles.
  function scheduleSnapshot(tools: readonly { id: string }[] = []) {
    if (!engine.snapshots || lifetime.signal.aborted) return;
    clearTimeout(idle);
    const [next, ...rest] = tools.filter(({ id }) => id === 'node' || id === 'python');
    const manager = next ? (next.id === 'node' ? 'npm' : 'pip') : undefined;
    idle = setTimeout(() => {
      idle = undefined;
      if (lifetime.signal.aborted) return;
      if (pending.size) return scheduleSnapshot(tools);
      const controller = new AbortController();
      if (manager) preloading = { manager, controller };
      void run(controller.signal, async (signal) => {
        const release = await writer.acquire(signal);
        try {
          const binding = await bindings.resolve(null, true);
          const { project, selection, pinned } = binding;
          if (!pinned && !manager) return;
          if (pinned) await recoverWorkspacePublication(root + '/projects/' + project);
          const installation = await open(selection, signal, pinned ? 'execute' : 'unbound');
          if (!pinned) {
            // Avoid claiming an existing legacy disk during a speculative warm-up.
            if (
              (await FileSystem.getInfoAsync(root + '/projects')).exists &&
              (await FileSystem.readDirectoryAsync(root + '/projects')).some((key) =>
                /^[a-f0-9]{64}$/.test(key),
              )
            )
              return;
            await bindings.bind(
              { ...binding, selection: { ...selection, catalog: installation.disk } },
              signal,
            );
          }
          signal.throwIfAborted();
          const result = await engine.execute(
            installation,
            { kind: 'snapshot', project, manager },
            signal,
          );
          // Give native a chance to reclaim the previous snapshot buffers before
          // sampling the next installer's budget. A foreground job cancels this timer.
          if (result.exitCode === 0 && rest.length && !signal.aborted) scheduleSnapshot(rest);
        } finally {
          release();
        }
      })
        .catch(() => {
          if (!controller.signal.aborted && !lifetime.signal.aborted)
            loggerService.withContext('RuntimePlugins').warn('Linux cache preparation skipped');
        })
        .finally(() => {
          if (preloading?.controller === controller) preloading = undefined;
        });
    }, 1500);
  }

  function foreground(manager?: 'npm' | 'pip') {
    clearTimeout(idle);
    // A matching install is already next in the writer queue. Let it inherit
    // the unbound worker instead of killing it and loading every module again.
    if (preloading && preloading.manager !== manager) preloading.controller.abort();
  }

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
    const { source, disk, recipe } = await catalog(digest, signal);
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
    return { ...plan, disk, recipe, key, directory: `${root}/installations/${key}` };
  }

  type Plan = Awaited<ReturnType<typeof resolve>>;
  type ImageUse = 'unbound' | 'bound' | 'execute';
  async function sharedDisk() {
    if (!engine.sharedLinux) return null;
    const binding = await bindings.resolve(null, true);
    if (!binding.pinned) return null;
    const applied = (await bindings.tools(binding.project)) ?? binding.selection;
    return { ...binding, applied };
  }

  function includesAll(next: RuntimeSelection['plugins'], previous: RuntimeSelection['plugins']) {
    return previous.every(({ id, version }) =>
      next.some((tool) => tool.id === id && tool.version === version),
    );
  }

  function compatibleDisk(catalog: string, plan: Plan) {
    return (
      catalog === plan.disk || catalog === plan.recipe || matchesOriginalDisk(catalog, plan.recipe)
    );
  }

  function pendingTools(applied: RuntimeSelection, plan: Plan) {
    return plan.releases
      .filter((item) => item.kind === 'tool')
      .filter((item) => !applied.plugins.some((tool) => tool.id === item.id));
  }

  function validateExtension(
    binding: NonNullable<Awaited<ReturnType<typeof sharedDisk>>>,
    plan: Plan,
  ) {
    if (!compatibleDisk(binding.selection.catalog, plan))
      throw new RuntimePluginError('incompatible');
    if (!includesAll(plan.releases, binding.applied.plugins))
      throw new RuntimePluginError('conflict');
    return pendingTools(binding.applied, plan);
  }

  // Preview and install target the disk that commands will actually open. Its original
  // system image is immutable. An already-applied tool never needs its archive again.
  async function inspect(
    selection: RuntimeSelection,
    signal: AbortSignal,
    purpose: 'plugins' | ImageUse,
  ) {
    const plan = await resolve(selection, signal);
    const binding = purpose === 'plugins' ? await sharedDisk() : null;
    // Only a bound execution may delegate hashing. Catalogs, previews and downloads
    // still authenticate locally, as do clients without the native handle checks.
    const verifier = purpose === 'execute' && engine.verifiesImages ? 'native' : 'local';
    const image = binding ? await resolve(binding.selection, signal) : plan;
    const installed = await readInstallation(image.directory, image.key, signal, verifier);
    if (binding && installed.status !== 'ready') throw new RuntimePluginError('not-ready');
    const additions = binding ? validateExtension(binding, plan) : [];
    const required = new Set(
      additions.flatMap((tool) => tool.packages.map((asset) => asset.sha256)),
    );
    const base = plan.releases[0];
    if (base?.kind !== 'linux') throw new RuntimePluginError('invalid');
    const assets =
      installed.status === 'ready'
        ? [
            base.host,
            base.kernel,
            base.rootfs,
            ...plan.assets.filter((asset) => required.has(asset.sha256)),
          ]
        : plan.assets;
    const objects = new Map<string, string>();
    let missingBytes = 0;
    for (const asset of assets) {
      const uri = await downloads.inspect(asset, signal, verifier);
      if (uri) objects.set(asset.sha256, uri);
      else missingBytes += asset.bytes;
    }
    signal.throwIfAborted();
    const builtIn =
      installed.status === 'absent' &&
      !missingBytes &&
      selection.catalog === defaultBase.catalog &&
      plan.releases.length === 1;
    return { plan, image, objects, installed, assets, missingBytes, builtIn, additions };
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
      // Publication already required every tool check. Native authenticates this exact
      // immutable image again on open. Only the new engine's Linux boot needs testing.
      () =>
        probe(
          engine.sharedLinux && engine.verifiesImages
            ? { ...installation, releases: installation.releases.slice(0, 1) }
            : installation,
          signal,
        ),
      signal,
    );
    signal.throwIfAborted();
    return installation;
  }

  // Both explicit installation and first use of the bundled base run under the same writer.
  async function prepareImage(
    plan: Plan,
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
    const { plan, assets, installed, objects, missingBytes } = await inspect(
      selection,
      signal,
      'plugins',
    );
    if (missingBytes) {
      let receivedBytes = 0;
      progress?.({ status: 'downloading', receivedBytes, totalBytes: missingBytes });
      const failed = new AbortController();
      const batch = linkAbortSignals([signal, failed.signal]);
      const transfers = assets
        .filter((asset) => !objects.has(asset.sha256))
        .map(async (asset) => {
          // A retry starts at zero for just this archive. Count only new bytes across mirrors.
          let credited = 0;
          function credit(bytes: number) {
            if (bytes <= credited || batch.signal.aborted) return;
            receivedBytes += bytes - credited;
            credited = bytes;
            if (receivedBytes < missingBytes)
              progress?.({ status: 'downloading', receivedBytes, totalBytes: missingBytes });
          }
          const uri = await downloads.acquire(asset, batch.signal, (event) => {
            if (event.status === 'downloading') credit(event.receivedBytes);
          });
          objects.set(asset.sha256, uri);
          credit(asset.bytes);
        });
      try {
        await Promise.all(transfers);
      } catch (error) {
        failed.abort(error);
        await Promise.allSettled(transfers);
        throw error;
      } finally {
        batch.dispose();
      }
      progress?.({ status: 'verifying' });
    }

    const release = await writer.acquire(signal);
    try {
      const { directory, key, releases } = plan;
      const selected = {
        catalog: plan.disk,
        plugins: releases.map(({ id, version }) => ({ id, version })),
      };
      // A first command can bind a disk during the download. Re-read only under the writer.
      const binding = await sharedDisk();
      if (binding) {
        const { project, selection } = binding;
        if (engine.projectFiles) await recoverWorkspacePublication(root + '/projects/' + project);
        const installation = await open(selection, signal, 'bound');
        const additions = validateExtension(binding, plan);
        if (additions.length) {
          progress?.({ status: 'preparing' });
          await extend(project, installation, selected, additions, signal);
        }
        await bindings.select(selected, signal);
        // A disk extension invalidates both workers. Warm the tool the user just
        // added before rebuilding the previously installed ones.
        scheduleSnapshot([...additions, ...binding.applied.plugins]);
        return installation.key;
      }
      const current = await readInstallation(directory, key, signal);
      signal.throwIfAborted();
      if (current.status === 'ready') {
        await verified(
          directory,
          { key, objects, releases, systemImage: current.path, systemDigest: current.sha256 },
          signal,
        );
      } else {
        if (installed.status === 'ready') throw new RuntimePluginError('not-ready');
        await prepareImage(plan, objects, signal, progress);
      }
      await bindings.select(selected, signal);
      if (selected.plugins.length > 1) scheduleSnapshot(selected.plugins);
      return key;
    } finally {
      release();
    }
  }

  async function open(
    selection: RuntimeSelection,
    signal: AbortSignal,
    usage: ImageUse = 'unbound',
  ) {
    const { plan, objects, installed, missingBytes, builtIn } = await inspect(
      selection,
      signal,
      usage,
    );
    // Never generate a new ext4 image underneath an already-bound project.
    let current = installed;
    if (builtIn && usage === 'unbound') {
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
    if (active.plugins.length <= previous.length || !includesAll(active.plugins, previous))
      return previous;
    const plan = await resolve(active, signal);
    if (!compatibleDisk(selection.catalog, plan)) return previous;
    const additions = pendingTools(applied, plan);
    // An older project remains usable if a cached archive was evicted. Only an explicit
    // plugin install may go online. Native verifies the exact handles again before use.
    for (const item of additions) {
      for (const asset of item.packages) {
        if (!(await downloads.inspect(asset, signal))) return previous;
      }
    }
    if (!additions.length) return previous;
    await extend(project, installation, active, additions, signal);
    return active.plugins;
  }

  async function extend(
    project: string,
    installation: Installation,
    active: RuntimeSelection,
    additions: Installation['releases'],
    signal: AbortSignal,
  ) {
    const base = installation.releases[0]!;
    // Only the native installer may mount verified archives. Never put a different
    // ext4 system under a live project, or replay a user command to apply an upgrade.
    const result = await executeProject(
      engine,
      root,
      { ...installation, releases: [base, ...additions] },
      { kind: 'extend', project },
      signal,
    );
    if (result.exitCode !== 0) throw new RuntimePluginError('probe');
    await bindings.recordTools(project, active, signal);
  }

  return {
    busy: () => pending.size > 0,
    selected(signal: AbortSignal) {
      return run(signal, async (linked) => {
        const active = await bindings.current();
        const disk = await sharedDisk();
        // The tool receipt can survive an interruption just before active.json is replaced.
        const result =
          disk && !includesAll(active.plugins, disk.applied.plugins) ? disk.applied : active;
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
      connection?: WorkspaceConnection,
    ) {
      return run(signal, async (linked) => {
        const parsed = ProjectJob.safeParse(input);
        if (!parsed.success || (!folderId && (!engine.sharedLinux || folderId !== null)))
          throw new RuntimePluginError('invalid');
        const job = parsed.data;
        if (connection && (!engine.connections || job.kind !== 'run'))
          throw new RuntimePluginError('unavailable');
        foreground(job.kind === 'install' ? job.manager : undefined);
        const release = await writer.acquire(linked);
        try {
          const binding = await bindings.resolve(folderId, engine.sharedLinux === true);
          const { project, selection, pinned } = binding;
          if (engine.projectFiles) await recoverWorkspacePublication(root + '/projects/' + project);
          const installation = await open(selection, linked, pinned ? 'execute' : 'unbound');
          const tools = pinned
            ? await projectTools(project, selection, installation, linked)
            : installation.releases;
          if (
            job.kind === 'install' &&
            !tools.some((item) => item.id === (job.manager === 'npm' ? 'node' : 'python'))
          )
            throw new RuntimePluginError('missing');
          const folderKey = folderId && engine.projectFiles ? sha256HexOfText(folderId) : undefined;
          // A real node_modules wins at mount time. A private prefix would be invisible
          // to imports and the shortcut has no authority to write into the linked folder.
          if (
            job.kind === 'install' &&
            job.manager === 'npm' &&
            folderId &&
            folderKey &&
            (await fileLibraryService.hasWorkspaceEntry(folderId, 'node_modules', linked))
          )
            throw new RuntimePluginError('project-dependencies');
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
          const result =
            job.kind === 'run' &&
            engine.sharedLinux &&
            (folderId || (engine.projectFiles && attachments.length))
              ? await runMountedProject({
                  engine,
                  installation,
                  root,
                  project,
                  folderId,
                  folderKey,
                  attachments,
                  tools: tools.map(({ id }) => id),
                  job,
                  connection,
                  signal: linked,
                })
              : await executeProject(engine, root, installation, operation, linked, connection);
          if (result.exitCode === 0 && engine.needsSnapshot) scheduleSnapshot();
          return result;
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
        const { plan, image, installed, missingBytes, builtIn, additions } = await inspect(
          selection,
          linked,
          'plugins',
        );
        return {
          key: image.key,
          ...(additions.length ? { pendingTools: additions.map((item) => item.id) } : {}),
          releases: plan.releases.map(({ id, version }) => ({ id, version })),
          status: builtIn
            ? ('ready' as const)
            : (missingBytes || additions.length) && installed.status === 'ready'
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
      foreground();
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
      foreground();
      await downloads.dispose();
      await Promise.allSettled([...pending]);
      engine.releaseWorkspace?.();
    },
  };
}
