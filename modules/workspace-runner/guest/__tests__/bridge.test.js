import assert from 'node:assert/strict';

import { runGuest } from '../bridge.js';
import { installWorkspaceHost } from '../host.js';
import { linuxNetwork } from '../network.js';
import { createOverlay } from '../overlay.js';

function fixture(syncCode) {
  const steps = [];
  const flush = jest.fn(async () => {
    steps.push('flush');
  });
  const vm = {
    async exec(program) {
      steps.push(program);
      return { exitCode: program === 'sync' ? syncCode : 0 };
    },
    async stop() {
      steps.push('stop');
    },
    exited: Promise.resolve(),
  };
  const sdk = {
    checkSupport: async () => ({ ok: true }),
    decodeKwsparse: () => null,
    SparseBase: { fromKwsparse: () => ({ size: 4 * 1024 ** 3 }) },
    BaseDisk: jest.fn(),
    CowDisk: class {
      constructor(seed, { store }) {
        vm.seed = seed;
        this.store = store;
      }
      async open() {
        await this.store.open('linux');
        vm.store = this.store;
        vm.ahead = new Map([[42, new Uint8Array(4096)]]);
        return { persistent: true, stats: {}, ahead: vm.ahead, write() {}, flush };
      }
    },
    createKernel: async ({ net, memoryMiB, memoryFallbackMiB, zram, jit }) => {
      vm.net = net;
      vm.jit = jit;
      vm.memory = { memoryMiB, memoryFallbackMiB, zram };
      return vm;
    },
  };
  const handles = {
    read: () => new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]),
    write() {
      steps.push('append');
      return true;
    },
  };
  const request = {
    mode: 'prepare',
    installation: { key: 'linux', rootfs: {}, packages: [] },
    projectLength: 0,
  };
  return {
    sdk,
    handles,
    flush,
    vm,
    steps,
    run: () =>
      runGuest(
        sdk,
        () => null,
        () => assert.fail('online during setup'),
        handles,
        request,
        new AbortController().signal,
      ),
  };
}

test('Linux must finish syncing files before the host flush and journal publication', async () => {
  const ok = fixture(0);
  await ok.run();
  assert.equal(ok.vm.net, undefined);
  expect(ok.vm.jit).toBe(false);
  expect(ok.vm.memory).toEqual({ memoryMiB: 128, memoryFallbackMiB: [], zram: false });
  expect(ok.vm.seed).toMatchObject({ size: 16 * 1024 ** 3, identity: 'linux' });
  assert.deepEqual(ok.steps, ['sh', 'sync', 'flush', 'stop', 'append', 'append']);
  const failed = fixture(1);
  await assert.rejects(failed.run(), /sync failed/);
  assert.deepEqual(failed.steps, ['sh', 'sync', 'stop']);
});

test('a failed disk flush discards the session without publishing or replaying the command', async () => {
  const { scope, request, result, steps, flush } = hostFixture();
  flush.mockRejectedValueOnce(new Error('write failed'));
  scope.workspaceStart(request);
  const outcome = await result();
  expect(outcome.error).toBe('operation');
  expect(outcome.message).toContain('disk checkpoint');
  expect(steps).toEqual(['boot', 'node', 'sync', 'stop']);
  assert.throws(() => scope.workspaceResume(request), /No idle/);
});

test('a burst yields to the guest, respects backpressure and stops after the final bytes', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  const chunks = [1, 2, 3, 4, 5, 6];
  const io = {
    open: () => 1,
    receive: jest.fn(() => (chunks.length ? Uint8Array.of(chunks.shift()).buffer : null)),
    close: jest.fn(),
  };
  const broker = linuxNetwork(io);
  try {
    const received = [];
    const onEnd = jest.fn();
    const stream = broker.connect(
      { host: '93.184.216.34', port: 443 },
      {
        onConnect() {},
        onData(bytes) {
          received.push(...bytes);
          if (received.length === 5) stream.pause();
        },
        onEnd,
      },
    );
    await Promise.resolve();
    jest.advanceTimersToNextTimer();
    expect(received).toEqual([1, 2, 3, 4]);
    jest.advanceTimersByTime(20);
    expect(io.receive).toHaveBeenCalledTimes(5);
    expect(onEnd).not.toHaveBeenCalled();
    stream.resume();
    jest.advanceTimersByTime(20);
    expect(received).toEqual([1, 2, 3, 4, 5, 6]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(io.close).toHaveBeenCalledTimes(1);
  } finally {
    broker.close();
    jest.useRealTimers();
  }
});

