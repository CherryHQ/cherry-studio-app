import { reconnectInstallers } from './installer.js';

const MiB = 1024 * 1024;
const chunkSize = 65536;

// Use the SDK's worker transfer map. Reading every byte to find zeroes would
// fault the free pages into physical memory on iOS. Java ByteBuffer cannot
// address a whole 2 GiB guest, so keep the SDK codec for large/shared buffers.
function snapshotImage(sdk, snapshot) {
  const { memory, input, usedChunks, ...state } = sdk.sentSnapshot?.(snapshot) ?? snapshot;
  if (
    usedChunks &&
    memory.buffer instanceof ArrayBuffer &&
    memory.byteLength === memory.buffer.byteLength &&
    memory.byteLength < 2 ** 31 &&
    usedChunks.length * chunkSize === memory.byteLength
  ) {
    const pages = usedChunks.join('');
    const bytes = pages.replaceAll('0', '').length * chunkSize;
    return { buffer: memory.buffer, bytes, pages, state: { ...state, input: [...input] } };
  }
  const data = sdk.encodeSnapshot(snapshot);
  return { buffer: data.buffer, bytes: data.byteLength, pages: '' };
}

function loadImage(sdk, cache, saved) {
  const { pages, state, bytes, memory } = saved;
  if (!pages) {
    const encoded = new Uint8Array(bytes);
    if (!cache.load(encoded.buffer, '')) throw new Error('Incomplete workspace snapshot');
    return sdk.decodeSnapshot(encoded);
  }
  if (
    typeof pages !== 'string' ||
    pages.length * chunkSize !== memory ||
    !/^[01]+$/.test(pages) ||
    pages.replaceAll('0', '').length * chunkSize !== bytes ||
    state.version !== 1
  )
    throw new Error('Invalid snapshot page map');
  const data = new Uint8Array(memory);
  if (!cache.load(data.buffer, pages)) throw new Error('Incomplete workspace snapshot');
  return sdk.receivedSnapshot({
    ...state,
    input: Uint8Array.from(state.input),
    memory: data,
    usedChunks: Uint8Array.from(pages, Number),
  });
}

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
    // On iOS a pressure warning may change the next cold-boot tier. Check
    // current capacity and the encoded live pages before allocating instead.
    const available = cache.headroom?.() ?? options.memory.availableMiB * MiB;
    if (
      saved.key !== cache.key ||
      saved.length !== options.project.length ||
      saved.gen !== disk.snapshotState().gen ||
      !Number.isSafeInteger(saved.bytes) ||
      saved.bytes <= 0 ||
      !Number.isSafeInteger(saved.memory) ||
      saved.memory <= 0 ||
      saved.memory > (cache.headroom ? available : settings.memoryMiB * MiB) ||
      saved.bytes * 3 > available
    )
      return;
    const restore = loadImage(sdk, cache, saved);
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
    // The prewarm may have used most of the headroom sampled at dispatch.
    // Reserve space for the SDK copy, sparse encoding and native compression.
    const headroom = options.cache.headroom;
    if (headroom && headroom() < 256 * MiB) throw new Error('Low memory');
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
        if (headroom ? headroom() < used + 128 * MiB : used * 2 > options.memory.availableMiB * MiB)
          throw new Error('Low memory');
        const { buffer, bytes, pages, state } = snapshotImage(sdk, snapshot);
        const length = store.finish();
        const meta = JSON.stringify({
          key: options.cache.key,
          length,
          gen: machine.disk.snapshotState().gen,
          memory: snapshot.memory.byteLength,
          bytes,
          pages,
          state,
          workers,
          baseline: machine.baseline,
        });
        if (!options.cache.save(meta, buffer, pages))
          throw new Error('Snapshot storage unavailable');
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
