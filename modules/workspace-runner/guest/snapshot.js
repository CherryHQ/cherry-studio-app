import { reconnectInstallers } from './installer.js';

const MiB = 1024 * 1024;

// The committed disk and the profile own the environment. A snapshot is only
// an acceleration of that exact state. Check the small header before allocating.
export async function restoreWorkspace(sdk, options, disk, settings, create, probe) {
  const { cache } = options;
  if (!cache?.info || !options.project.length) return;
  let vm;
  const started = Date.now();
  try {
    const raw = cache.info();
    if (!raw) return;
    const saved = JSON.parse(raw);
    const available = options.memory.availableMiB * MiB;
    // A warning can move an iPhone down one cold-boot tier even after the
    // resident kernel is gone. Budget the nonzero pages and the restored VM.
    const direct = cache.direct === true;
    if (
      saved.key !== cache.key ||
      saved.length !== options.project.length ||
      saved.gen !== disk.snapshotState().gen ||
      !Number.isSafeInteger(saved.bytes) ||
      saved.bytes <= 0 ||
      !Number.isSafeInteger(saved.memory) ||
      saved.memory <= 0 ||
      saved.memory > (direct ? available : settings.memoryMiB * MiB) ||
      saved.bytes * 3 > available ||
      (direct && (!Array.isArray(saved.header) || saved.bytes > saved.memory))
    )
      return;
    const data = new Uint8Array(direct ? saved.memory : saved.bytes);
    if (!cache.load(data.buffer)) throw new Error('Incomplete workspace snapshot');
    const restore = sdk.decodeSnapshot(direct ? Uint8Array.from(saved.header) : data);
    if (direct) restore.memory = data;
    if (restore.memory.byteLength !== saved.memory) throw new Error('Different guest memory');
    vm = await create(restore);
    // This SDK copies memory into Wasm but keeps its restore options for the VM lifetime.
    restore.memory = new Uint8Array();
    const installers = await reconnectInstallers(vm, saved.workers, restore.ttys);
    const baseline = await probe(vm, options.signal, installers);
    if (baseline === null || baseline !== saved.baseline)
      throw new Error('Unexpected guest processes');
    return { vm, installers, baseline, restoreMs: Date.now() - started, savedLength: saved.length };
  } catch (error) {
    if (vm) {
      await vm.stop();
      await vm.exited;
    }
    options.signal.throwIfAborted();
    // No job has started. Reopen the original disk, never the failed VM's caches.
    throw error;
  }
}

// Only idle maintenance can save. The native owner publishes its private file
// after the journal cursor has been synced. A cache failure never aborts a job.
export async function saveWorkspace(sdk, machine, options) {
  const { vm, store, lifecycle, installers } = machine;
  if (!installers?.size || !options.cache?.save) return;
  const started = Date.now();
  try {
    await vm.snapshot({
      commit(snapshot) {
        const workers = [...installers.values()].map((worker) => worker.state);
        if (
          workers.some(
            (worker) => !snapshot.ttys?.some((t) => t.id === worker.id && t.pid === worker.pid),
          )
        )
          throw new Error('Missing detachable session');
        const used = snapshot.memory.byteLength - snapshot.freeBytes;
        if (used * 2 > options.memory.availableMiB * MiB) throw new Error('Low memory');
        // iOS can compress directly from the SDK's sparse copy. Encode only
        // the machine state there, avoiding another full set of used pages.
        const direct = options.cache.direct;
        const data = direct ? snapshot.memory : sdk.encodeSnapshot(snapshot);
        const header = direct
          ? Array.from(sdk.encodeSnapshot({ ...snapshot, memory: new Uint8Array() }))
          : undefined;
        const bytes = direct ? used : data.byteLength;
        const length = store.finish();
        const meta = JSON.stringify({
          key: options.cache.key,
          length,
          gen: machine.disk.snapshotState().gen,
          memory: snapshot.memory.byteLength,
          bytes,
          header,
          workers,
          baseline: machine.baseline,
        });
        if (!options.cache.save(meta, data.buffer)) throw new Error('Snapshot storage unavailable');
        machine.savedLength = length;
        lifecycle.snapshotBytes = bytes;
      },
      hold: () => 'continue',
    });
    lifecycle.saveMs = Date.now() - started;
  } catch {
    lifecycle.saveFailed = true;
  }
}