test('internet and LAN downloads dial the same addresses returned by the phone resolver', async () => {
  const io = {
    lookup: jest.fn((host) => (host === 'nas.local' ? '192.168.1.9,127.0.0.1' : '93.184.216.34')),
    open: jest.fn(() => 1),
    close: jest.fn(),
  };
  const broker = linuxNetwork(io);
  expect(await broker.lookup('localhost')).toEqual([]);
  expect(await broker.lookup('other.localhost')).toEqual([]);
  expect(io.lookup).not.toHaveBeenCalled();
  const local = await broker.lookup('nas.local.');
  expect(local).toEqual(['192.168.1.9']);
  const [host] = await broker.lookup('cdn.example.org');
  expect(host).toBe('93.184.216.34');
  const events = { onClose: jest.fn(), onConnect: jest.fn() };
  const blocked = ['0.0.0.0', '127.0.0.1', '224.0.0.1', '::1', 'bad', '127.1', '1.1.1.999'];
  for (const address of blocked) broker.connect({ host: address, port: 443 }, events);
  for (const port of [0, 65536, -2, 3.5]) broker.connect({ host, port }, events);
  await Promise.resolve();
  expect(events.onClose).toHaveBeenCalledTimes(blocked.length + 4);
  expect(io.open).not.toHaveBeenCalled();
  for (const port of [80, 443, 8443]) {
    broker.connect({ host, port }, events);
    await Promise.resolve();
    expect(io.open).toHaveBeenLastCalledWith(host, port);
    broker.close();
  }
  broker.connect({ host: local[0], port: 8000 }, events);
  await Promise.resolve();
  expect(io.open).toHaveBeenLastCalledWith('192.168.1.9', 8000);
  broker.close();
  expect(io.close).toHaveBeenCalledTimes(4);
  expect(io.lookup).toHaveBeenCalledTimes(2);
});

