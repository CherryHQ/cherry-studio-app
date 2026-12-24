import assert from 'node:assert/strict';

import { runGuest } from '../bridge.js';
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
