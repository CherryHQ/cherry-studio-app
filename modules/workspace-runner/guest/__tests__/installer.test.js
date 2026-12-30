import { webcrypto } from 'node:crypto';
import { ReadableStream, WritableStream } from 'node:stream/web';

import { executeProject } from '../project.js';

const folderKey = 'a'.repeat(64);
const registry = 'https://registry.npmjs.org/';
const install = { kind: 'install', manager: 'npm', packages: ['a', 'b@2'], registry, folderKey };
const signal = new AbortController().signal;

beforeAll(() => {
  globalThis.crypto ??= webcrypto;
});

function worker(respond) {
  let out, err;
  const finish = () => {
    out.close();
    err.close();
  };
  const requests = [];
  const proc = {
    pid: 142,
    stopped: false,
    stdout: new ReadableStream({
      start(controller) {
        out = controller;
      },
    }),
    stderr: new ReadableStream({
      start(controller) {
        err = controller;
      },
    }),
    stdin: new WritableStream({
      close() {
        proc.stopped = true;
      },
      write(line) {
        const [mark, args] = JSON.parse(line);
        requests.push(args);
        if (respond) return respond({ out, err, mark, finish });
        const bytes = new TextEncoder().encode('安装\n' + requests.length + '\n0' + mark);
        for (const byte of bytes) out.enqueue(Uint8Array.of(byte));
        err.enqueue(new TextEncoder().encode('notice' + mark));
      },
    }),
    ended: Promise.resolve(),
    close: jest.fn(),
    kill: jest.fn(finish),
  };
  out.enqueue(new TextEncoder().encode('R'));
  return { proc, requests };
}

test.each(['npm', 'pip'])(
  '%s reuses only the worker, with fresh literal arguments and output',
  async (manager) => {
    const { proc, requests } = worker();
    const machine = {};
    const vm = { spawn: jest.fn(async () => proc) };
    const job = { ...install, manager };
    const first = new AbortController();
    const run = (op, abort) => executeProject(vm, op, abort, undefined, undefined, machine);
    expect(await run(job, first.signal)).toEqual({
      exitCode: 0,
      stdout: '安装\n1',
      stderr: 'notice',
    });
    first.abort();
    expect(proc.kill).not.toHaveBeenCalled();
    expect(await run({ ...job, packages: ['other'] }, signal)).toEqual({
      exitCode: 0,
      stdout: '安装\n2',
      stderr: 'notice',
    });
    expect(vm.spawn).toHaveBeenCalledTimes(1);
    expect(requests.map((args) => args.slice(args.indexOf('--') + 1))).toEqual([
      job.packages,
      ['other'],
    ]);
    expect(requests[1]).toContain(registry);
    expect(requests[1]).toContain(
      '/data/dependencies/' + folderKey + (manager === 'pip' ? '/python' : ''),
    );
  },
);

test('switching project, source, manager or running user code releases the previous worker first', async () => {
  const machine = {};
  const workers = [];
  const vm = {
    async spawn() {
      const next = worker().proc;
      workers.push(next);
      return next;
    },
    async exec() {
      expect(machine.installer).toBeUndefined();
      return { exitCode: 0 };
    },
  };
  for (const job of [
    install,
    { ...install, folderKey: undefined },
    { ...install, registry: 'https://other/' },
    { ...install, manager: 'pip' },
    { kind: 'run', argv: ['node', 'main.js'] },
  ]) {
    const previous = workers.at(-1);
    await executeProject(vm, job, signal, undefined, undefined, machine);
    if (previous) expect(previous.stopped).toBe(true);
  }
  expect(workers).toHaveLength(4);
});

test.each(['failure', 'lost', 'overflow', 'abort'])(
  'no CLI replay after dispatch on %s',
  async (reason) => {
    const controller = new AbortController();
    const { proc, requests } = worker(({ out, err, mark, finish }) => {
      if (reason === 'lost') return finish();
      if (reason === 'abort') return controller.abort();
      if (reason === 'overflow') return out.enqueue(new Uint8Array(140000));
      out.enqueue(new TextEncoder().encode('\n1' + mark));
      err.enqueue(new TextEncoder().encode('unavailable' + mark));
    });
    const vm = { exec: jest.fn(), spawn: async () => proc };
    const call = executeProject(vm, install, controller.signal, undefined, undefined, {});
    if (reason === 'failure')
      await expect(call).resolves.toMatchObject({ exitCode: 1, stderr: 'unavailable' });
    else await expect(call).rejects.toThrow();
    expect(vm.exec).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    if (reason === 'abort') expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
  },
);

test('a worker that cannot initialize falls back before it has received a request', async () => {
  const { proc, requests } = worker();
  proc.stdout = new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
  const vm = { spawn: async () => proc, exec: jest.fn(async () => ({ exitCode: 0 })) };
  const machine = {};
  await executeProject(vm, install, signal, undefined, undefined, machine);
  expect(requests).toHaveLength(0);
  expect(machine.installer).toBeUndefined();
  expect(vm.exec).toHaveBeenCalledTimes(1);
  expect(vm.exec.mock.calls[0][1].slice(-3)).toEqual(['--', ...install.packages]);
});
