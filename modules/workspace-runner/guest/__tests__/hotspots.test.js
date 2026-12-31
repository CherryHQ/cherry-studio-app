import { kernelSha256 } from '../../../../scripts/runtimePlugins/inputs.json';
import { trackHotspots } from '../hotspots.js';

// Independent fixture for the pinned wasm32 kw_cpu and a single two-way block set.
const emit = 11170144n;
const block = (2449040 + 2 * 56) / 4;
const state = block + 12;
const code = 12 * 1024 * 1024;
const threshold = 11067092 / 4;
const compiled = 0xc0000001;

function fixture() {
  const words = new Uint32Array(new ArrayBuffer(code + 4096));
  words[threshold - 1] = 1;
  words[threshold] = 131072;
  words[block] = 0x8000; // blockSet(0x8000) == 1
  words[block + 4] = code;
  words[block + 9] = 2 << 16;
  words[code / 4] = 0xd503201f;
  words[code / 4 + 1] = 0xd65f03c0;
  const stats = { enabled: true, compiled: 0 };
  const compile = jest.fn(() => {
    stats.compiled++;
    return 2;
  });
  const kernel = { jit: { stats, compile }, memory: words, cpus: 1, memory64: false };
  const run = (ptr = emit) => kernel.jit.compile(ptr, 100, 7, 1);
  return { kernel, words, compile, run };
}

function learn() {
  const { kernel, run, words } = fixture();
  const snapshot = trackHotspots(kernel, kernelSha256);
  expect(snapshot()).toBeUndefined();
  run();
  words[state] = compiled;
  const hints = snapshot();
  expect(hints).toMatch(/^\d+$/);
  expect(snapshot()).toBeUndefined();
  return hints;
}

test('only a matching live block counts down earlier, once, in either way of a fresh CPU', () => {
  const hints = learn();
  const { kernel, words, run, compile } = fixture();
  words[state] = 131072;
  words.copyWithin(block + 14, block, block + 14);
  words[block + 4] += 32; // Same address but a different program in the first way.
  const expected = words.slice();
  expected[state + 14] = 16384;
  trackHotspots(kernel, kernelSha256, hints + ',' + hints);
  expect(run()).toBe(2);
  expect(compile).toHaveBeenCalledWith(emit, 100, 7, 1);
  expect(Buffer.from(words.buffer).equals(Buffer.from(expected.buffer))).toBe(true);
  words[state + 14] = 131072;
  run();
  expect(words[state + 14]).toBe(131072);
  expect(kernel.jit.compile).toBe(compile);
});

test('a changed instruction, an invalidated block and a disabled or compiled slot cannot be promoted', () => {
  const hints = learn();
  const { kernel, words, run } = fixture();
  trackHotspots(kernel, kernelSha256, hints);
  const probe = (value) => {
    words[state] = value;
    for (let i = 0; i < 16; i++) run();
    expect(words[state]).toBe(value);
  };
  words[code / 4 + 1]++;
  probe(131072);
  words[code / 4 + 1]--;
  words[block + 8] = 0xffffffff;
  probe(131072);
  words[block + 8] = 0;
  probe(0);
  probe(compiled);
  probe(1024);
});

test('unknown kernel, multiple CPUs, disabled JIT or unexpected compile buffer stay untouched', () => {
  const hints = learn();
  const { kernel, words, run, compile } = fixture();
  expect(trackHotspots(kernel, 'different', hints)).toBeUndefined();
  expect(trackHotspots({ ...kernel, cpus: 2 }, kernelSha256, hints)).toBeUndefined();
  kernel.jit.stats.enabled = false;
  expect(trackHotspots(kernel, kernelSha256, hints)).toBeUndefined();
  expect(kernel.jit.compile).toBe(compile);
  kernel.jit.stats.enabled = true;
  words[state] = 131072;
  const save = trackHotspots(kernel, kernelSha256, hints);
  run(emit + 4n);
  run();
  expect(words[state]).toBe(131072);
  expect(save()).toBeUndefined();
  expect(kernel.jit.compile).toBe(compile);
});

test('bad profiles cannot change compiler failure handling or introduce cold region members', () => {
  const { kernel, run, words, compile } = fixture();
  words[state] = 131072;
  const snapshot = trackHotspots(kernel, kernelSha256, learn() + ',bad');
  compile.mockReturnValueOnce(-1);
  expect(run()).toBe(-1);
  expect(run()).toBe(2);
  expect(words[state]).toBe(131072);
  words[state] = compiled + 0x10000;
  expect(snapshot()).toBeUndefined();
});
