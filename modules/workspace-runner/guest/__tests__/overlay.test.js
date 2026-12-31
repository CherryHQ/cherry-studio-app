import assert from 'node:assert/strict';

import { createOverlay } from '../overlay.js';

function image(mib = 1) {
  const storage = new Uint8Array(mib * 1024 * 1024);
  return {
    length: 0,
    read: (offset, n) => storage.subarray(offset, offset + n),
    write: (offset, b) => storage.set(b, offset),
  };
}

const block = (value) => new Uint8Array(4096).fill(value);
test('project changes, trimmed blocks and zeroes survive reopening without mutating the system', async () => {
  const system = image();
  const install = createOverlay(null, system);
  await install.open('linux');
  await install.save(
    [
      [0, block(1)],
      [1, block(2)],
      [2, block(3)],
    ],
    [],
  );
  system.length = install.finish();
  const original = system.read(0, system.length).slice();
  const project = image();
  const live = createOverlay(system, project);
  await live.open('linux');
  await live.save(
    [
      [1, block(7)],
      [3, new Uint8Array()],
      [4, block(9)],
    ],
    [2],
    { gen: 7 },
  );
  project.length = live.finish();
  const next = createOverlay(system, project);
  const index = await next.open('linux');
  assert.deepEqual(index.keys, new Set([0, 1, 3, 4]));
  assert.equal(index.gen, 7);
  const records = await next.getBlocks([0, 1, 2, 3, 4]);
  assert.deepEqual(
    [...records].map(([i, b]) => [i, b[0]]),
    [
      [0, 1],
      [1, 7],
      [3, undefined],
      [4, 9],
    ],
  );
  assert.deepEqual(system.read(0, system.length), original);
  await assert.rejects(createOverlay(system, project).open('other'));
});
test('unpublished writes and a failed sync do not advance a committed cursor', async () => {
  const project = image();
  const vm = createOverlay(null, project);
  await vm.open('x');
  await vm.save([[0, block(1)]], []);
  project.length = vm.finish();
  const next = createOverlay(null, project);
  await next.open('x');
  await next.save([[0, block(2)]], []);
  next.finish();
  const recovered = createOverlay(null, project);
  await recovered.open('x');
  assert.deepEqual((await recovered.getBlocks([0])).get(0), block(1));
  project.length--;
  await assert.rejects(createOverlay(null, project).open('x'));
});
test('a second failed range does not expose a partially updated block map', async () => {
  const project = image();
  const store = createOverlay(null, project);
  await store.open('x');
  await store.save([[0, block(9)]], []);
  const write = project.write;
  project.write = (offset, data) => {
    if (offset > 4096) throw new Error('disk full');
    write(offset, data);
  };
  await assert.rejects(
    store.save(
      Array.from({ length: 129 }, (_, i) => [i, block(7)]),
      [],
    ),
    /disk full/,
  );
  const records = await store.getBlocks([0, 128]);
  assert.deepEqual(records, new Map([[0, block(9)]]));
});

test('a rebuilt filesystem cannot silently reinterpret a previous project block map', async () => {
  const project = image();
  const first = createOverlay(null, project, 'original');
  await first.open('linux');
  await first.save([[1, block(5)]], []);
  project.length = first.finish();
  await assert.rejects(
    createOverlay(null, project, 'replacement').open('linux'),
    /original system/,
  );
  const recovered = createOverlay(null, project, 'original');
  await recovered.open('linux');
  assert.equal((await recovered.getBlocks([1])).get(1)[0], 5);
});

test('an idle sync writes nothing and a failed compaction never damages the old journal', async () => {
  const original = image(18);
  const packed = image();
  const live = createOverlay(null, original, 'base');
  await live.open('linux');
  for (let i = 0; i < 32; i++) {
    await live.save(
      Array.from({ length: 128 }, (_, key) => [key, block(i)]),
      [],
      { gen: i },
    );
    original.length = live.finish();
  }
  await live.save([[145, new Uint8Array()]], [4]);
  original.length = live.finish();
  expect(live.finish()).toBe(original.length);
  expect(() =>
    live.compact(() => {
      throw new Error('disk full');
    }),
  ).toThrow('disk full');
  expect(live.finish()).toBe(original.length);
  packed.length = live.compact(packed.write);
  expect(packed.length).toBeLessThan(1024 * 1024);
  expect(live.finish()).toBe(packed.length);
  for (const journal of [original, packed]) {
    const reopened = createOverlay(null, journal, 'base');
    const { gen } = await reopened.open('linux');
    expect(gen).toBe(31);
    const data = await reopened.getBlocks([3, 4, 145]);
    assert.deepEqual(data.get(3), block(31));
    assert(!data.has(4));
    assert.deepEqual(data.get(145), new Uint8Array());
  }
});