function hostFixture(io = {}) {
  const { sdk, handles, vm, steps, flush } = fixture(0);
  const footer = new TextEncoder().encode(
    JSON.stringify({ format: 1, identity: 'linux', gen: 1, entries: [] }),
  );
  const system = new Uint8Array([...footer, footer.length, 0, 0, 0]);
  const scope = {
    ...io,
    workspaceRead(name, offset, length) {
      if (name === 'system') return system.slice(offset, offset + length);
      if (name === 'kernel') return handles.read();
      return io.workspaceRead(name, offset, length);
    },
    workspaceWrite: io.workspaceWrite ?? handles.write,
    workspaceTimers() {},
  };
  installWorkspaceHost(sdk, () => null, scope);
  const request = {
    reuse: true,
    mode: 'execute',
    installation: {
      scope: 'profile',
      key: 'linux',
      systemDigest: 'disk',
      host: { sha256: 'host' },
      kernel: { sha256: 'kernel' },
      rootfs: { sha256: 'base' },
    },
    systemLength: system.length,
    projectLength: 0,
    operation: { kind: 'run', project: 'orders', argv: ['node'] },
  };
  const boot = sdk.createKernel;
  sdk.createKernel = async (options) => {
    steps.push('boot');
    return boot(options);
  };
  const execute = vm.exec;
  vm.exec = async (program) => {
    if (program === '/bin/busybox') return { exitCode: 0, stdout: 'console' };
    if (program === '/bin/sh') return execute('sync');
    if (program === 'npm') await vm.store.save([[7, new Uint8Array(4096)]], []);
    return execute(program);
  };
  async function result() {
    for (;;) {
      const response = scope.workspaceTick();
      if (response) return JSON.parse(response);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return { sdk, vm, scope, steps, request, result, flush };
}

test.each([0, 1])(
  'an offline extension publishes only after a successful check (%i)',
  async (status) => {
    const { scope, request, result, vm } = hostFixture();
    request.reuse = false;
    request.operation = { kind: 'extend', project: 'orders' };
    request.installation.memory = { availableMiB: 3072 };
    request.installation.packages = [{ name: 'node.apk', sha256: 'pkg', bytes: 10 }];
    request.installation.checks = [['node', '-v']];
    const unmount = jest.fn();
    vm.mount = jest.fn(async () => ({ unmount }));
    vm.exec = jest.fn(async (program) => ({ exitCode: program === 'node' ? status : 0 }));
    scope.workspaceStart(request);
    const response = await result();
    expect(vm.net).toBeUndefined();
    expect(vm.jit).toBe(true);
    expect(vm.memory).toEqual({ memoryMiB: 128, memoryFallbackMiB: [], zram: false });
    expect(response.result.exitCode).toBe(status);
    expect(response.reusable).toBeUndefined();
    expect(vm.exec.mock.calls[0]).toEqual([
      'sh',
      ['-ec', 'apk --no-network add /mnt/packages/*.apk'],
      expect.objectContaining({ user: 'root' }),
    ]);
    expect(vm.exec.mock.calls[1]).toEqual([
      'node',
      ['-v'],
      expect.objectContaining({ user: 'user' }),
    ]);
    expect(unmount).toHaveBeenCalledTimes(1);
  },
);

test.each([
  [{ totalMiB: 3800, availableMiB: 2500 }, 256],
  [{ totalMiB: 5600, availableMiB: 4000 }, 384],
  [{ totalMiB: 7500, availableMiB: 4200 }, 512],
  [{ totalMiB: 11100, availableMiB: 4300 }, 1024],
  [{ totalMiB: 15154, availableMiB: 4800 }, 1536],
  [{ totalMiB: 22100, availableMiB: 5100 }, 2048],
  [{ totalMiB: 15154, availableMiB: 1200 }, 512],
  [{ availableMiB: 4096 }, 2048],
  [{ availableMiB: 3072 }, 1536],
  [{ availableMiB: 2048 }, 1024],
  [{ availableMiB: 1024 }, 512],
  [{ availableMiB: 650 }, 256],
  [{ availableMiB: 512 }, 256],
  [{ availableMiB: 511 }, 128],
  [{ availableMiB: 0 }, 128],
  [undefined, 128],
])(
  'cold interactive boot with memory %j uses %i MiB and smaller allocation fallbacks',
  async (memory, expected) => {
    const { scope, request, result, vm } = hostFixture();
    request.installation.memory = memory;
    scope.workspaceStart(request);
    expect((await result()).reusable).toBe(true);
    expect(vm.jit).toBe(expected > 128);
    expect(vm.memory).toEqual({
      memoryMiB: expected,
      memoryFallbackMiB: [1536, 1024, 512, 384, 256, 128].filter((mib) => mib < expected),
      zram: true,
    });
  },
);

test('the host supports plugin replies before startup and scopes connections to each resumed command', async () => {
  const { scope, request, result, vm } = hostFixture();
  const run = jest.spyOn(vm, 'exec');
  expect(typeof scope.workspaceReply).toBe('function');
  expect(scope.workspaceGitStream).toBe(true);
  request.operation.connection = 'tool';
  scope.workspaceStart(request);
  request.projectLength = (await result()).length;
  request.operation.connection = 'git';
  expect(scope.workspaceResume(JSON.stringify(request))).toBe(true);
  request.projectLength = (await result()).length;
  delete request.operation.connection;
  expect(scope.workspaceResume(request)).toBe(true);
  await result();
  const envs = run.mock.calls
    .filter(([program]) => program === 'node')
    .map(([, , options]) => options.env);
  expect(envs[0]).toHaveProperty('CHERRY_URL');
  expect(envs[1]).toHaveProperty('GIT_CONFIG_COUNT');
  expect(envs[1]).not.toHaveProperty('CHERRY_URL');
  expect(envs[2]).not.toHaveProperty('GIT_CONFIG_COUNT');
  expect(envs[2]).not.toHaveProperty('CHERRY_URL');
});

test('one kernel, fresh project mounts and no extra journal bytes for a clean sync', async () => {
  const { scope, request, result, steps, vm } = hostFixture();
  vm.mount = async (_, files) => {
    steps.push(files.readdir('/')[0].name);
    return { unmount: () => steps.push('unmount') };
  };
  request.operation.mount = { entries: [{ path: 'first' }], writable: true };
  request.installation.memory = { totalMiB: 15154, availableMiB: 4400 };
  scope.workspaceStart(request);
  assert.throws(() => scope.workspaceStart(request), /Duplicate/);
  assert.throws(() => scope.workspaceResume(request), /No idle/);
  const first = await result();
  expect(vm.ahead.size).toBe(0);
  expect(vm.memory.memoryMiB).toBe(1536);
  expect(vm.seed).toMatchObject({ size: 16 * 1024 ** 3, identity: 'linux' });
  assert.equal(first.reusable, true);
  request.projectLength = first.length;
  request.operation.mount = { entries: [{ path: 'second' }], writable: true };
  request.installation.memory = { totalMiB: 15154, availableMiB: 0 };
  assert.equal(scope.workspaceResume(JSON.stringify(request)), true);
  const second = await result();
  expect(vm.jit).toBe(true);
  assert.equal(second.length, first.length);
  assert.deepEqual(steps, [
    'boot',
    'first',
    'node',
    'unmount',
    'sync',
    'flush',
    'append',
    'append',
    'second',
    'node',
    'unmount',
    'sync',
    'flush',
  ]);
  assert.equal(scope.workspaceResume({ ...request, projectLength: 0 }), false);
});

test('root commands and package installs share one online kernel and commit separately', async () => {
  const { scope, request, result, steps, vm } = hostFixture();
  const exec = jest.spyOn(vm, 'exec');
  scope.workspaceStart(request);
  const first = await result();
  expect(first).toMatchObject({ reusable: true, environmentVersion: 1 });
  expect(first.result.lifecycle).toEqual({ kernel: 'started' });
  expect(exec).toHaveBeenCalledWith(
    '/bin/sh',
    ['-ec', expect.stringMatching(/\/bin\/busybox sync\n[\s\S]*drop_caches/)],
    expect.objectContaining({ user: 'root' }),
  );
  expect(vm.net.connect).toEqual(expect.any(Function));
  const command = request.operation;
  const install = {
    kind: 'install',
    project: command.project,
    manager: 'npm',
    packages: ['demo'],
    registry: 'https://registry.npmjs.org/',
  };
  expect(
    scope.workspaceResume({ ...request, projectLength: first.length, operation: install }),
  ).toBe(true);
  const next = await result();
  expect(next.result.lifecycle).toEqual({ kernel: 'resumed' });
  expect(next.length).toBeGreaterThan(first.length);
  expect(scope.workspaceResume({ ...request, projectLength: next.length })).toBe(true);
  expect((await result()).reusable).toBe(true);
  expect(steps.filter((step) => step === 'boot')).toHaveLength(1);
  expect(steps.filter((step) => step === 'flush')).toHaveLength(3);
  const ownership = exec.mock.calls.filter(([, args]) => args?.[2]?.includes('chown'));
  expect(ownership).toHaveLength(1);
  expect(ownership[0][1][2]).toContain('chown -h 0:0 /data/project');
});

test('an idle disk has no job handles and resumes with the next job’s handles and signal', async () => {
  const { sdk, vm, scope, request } = hostFixture();
  const first = { read: scope.workspaceRead, write: scope.workspaceWrite };
  const session = {};
  const controller = new AbortController();
  const exec = vm.exec;
  vm.exec = async (name) => {
    if (name === 'node') await vm.store.save([[7, new Uint8Array(4096)]], []);
    return exec(name);
  };
  const output = await runGuest(sdk, () => null, {}, first, request, controller.signal, session);
  expect(output.reusable).toBe(true);
  const latePage = vm.store.getBlocks([7]);
  controller.abort();
  const next = { ...first, read: () => new Uint8Array(4096).fill(42) };
  vm.exec = async (name) => {
    if (name === 'node') expect((await vm.store.getBlocks([7])).get(7)[0]).toBe(42);
    return exec(name);
  };
  const second = await runGuest(
    sdk,
    () => null,
    {},
    next,
    { ...request, projectLength: output.length },
    new AbortController().signal,
    session,
  );
  expect(second.reusable).toBe(true);
  expect((await latePage).get(7)[0]).toBe(42);
});

test('a mismatched checkpoint never starts work or reuses an installer extension or foreign environment', async () => {
  const { scope, request, result, steps } = hostFixture();
  scope.workspaceStart(JSON.stringify(request));
  request.projectLength = (await result()).length;
  const { installation, operation } = request;
  for (const change of [
    { reuse: false },
    { mode: 'probe' },
    { mode: 'prepare' },
    { systemLength: 2 },
    { projectLength: 0 },
    { operation: { ...operation, project: 'other' } },
    { operation: { ...operation, kind: 'extend' } },
    ...['scope', 'key', 'systemDigest', 'host', 'kernel', 'rootfs'].map((name) => ({
      installation: {
        ...installation,
        [name]: typeof installation[name] === 'string' ? 'other' : { sha256: 'other' },
      },
    })),
  ]) {
    assert.equal(scope.workspaceResume({ ...request, ...change }), false);
  }
  assert.deepEqual(steps, ['boot', 'node', 'sync', 'flush', 'append', 'append']);
});

test('a published binary is a fresh source on the next call and a partial update keeps its suffix', async () => {
  const scratch = new Map();
  const sources = new Map();
  const { scope, request, vm, result } = hostFixture({
    workspaceSourceSize: (slot) => sources.get(slot).byteLength,
    workspaceRead(name, offset, size) {
      const [kind, slot] = name.split(':');
      return (kind === 'source' ? sources : scratch).get(Number(slot)).slice(offset, offset + size);
    },
    workspaceResize(slot, length) {
      scratch.set(slot, new Uint8Array(length));
      return true;
    },
    workspaceStage(slot, offset, bytes) {
      const existing = scratch.get(slot);
      const data = new Uint8Array(Math.max(existing.length, offset + bytes.byteLength));
      data.set(existing);
      data.set(new Uint8Array(bytes), offset);
      scratch.set(slot, data);
      return true;
    },
  });
  const mount = { entries: [{ path: 'out' }], writable: true };
  request.operation.mount = mount;
  let fs;
  vm.mount = async (_, tree) => {
    fs = tree;
    return { unmount() {} };
  };
  const exec = vm.exec;
  const path = '/out/样品.bin';
  vm.exec = async (program) => {
    if (program === 'node') {
      if (!sources.size) fs.create(path, 0o644).write(0, Uint8Array.of(0, 255, 128, 10));
      else {
        const file = fs.open(path, { read: true, write: true });
        expect(file.read(0, 4)).toEqual(Uint8Array.of(0, 255, 128, 10));
        file.write(1, Uint8Array.of(7));
      }
    }
    return exec(program);
  };
  scope.workspaceStart(JSON.stringify(request));
  const first = await result();
  expect(first.result.changes).toEqual([{ path: path.slice(1), slot: 1, size: 4 }]);
  sources.set(1, scratch.get(1));
  scratch.clear();
  mount.entries.push({ path: path.slice(1), size: 0 });
  request.projectLength = first.length;
  expect(scope.workspaceResume(JSON.stringify(request))).toBe(true);
  const second = await result();
  expect(second.result.changes).toEqual(first.result.changes);
  expect(scratch.get(1)).toEqual(Uint8Array.of(0, 7, 128, 10));
  expect(sources.get(1)).toEqual(Uint8Array.of(0, 255, 128, 10));
});

test.each(['exit', 'interrupted', 'orphan', 'probe', 'sync', 'legacy'])(
  '%s never leaves an eligible instance behind',
  async (reason) => {
    const { scope, request, result, steps, vm } = hostFixture();
    request.reuse = reason !== 'legacy';
    const run = vm.exec;
    let child = false;
    vm.exec = async (program) => {
      if (program === 'node') {
        if (reason === 'exit') return { exitCode: 5 };
        if (reason === 'interrupted') throw new Error('cancelled');
        child = reason === 'orphan';
      }
      if (program === '/bin/busybox' && child) return { exitCode: 0, stdout: 'console and orphan' };
      if (program === '/bin/busybox' && reason === 'probe' && steps.includes('node'))
        return { exitCode: 1 };
      if (program === '/bin/sh' && reason === 'sync') return { exitCode: 1 };
      return run(program);
    };
    scope.workspaceStart(request);
    const outcome = await result();
    assert.ok(!outcome.reusable);
    if (reason === 'interrupted' || reason === 'sync') {
      assert.equal(outcome.error, 'operation');
      expect(outcome.message).toContain(reason === 'sync' ? 'disk checkpoint' : 'command');
      expect(outcome.message).not.toContain('cancelled');
    } else assert.equal(outcome.result.exitCode, reason === 'exit' ? 5 : 0);
    if (reason === 'exit' || reason === 'orphan' || reason === 'probe') {
      expect(outcome.result.lifecycle.release).toBe(reason === 'orphan' ? 'processes' : reason);
    }
    assert.ok(steps.includes('stop'));
    assert.throws(() => scope.workspaceResume(request), /No idle/);
  },
);

test.each(['run', 'install'])(
  'reclaims repeated block writes without a folder during %s',
  async (kind) => {
    const journal = new Uint8Array(18 * 1024 * 1024);
    const packed = new Uint8Array(1024 * 1024);
    const { scope, request, result, vm, steps } = hostFixture({
      workspaceRead: (_, offset, length) => journal.subarray(offset, offset + length),
      workspaceWrite(offset, data) {
        journal.set(new Uint8Array(data), offset);
        return true;
      },
      workspaceResize: (slot, size) => slot === 0 && size === 0,
      workspaceStage(slot, offset, data) {
        packed.set(new Uint8Array(data), offset);
        return slot === 0;
      },
    });
    request.operation =
      kind === 'install'
        ? {
            kind,
            manager: 'npm',
            packages: ['demo'],
            registry: 'https://registry.npmjs.org',
            project: 'orders',
          }
        : request.operation;
    request.operation.compact = true;
    // Rewriting a 512 KiB working set crosses the same threshold for both paths.
    let count = 0;
    const exec = vm.exec;
    vm.exec = async (program) => {
      if (program === 'node' || program === 'npm') {
        const block = new Uint8Array(4096).fill(++count);
        await vm.store.save(
          Array.from({ length: 128 }, (_, i) => [i, block]),
          [],
          { gen: count },
        );
        return { exitCode: 0 };
      }
      return exec(program);
    };
    let last;
    for (let i = 0; i < 32; i++) {
      if (!i) scope.workspaceStart(request);
      else expect(scope.workspaceResume(request)).toBe(true);
      last = await result();
      expect(last.result.exitCode).toBe(0);
      request.projectLength = last.length;
    }
    expect(last.length).toBeGreaterThan(16 * 1024 * 1024);
    expect(last.result.compaction).toEqual({ slot: 0, length: expect.any(Number) });
    const { length } = last.result.compaction;
    expect(length).toBeLessThan(packed.length);
    const reopened = createOverlay(
      null,
      { length, read: (offset, size) => packed.subarray(offset, offset + size) },
      'disk',
    );
    await reopened.open('linux');
    expect((await reopened.getBlocks([127])).get(127)[0]).toBe(32);
    expect(steps.filter((x) => x === 'boot')).toHaveLength(1);
  },
);
