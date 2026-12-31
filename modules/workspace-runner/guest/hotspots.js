// Only the native-verified 8c60aa6 wasm32 kernel has this layout. See src/emu/kwemu.zig
// (Cpu, Priv, Block, blockSet) and jitcore.zig (State.buf, BlockState.st). A new kernel
// must use ordinary JIT until these offsets have been checked against its build.
const kernelDigest = '462be42ae29e3b0797dbb49fd55bf1a092d8b7f31c4dcd781c42038edd52d61b';
const cpu = 1774976;
const emitBuffer = cpu + 9395168;
const caps = (cpu + 9292112) / 4;
const table = (cpu + 674064) / 4;
const blockWords = 56 / 4;
const stateWord = 48 / 4; // Block.jx.st
const sets = 16384;
const compiled = 0x80000000;
const maxHints = 1024; // One leader per slot in the kernel's compiled region pool.

// Match both the program counter and current ARM64 instructions. The low 14 bits
// select a two-way set, never an address supplied by the cache.
function fingerprint(words, block, set) {
  const pc = words[block];
  const host = words[block + 4];
  const count = words[block + 9] >>> 16;
  if (
    (((pc >>> 1) ^ (pc >>> 15)) & (sets - 1)) !== set ||
    words[block + 8] === 0xffffffff || // op_gone
    words[block + 5] ||
    !host ||
    host & 3 ||
    !count ||
    count > 64 ||
    host + count * 4 > words.byteLength
  )
    return;
  let hash = pc ^ words[block + 1];
  for (let i = 0; i < count; i++) hash = Math.imul(hash ^ words[(host >>> 2) + i], 16777619);
  return (hash >>> 0) * sets + set;
}

function pendingHints(value) {
  if (typeof value !== 'string' || value.length > 16 * 1024 || !/^\d+(,\d+)*$/.test(value))
    return [];
  const keys = value.split(',').map(Number);
  if (
    keys.length > maxHints ||
    keys.some((key) => !Number.isSafeInteger(key) || key < 0 || key >= 2 ** 46)
  )
    return [];
  return [...new Set(keys)];
}

function promote(words, threshold, pending) {
  for (let i = pending.length - 1; i >= 0; i--) {
    const key = pending[i];
    const set = key & (sets - 1);
    for (let way = 0; way < 2; way++) {
      const block = table + (2 * set + way) * blockWords;
      const remaining = words[block + stateWord];
      if (!remaining || remaining > threshold || fingerprint(words, block, set) !== key) continue;
      // Only shorten a live interpreter countdown, once per boot. The kernel
      // still validates, compiles, invalidates and evicts its own code.
      if (remaining > threshold / 8) words[block + stateWord] = threshold / 8;
      pending[i] = pending[pending.length - 1];
      pending.pop();
      break;
    }
  }
}

export function trackHotspots(kernel, digest, previous) {
  if (
    digest !== kernelDigest ||
    kernel?.cpus !== 1 ||
    kernel.memory64 !== false ||
    !(kernel.memory?.buffer instanceof ArrayBuffer) ||
    !kernel.jit?.stats?.enabled ||
    typeof kernel.jit.compile !== 'function'
  )
    return;
  const { jit } = kernel;
  const compile = jit.compile;
  const pending = pendingHints(previous);
  let active = false;
  let sampled = jit.stats.compiled;
  let calls = 0;
  // Single-threaded kw_host_jit_compile receives this CPU's own State.buf.
  // Observe only successful compiles. Keep the compiler's failure/cost feedback intact.
  jit.compile = function (ptr, length, slot, flags) {
    const status = compile.call(this, ptr, length, slot, flags);
    if (status < 0) return status;
    if (Number(ptr) !== emitBuffer) active = false;
    // Probe in batches during the first pool's worth of compiles. Do no work
    // in the interpreter loop or on a warm command that compiles nothing.
    else if (calls % 16 === 0) {
      const words = new Uint32Array(kernel.memory.buffer);
      const threshold = words[caps + 1];
      active = (words[caps] & 1) !== 0 && (threshold === 131072 || threshold === 262144);
      if (active) promote(words, threshold, pending);
    }
    calls++;
    if (!active || !pending.length || calls >= maxHints) jit.compile = compile;
    return status;
  };

  return () => {
    if (!active || sampled === jit.stats.compiled) return;
    sampled = jit.stats.compiled;
    const words = new Uint32Array(kernel.memory.buffer);
    const keys = new Set();
    for (let i = 0; i < 2 * sets && keys.size < maxHints; i++) {
      const block = table + i * blockWords;
      const state = words[block + stateWord];
      // A region can also contain cold neighbors. Learn only its leader.
      if (state < compiled || state & 0xff0000) continue;
      const key = fingerprint(words, block, i >>> 1);
      if (key !== undefined) keys.add(key);
    }
    if (!keys.size) return;
    for (const key of pending) {
      if (keys.size === maxHints) break;
      keys.add(key);
    }
    return [...keys].join(',');
  };
}
