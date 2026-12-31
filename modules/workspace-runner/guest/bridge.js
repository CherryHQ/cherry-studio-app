import { installTools, withWorkspace } from './index.js';
import { preloadInstaller } from './installer.js';
import { executeProject } from './project.js';

// The kernel keeps these callbacks until shutdown. Never capture a command's mount or signal.
function diskAccess(session) {
  function active() {
    if (!session.active) throw new Error('Workspace disk is idle');
    session.active.signal.throwIfAborted();
    return session.active.handles;
  }
  const reader =
    (name) =>
    (offset = 0, length = 0) => {
      const raw = active().read(name, offset, length);
      if (!raw) throw new Error('Unavailable workspace object');
      return new Uint8Array(raw);
    };
  function write(offset, bytes) {
    if (!active().write(offset, bytes.buffer)) throw new Error('Workspace image write failed');
  }
  // A guest can page in code in the microtasks between a checkpoint and
  // the next call. Wait for new verified handles, never retain the old ones.
  function whenActive() {
    if (session.active) return;
    return (session.waiting ??= new Promise((resolve) => {
      session.wake = resolve;
    }));
  }
  return { reader, write, whenActive };
}

/**
 * Entry point of the separately built Linux plugin. The channel supplies the unkernel SDK,
 * its matching sparse seed and a network adapter. Setup and probes are offline.
 */
export async function runGuest(sdk, seed, network, handles, request, signal, session, report) {
  const { mode, installation, operation, systemLength, projectLength } = request;
  const { key, rootfs, packages, checks } = installation;
  const installing = mode === 'prepare';
  const extending = mode === 'execute' && operation.kind === 'extend';
  const saving = mode === 'execute' && operation.kind === 'snapshot';
  const online =
    mode === 'execute' && (operation.kind === 'run' || operation.kind === 'install' || saving);
  if (!installing && !systemLength) throw new Error('Missing installed image');
  if (online && !network) throw new Error('Unavailable package transport');
  const binding = session ?? {};
  const { reader, write, whenActive } = diskAccess(binding);
  const readRoot = reader('root');
  if (saving && !operation.manager && !session?.current) {
    return {
      length: projectLength,
      environmentVersion: 1,
      result: { stdout: '', stderr: '', exitCode: null },
    };
  }
  const options = {
    saving,
    cache: session?.key && handles.snapshot ? { ...handles.snapshot, key: session.key } : undefined,
    identity: key,
    report,
    systemDigest: installation.systemDigest,
    signal,
    kernel: reader('kernel'),
    kernelDigest: mode === 'execute' ? installation.kernel.sha256 : undefined,
    hotspots: installation.hotspots,
    seed,
    rootfs: {
      identity: rootfs.sha256,
      size: rootfs.bytes,
      read(offset, length) {
        const pending = whenActive();
        return pending ? pending.then(() => readRoot(offset, length)) : readRoot(offset, length);
      },
    },
    memory: installation.memory,
    offlineMemoryMiB: installing || extending ? 128 : 80,
    // Commands and installs share one kernel. Compress cold pages during npm/pip bursts
    // inside its memory budget, without creating a swap file in the persistent journal.
    zram: online,
    net: online ? network : undefined,
    system: installing ? null : { length: systemLength, read: reader('system') },
    project: { length: projectLength, read: reader('project'), write, whenActive },
  };
  if (mode === 'execute' && (operation.compact || operation.mount?.deferCommit)) {
    options.compact = (store, result) => {
      // Source and staged handles are separate. Reuse a staging slot not published by the command.
      const slot = (result.changes ?? []).reduce(
        (next, change) => Math.max(next, (change.slot ?? -1) + 1),
        0,
      );
      try {
        const length = store.compact((offset, bytes) => {
          signal.throwIfAborted();
          if (
            (offset === 0 && !handles.resize(slot, 0)) ||
            !handles.stage(slot, offset, bytes.buffer)
          )
            throw new Error('Cannot write compacted journal');
        });
        if (length) result.compaction = { slot, length };
      } catch {
        // Space for a second copy is optional. The original checkpoint is still valid.
        signal.throwIfAborted();
      }
    };
  }
  binding.active = { handles, signal };
  binding.wake?.();
  binding.waiting = binding.wake = undefined;
  const response = await withWorkspace(
    sdk,
    options,
    async (vm, machine) => {
      signal.throwIfAborted();
      if (installing || extending) {
        await installTools(
          vm,
          packages.map((asset) => ({ ...asset, read: reader(asset.sha256) })),
          signal,
          extending,
        );
        if (installing) return null;
      }
      if (mode === 'probe' || extending) {
        const statuses = [];
        for (const [program, ...args] of checks) {
          const result = await vm.exec(program, args, { user: 'user', signal, maxBuffer: 131072 });
          statuses.push(result.exitCode ?? -1);
        }
        if (!extending) return statuses;
        // Native advances the existing project cursor only for a verified, synced extension.
        return { stdout: '', stderr: '', exitCode: statuses.every((code) => code === 0) ? 0 : 1 };
      }
      if (mode !== 'execute') throw new Error('Unknown operation');
      if (saving) {
        if (operation.manager) await preloadInstaller(vm, machine, operation.manager, signal);
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      const { stdout, stderr, exitCode, changes } = await executeProject(
        vm,
        operation,
        signal,
        handles,
        report,
        machine,
      );
      return { stdout, stderr, exitCode, ...(changes ? { changes } : {}) };
    },
    session,
  ).finally(() => {
    binding.active = undefined;
  });
  signal.throwIfAborted();
  return online ? { ...response, environmentVersion: 1 } : response;
}
