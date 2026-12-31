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
  return { machine, options, cache, disk, sdk, saved };
}

test('native storage uses the sparse SDK buffer directly and restores its page map', async () => {
  const { machine, options, cache, disk, sdk, saved } = fixture();
  const pages = Uint8Array.of(1, 0, 1);
  const memory = new Uint8Array(3 * 65536);
  memory[0] = 42;
  memory[memory.length - 1] = 99;
  Object.assign(saved, { memory, version: 1, input: Uint8Array.of(255) });
  sdk.sentSnapshot = (state) => ({ ...state, usedChunks: pages });
  sdk.receivedSnapshot = jest.fn((state) => state);
  await saveWorkspace(sdk, machine, options);
  const [meta, buffer, map] = cache.save.mock.calls[0];
  expect(buffer).toBe(memory.buffer);
  expect(map).toBe('101');
  expect(sdk.encodeSnapshot).not.toHaveBeenCalled();
  expect(machine.lifecycle.snapshotBytes).toBe(2 * 65536);
  cache.info = () => meta;
  cache.load.mockImplementation((target, mask) => {
    expect(mask).toBe(map);
    const bytes = new Uint8Array(target);
    bytes.set(memory.subarray(0, 65536));
    bytes.set(memory.subarray(2 * 65536), 2 * 65536);
    return true;
  });
  const create = jest.fn(async () => {
    throw new Error('stop before dispatch');
  });
  await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 256 }, create)).rejects.toThrow(
    'stop before dispatch',
  );
  expect(sdk.receivedSnapshot.mock.calls[0][0].usedChunks).toEqual(pages);
  const state = create.mock.calls[0][0];
  expect(Buffer.from(state.memory).equals(Buffer.from(memory))).toBe(true);
  expect(state.input).toEqual(saved.input);
  expect(sdk.decodeSnapshot).not.toHaveBeenCalled();
});

test.each(['10', '1x1', '000'])(
  'rejects an inconsistent sparse map %s before allocation',
  async (pages) => {
    const { machine, options, cache, disk, sdk } = fixture();
    await saveWorkspace(sdk, machine, options);
    const header = JSON.parse(cache.save.mock.calls[0][0]);
    cache.info = () =>
      JSON.stringify({
        ...header,
        memory: 3 * 65536,
        bytes: 2 * 65536,
        state: { version: 1 },
        pages,
      });
    await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 256 })).rejects.toThrow(
      'Invalid snapshot page map',
    );
    expect(cache.load).not.toHaveBeenCalled();
  },
);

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

test('a prewarm that consumed the available memory never starts an expensive copy', async () => {
  const { machine, options, cache, sdk } = fixture();
  cache.headroom = () => 120 * 1024 * 1024;
  await saveWorkspace(sdk, machine, options);
  expect(machine.vm.snapshot).not.toHaveBeenCalled();
  expect(cache.save).not.toHaveBeenCalled();
  expect(machine.lifecycle.saveFailed).toBe(true);
});

test('iOS can recover live pages when its new cold boot would choose a smaller tier', async () => {
  const { machine, options, cache, disk, sdk } = fixture();
  cache.headroom = () => 660 * 1024 * 1024;
  await saveWorkspace(sdk, machine, options);
  cache.info = () =>
    JSON.stringify({ ...JSON.parse(cache.save.mock.calls[0][0]), memory: 384 * 1024 * 1024 });
  cache.load.mockReturnValue(false);
  await expect(restoreWorkspace(sdk, options, disk, { memoryMiB: 256 })).rejects.toThrow(
    'Incomplete workspace snapshot',
  );
  expect(cache.load).toHaveBeenCalledTimes(1);
});
