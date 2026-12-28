import assert from 'node:assert/strict';

import { runGuest } from '../bridge.js';
import { installWorkspaceHost } from '../host.js';
import { packageNetwork } from '../network.js';

function fixture(syncCode) {
  const steps = [];
  const vm = {
    async exec(program) {
      steps.push(program);
      return { exitCode: program === 'sync' ? syncCode : 0 };
    },
    async sync() {
      steps.push('flush');
      return true;
    },
    async stop() {
      steps.push('stop');
    },
    exited: Promise.resolve(),
  };
  const sdk = {
    checkSupport: async () => ({ ok: true }),
    decodeKwsparse: () => null,
    SparseBase: { fromKwsparse: () => ({}) },
    BaseDisk: jest.fn(),
    CowDisk: class {
      constructor(_, { store }) {
        this.store = store;
      }
      async open() {
        await this.store.open('linux');
        return { persistent: true, stats: {}, write() {} };
      }
    },
    createKernel: async ({ net }) => {
      assert.equal(net, undefined);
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
  assert.deepEqual(ok.steps, ['sh', 'sync', 'flush', 'stop', 'append', 'append']);
  const failed = fixture(1);
  await assert.rejects(failed.run(), /sync failed/);
  assert.deepEqual(failed.steps, ['sh', 'sync', 'stop']);
});

test('only the chosen package service and its download host are reachable', async () => {
  const io = { open: jest.fn(() => 1), close: jest.fn() };
  const broker = packageNetwork('npm', 'https://registry.npmmirror.com/', io);
  assert.deepEqual(await broker.lookup('registry.npmjs.org'), []);
  assert.deepEqual(await broker.lookup('localhost'), []);
  const [host] = await broker.lookup('cdn.npmmirror.com');
  const events = { onClose: jest.fn(), onConnect: jest.fn() };
  const next = () => new Promise((resolve) => queueMicrotask(resolve));
  broker.connect({ host, port: 80 }, events);
  broker.connect({ host: '127.0.0.1', port: 443 }, events);
  await next();
  expect(events.onClose).toHaveBeenCalledTimes(2);
  expect(io.open).not.toHaveBeenCalled();
  broker.connect({ host, port: 443 }, events);
  await next();
  broker.close();
  expect(io.open).toHaveBeenCalledWith('cdn.npmmirror.com');
  expect(io.close).toHaveBeenCalledWith(1);
  assert.throws(() => packageNetwork('npm', 'https://elsewhere.invalid/', io));
  const pip = packageNetwork('pip', 'https://pypi.org/simple/', io);
  assert.equal((await pip.lookup('files.pythonhosted.org')).length, 1);
  assert.deepEqual(await pip.lookup('registry.npmjs.org'), []);
});

function hostFixture() {
  const { sdk, handles, vm, steps } = fixture(0);
  const footer = new TextEncoder().encode(
    JSON.stringify({ format: 1, identity: 'linux', gen: 1, entries: [] }),
  );
  const system = new Uint8Array([...footer, footer.length, 0, 0, 0]);
  const scope = {
    workspaceRead: (name, offset, length) =>
      name === 'system' ? system.slice(offset, offset + length) : handles.read(),
    workspaceWrite: handles.write,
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
    operation: { kind: 'run', project: 'orders', argv: ['node'], files: [] },
  };
  const boot = sdk.createKernel;
  sdk.createKernel = async (options) => {
    steps.push('boot');
    return boot(options);
  };
  const execute = vm.exec;
  vm.exec = async (program) => {
    if (program === '/bin/busybox') return { exitCode: 0, stdout: 'console' };
    return execute(program);
  };
  async function result() {
    for (;;) {
      const response = scope.workspaceTick();
      if (response) return JSON.parse(response);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return { vm, scope, steps, request, result };
}

test.each([0, 1])(
  'an offline extension publishes only after a successful check (%i)',
  async (status) => {
    const { scope, request, result, vm } = hostFixture();
    request.reuse = false;
    request.operation = { kind: 'extend', project: 'orders' };
    request.installation.packages = [{ name: 'node.apk', sha256: 'pkg', bytes: 10 }];
    request.installation.checks = [['node', '-v']];
    const unmount = jest.fn();
    vm.mount = jest.fn(async () => ({ unmount }));
    vm.exec = jest.fn(async (program) => ({ exitCode: program === 'node' ? status : 0 }));
    scope.workspaceStart(request);
    const response = await result();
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

test('one kernel, fresh input mounts and a separate checkpoint per successful command', async () => {
  const { scope, request, result, steps, vm } = hostFixture();
  vm.mount = async (_, files) => {
    steps.push(files.input);
    return { unmount: () => steps.push('unmount') };
  };
  request.operation.files = [{ name: 'input', text: 'first' }];
  scope.workspaceStart(request);
  assert.throws(() => scope.workspaceStart(request), /Duplicate/);
  assert.throws(() => scope.workspaceResume(request), /No idle/);
  const first = await result();
  assert.equal(first.reusable, true);
  request.projectLength = first.length;
  request.operation.files[0].text = 'second';
  assert.equal(scope.workspaceResume(JSON.stringify(request)), true);
  const second = await result();
  assert.ok(second.length > first.length);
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
    'append',
    'append',
  ]);
  assert.equal(scope.workspaceResume(request), false);
});

test('a mismatched checkpoint never starts work or reuses an online or foreign environment', async () => {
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
    { operation: { ...operation, kind: 'install' } },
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

test.each(['exit', 'interrupted', 'orphan', 'sync', 'legacy'])(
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
      if (program === 'sync' && reason === 'sync') return { exitCode: 1 };
      return run(program);
    };
    scope.workspaceStart(request);
    const outcome = await result();
    assert.ok(!outcome.reusable);
    if (reason === 'interrupted' || reason === 'sync') assert.equal(outcome.error, 'operation');
    else assert.equal(outcome.result.exitCode, reason === 'exit' ? 5 : 0);
    assert.ok(steps.includes('stop'));
    assert.throws(() => scope.workspaceResume(request), /No idle/);
  },
);
