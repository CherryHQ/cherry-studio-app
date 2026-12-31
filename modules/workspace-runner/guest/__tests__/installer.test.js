import { webcrypto } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';

import { preloadInstaller, reconnectInstallers } from '../installer.js';
import { executeProject } from '../project.js';

const folderKey = 'a'.repeat(64);
const registry = 'https://registry.npmjs.org/';
const install = { kind: 'install', manager: 'npm', packages: ['a', 'b@2'], registry, folderKey };
const signal = new AbortController().signal;

beforeAll(() => {
  globalThis.crypto ??= webcrypto;
});

function worker(respond) {
  let out;
  const finish = () => {
    out.close();
  };
  const requests = [];
  const proc = {
    pid: 142,
    stopped: false,
    output: new ReadableStream({
      start(controller) {
        out = controller;
      },
    }),
    sessionId: 'one',
    async write(line) {
      const [mark, args] = JSON.parse(line);
      if (!args) {
        out.enqueue(new TextEncoder().encode(mark));
        return;
      }
      requests.push(args);
      if (respond) return respond({ out, mark, finish });
      const bytes = new TextEncoder().encode(
        '安装\n' + requests.length + mark + 'notice\n0' + mark,
      );
      for (const byte of bytes) out.enqueue(Uint8Array.of(byte));
    },
    ended: Promise.resolve(),
    close: jest.fn(),
    kill: jest.fn(() => {
      proc.stopped = true;
      finish();
    }),
  };
  out.enqueue(new TextEncoder().encode('R'));
  return { proc, requests };
}

test.each(['npm', 'pip'])(
  '%s reuses only the worker, with fresh literal arguments and output',
  async (manager) => {
    const { proc, requests } = worker();
    const machine = {};
    const vm = {
      spawn: jest.fn(async () => proc),
      exec: jest.fn(async () => ({ exitCode: 0, stdout: 'tools' })),
    };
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
    expect(vm.exec).toHaveBeenCalledTimes(1);
    expect(requests.map((args) => args.slice(args.indexOf('--') + 1))).toEqual([
      job.packages,
      ['other'],
    ]);
    expect(requests[1]).toContain(registry);
    expect(requests[1].includes('--no-compile')).toBe(manager === 'pip');
    expect(requests[1]).toContain(
      '/data/dependencies/' + folderKey + (manager === 'pip' ? '/python' : ''),
    );
  },
);

test.each(['npm', 'pip'])(
  '%s survives ordinary commands but not a tool replacement',
  async (manager) => {
    const machine = {};
    const first = worker();
    const next = worker();
    let stamp = 'original';
    const vm = {
      spawn: jest.fn().mockResolvedValueOnce(first.proc).mockResolvedValueOnce(next.proc),
      exec: jest.fn(async (program) => ({
        exitCode: 0,
        stdout: program === '/bin/busybox' ? stamp : 'fresh command',
      })),
    };
    const invoke = (job) => executeProject(vm, job, signal, undefined, undefined, machine);
    const job = { ...install, manager };
    const run = { kind: 'run', folderKey, argv: ['sh', '-c', 'pwd'] };
    await invoke(job);
    expect((await invoke(run)).stdout).toBe('fresh command');
    await invoke(run);
    expect(vm.exec).toHaveBeenCalledTimes(3);
    await invoke(job);
    expect(vm.spawn).toHaveBeenCalledTimes(1);
    expect(first.requests).toHaveLength(2);
    stamp = 'upgraded';
    await invoke(run);
    await invoke(job);
    expect(first.proc.stopped).toBe(true);
    expect(next.requests).toHaveLength(1);
  },
);

test('managers coexist, but switching project or source invalidates the scoped workers', async () => {
  const machine = {};
  const workers = [];
  const vm = {
    async spawn() {
      const next = worker().proc;
      workers.push(next);
      return next;
    },
    async exec(program) {
      if (program === '/bin/busybox') return { exitCode: 0, stdout: 'tools' };
      expect(machine.installers.size).toBe(0);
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
    if (previous) expect(previous.stopped).toBe(job.manager !== 'pip');
  }
  expect(workers).toHaveLength(4);
});

test.each(['failure', 'lost', 'overflow', 'abort'])(
  'no CLI replay after dispatch on %s',
  async (reason) => {
    const controller = new AbortController();
    const { proc, requests } = worker(({ out, mark, finish }) => {
      if (reason === 'lost') return finish();
      if (reason === 'abort') return controller.abort();
      if (reason === 'overflow') return out.enqueue(new Uint8Array(280000));
      out.enqueue(new TextEncoder().encode(mark + 'unavailable\n1' + mark));
    });
    const vm = {
      exec: jest.fn(async () => ({ exitCode: 0, stdout: 'tools' })),
      spawn: async () => proc,
    };
    const call = executeProject(vm, install, controller.signal, undefined, undefined, {});
    if (reason === 'failure')
      await expect(call).resolves.toMatchObject({ exitCode: 1, stderr: 'unavailable' });
    else await expect(call).rejects.toThrow();
    expect(vm.exec.mock.calls.map(([program]) => program)).toEqual(['/bin/busybox']);
    expect(requests).toHaveLength(1);
    if (reason === 'abort') expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
  },
);

test('a worker that cannot initialize falls back before it has received a request', async () => {
  const { proc, requests } = worker();
  proc.output = new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
  const vm = { spawn: async () => proc, exec: jest.fn(async () => ({ exitCode: 0 })) };
  const machine = {};
  await executeProject(vm, install, signal, undefined, undefined, machine);
  expect(requests).toHaveLength(0);
  expect(machine.installers.size).toBe(0);
  expect(vm.exec).toHaveBeenCalledTimes(2);
  expect(vm.exec.mock.calls[1][1].slice(-3)).toEqual(['--', ...install.packages]);
});

test('preloading does not install packages or bind a folder, and reconnect never replays old output', async () => {
  const original = worker();
  const next = worker();
  const machine = { lifecycle: {} };
  const vm = {
    spawn: jest.fn(async () => original.proc),
    exec: jest.fn(async () => ({ exitCode: 0, stdout: 'tools' })),
    attach: jest.fn(async () => next.proc),
  };
  const terminal = { id: 'one', pid: 142 };
  await preloadInstaller(vm, machine, 'npm', signal);
  expect(original.requests).toEqual([]);
  expect(vm.spawn.mock.calls[0][2]).toMatchObject({ detachable: true, cwd: '/data/project' });
  const state = machine.installers.get('npm').state;
  expect(state.registry).toBeUndefined();
  await expect(reconnectInstallers(vm, [state], [])).rejects.toThrow();
  const reader = next.proc.output.getReader();
  await reader.read();
  reader.releaseLock();
  const restored = await reconnectInstallers(vm, [state], [terminal]);
  expect(vm.attach).toHaveBeenCalledWith(terminal, { replay: false });
  expect(next.requests).toEqual([]);
  await executeProject(vm, install, signal, undefined, undefined, { installers: restored });
  expect(next.requests[0]).toContain('/data/dependencies/' + folderKey);
  expect(vm.spawn).toHaveBeenCalledTimes(1);
});
