import assert from 'node:assert/strict';

import { executeProject } from '../project.js';

const signal = new AbortController().signal;

test('only the approved text files are mounted read-only and released on failure', async () => {
  let released = false;
  const vm = {
    async mount(path, files, opts) {
      assert.equal(path, '/workspace');
      assert.deepEqual({ ...files }, { '输入.txt': 'a b' });
      assert.equal(opts.readOnly, true);
      return {
        unmount() {
          released = true;
        },
      };
    },
    async exec(program, args, opts) {
      assert.equal(program, 'node');
      assert.deepEqual(args, ['/workspace/输入.txt']);
      assert.equal(opts.user, 'root');
      assert.equal(opts.cwd, '/data/project');
      assert.equal(opts.signal, signal);
      throw new Error('interrupted');
    },
  };
  const request = {
    kind: 'run',
    argv: ['node', '/workspace/输入.txt'],
    files: [{ name: '输入.txt', text: 'a b' }],
  };
  await assert.rejects(executeProject(vm, request, signal), /interrupted/);
  assert.ok(released);
  await assert.rejects(
    executeProject(vm, { ...request, files: [{ name: '../secret', text: 'x' }] }, signal),
    /Invalid input/,
  );
});

test('bare downloads use persistent Linux storage even when a read-only folder is attached', async () => {
  const vm = {
    mount: jest.fn(async () => ({ unmount: jest.fn() })),
    exec: jest.fn(async () => ({ exitCode: 0 })),
  };
  await executeProject(
    vm,
    {
      kind: 'run',
      argv: ['wget', 'https://example.org/data.csv'],
      files: [],
      mount: { entries: [], writable: false },
    },
    signal,
    {},
  );
  expect(vm.mount).toHaveBeenCalledWith('/workspace', expect.anything(), { readOnly: true });
  expect(vm.exec).toHaveBeenCalledWith(
    'wget',
    ['https://example.org/data.csv'],
    expect.objectContaining({ cwd: '/data/project', user: 'root' }),
  );
});

for (const manager of ['npm', 'pip']) {
  test(manager + ' receives one source and one literal package list, even on failure', async () => {
    const calls = [];
    const registry = 'https://example.org/';
    const specs = manager === 'npm' ? ['@group/name@^1.0.0'] : ['example[opt]>=1.0'];
    const result = await executeProject(
      {
        async exec(...args) {
          calls.push(args);
          return { exitCode: 1 };
        },
      },
      { kind: 'install', manager, registry, packages: specs },
      signal,
    );
    assert.equal(result.exitCode, 1);
    assert.equal(calls.length, 1);
    const [[program, args, opts]] = calls;
    assert.equal(program, manager === 'npm' ? 'npm' : 'python3');
    assert.equal(
      args[args.indexOf(manager === 'npm' ? '--registry' : '--index-url') + 1],
      registry,
    );
    assert.deepEqual(args.slice(args.indexOf('--') + 1), specs);
    assert.equal(opts.user, 'root');
  });
}
