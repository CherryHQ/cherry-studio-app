import { restoreWorkspace, saveWorkspace } from '../snapshot.js';

function fixture() {
  const terminal = { id: 'session', pid: 22 };
  const disk = { snapshotState: () => ({ gen: 8 }) };
  const saved = { memory: new Uint8Array(65536), freeBytes: 32768, ttys: [terminal] };
  const sdk = {
    encodeSnapshot: jest.fn(() => new Uint8Array(100)),
    decodeSnapshot: jest.fn(() => saved),
  };
  const vm = {
    snapshot: jest.fn(async ({ commit, hold }) => {
      await commit(saved);
      expect(hold()).toBe('continue');
    }),
  };
  const machine = {
    vm,
    disk,
    baseline: 'clean',
    lifecycle: {},
    installers: new Map([['npm', { state: terminal }]]),
    store: { finish: () => 70 },
  };
  const cache = { key: 'project', save: jest.fn(() => true), load: jest.fn(() => true) };
  const options = {
    cache,
    project: { length: 70 },
    signal: new AbortController().signal,
    memory: { availableMiB: 400 },
  };
  return { machine, options, cache, disk, sdk };
}

test.each([
  { key: 'other' },
  { gen: 9 },
  { length: 69 },
  { memory: 1024 * 1024 * 512 },
  { bytes: 215 * 1024 * 1024 },
])('rejects stale or excessive cache metadata before allocating or loading %o', async (change) => {
  const { machine, options, cache, disk, sdk } = fixture();
  await saveWorkspace(sdk, machine, options);
  const meta = JSON.parse(cache.save.mock.calls[0][0]);
  expect(meta).toMatchObject({ key: 'project', gen: 8, length: 70, bytes: 100 });
  cache.info = () => JSON.stringify({ ...meta, ...change });
  await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 256 })).resolves.toBeUndefined();
  expect(cache.load).not.toHaveBeenCalled();
});

test('a failed save never stops the resident kernel or marks a checkpoint saved', async () => {
  const { machine, options, cache, sdk } = fixture();
  cache.save.mockReturnValue(false);
  await saveWorkspace(sdk, machine, options);
  expect(machine.savedLength).toBeUndefined();
  expect(machine.lifecycle.saveFailed).toBe(true);
});

test('corrupt bytes abort restore before creating a guest or dispatching any work', async () => {
  const { machine, options, cache, disk, sdk } = fixture();
  await saveWorkspace(sdk, machine, options);
  cache.info = () => cache.save.mock.calls[0][0];
  cache.load.mockReturnValue(false);
  const create = jest.fn();
  await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 256 }, create)).rejects.toThrow(
    'Incomplete workspace snapshot',
  );
  expect(create).not.toHaveBeenCalled();
});

test('a native memory stream fits the used pages even after a cold tier change', async () => {
  const { machine, options, cache, disk, sdk } = fixture();
  cache.direct = true;
  await saveWorkspace(sdk, machine, options);
  const [meta, memory] = cache.save.mock.calls[0];
  expect(memory.byteLength).toBe(65536);
  expect(sdk.encodeSnapshot.mock.calls[0][0].memory.byteLength).toBe(0);
  cache.info = () => meta;
  const create = jest.fn(async (restore) => {
    expect(restore.memory.buffer).toBe(cache.load.mock.calls[0][0]);
    throw new Error('test reached attach');
  });
  await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 0 }, create)).rejects.toThrow(
    'test reached attach',
  );
  expect(create).toHaveBeenCalledTimes(1);
});
