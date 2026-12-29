import { installTools, withWorkspace } from './index.js';
import { executeProject } from './project.js';

/**
 * Entry point of the separately built Linux plugin. The channel supplies the unkernel SDK,
 * its matching sparse seed and a network adapter. Setup and probes are offline.
 */
export async function runGuest(sdk, seed, network, handles, request, signal, session, report) {
  const { mode, installation, operation, systemLength, projectLength } = request;
  const { key, rootfs, packages, checks } = installation;
  function read(name, offset = 0, length = 0) {
    signal.throwIfAborted();
    const raw = handles.read(name, offset, length);
    if (!raw) throw new Error('Unavailable workspace object');
    return new Uint8Array(raw);
  }
  const installing = mode === 'prepare';
  const extending = mode === 'execute' && operation.kind === 'extend';
  const online = mode === 'execute' && (operation.kind === 'run' || operation.kind === 'install');
  if (!installing && !systemLength) throw new Error('Missing installed image');
  if (online && !network) throw new Error('Unavailable package transport');
  const options = {
    identity: key,
    report,
    systemDigest: installation.systemDigest,
    signal,
    kernel: () => read('kernel'),
    seed,
    rootfs: { identity: rootfs.sha256, size: rootfs.bytes, read: (o, n) => read('root', o, n) },
    memoryMiB: installing || extending ? 128 : online ? 112 : 80,
    net: online ? network : undefined,
    system: installing ? null : { length: systemLength, read: (o, n) => read('system', o, n) },
    project: {
      length: projectLength,
      read: (o, n) => read('project', o, n),
      write(offset, bytes) {
        signal.throwIfAborted();
        if (!handles.write(offset, bytes.buffer)) throw new Error('Workspace image write failed');
      },
    },
  };
  if (online && operation.mount?.deferCommit) {
    options.compact = (store, result) => {
      // Source and staged handles are separate. Reuse a staging slot not published by the command.
      const slot = result.changes.reduce(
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
  const response = await withWorkspace(
    sdk,
    options,
    async (vm) => {
      signal.throwIfAborted();
      if (installing || extending) {
        await installTools(
          vm,
          packages.map((asset) => ({ ...asset, read: (o, n) => read(asset.sha256, o, n) })),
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
      const { stdout, stderr, exitCode, changes } = await executeProject(
        vm,
        operation,
        signal,
        handles,
        report,
      );
      return { stdout, stderr, exitCode, ...(changes ? { changes } : {}) };
    },
    session,
  );
  signal.throwIfAborted();
  return online ? { ...response, environmentVersion: 1 } : response;
}
