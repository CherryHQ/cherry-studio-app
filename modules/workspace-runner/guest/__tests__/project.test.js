import assert from 'node:assert/strict';

import { executeProject } from '../project.js';

const signal = new AbortController().signal;

test('an interruption still releases the folder without a second execution', async () => {
  const unmount = jest.fn();
  const vm = {
    mount: jest.fn(async () => ({ unmount })),
    exec: jest.fn(async () => {
      throw new Error('interrupted');
    }),
  };
  const job = {
    kind: 'run',
    argv: ['node', 'src/main.js'],
    mount: { entries: [], writable: true },
  };
  await expect(executeProject(vm, job, signal, {})).rejects.toThrow('interrupted');
  expect(vm.mount).toHaveBeenCalledWith('/workspace', expect.anything(), { readOnly: false });
  expect(vm.exec).toHaveBeenCalledTimes(1);
  expect(unmount).toHaveBeenCalledTimes(1);
});

test('unlinked commands stay on the shared Linux disk and obsolete imports are rejected', async () => {
  const vm = { mount: jest.fn(), exec: jest.fn(async () => ({ exitCode: 0 })) };
  const job = { kind: 'run', argv: ['wget', 'https://example.org/data.csv'] };
  await executeProject(vm, job, signal);
  expect(vm.exec).toHaveBeenCalledWith(
    'wget',
    [job.argv[1]],
    expect.objectContaining({ cwd: '/data/project', user: 'root' }),
  );
  await expect(
    executeProject(vm, { ...job, files: [{ name: 'old', text: 'text' }] }, signal),
  ).rejects.toThrow();
  expect(vm.exec).toHaveBeenCalledTimes(1);
  expect(vm.mount).not.toHaveBeenCalled();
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
    assert.equal(opts.cwd, '/data/project');
  });
}
