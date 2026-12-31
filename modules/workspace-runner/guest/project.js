import { mountDirectory } from './directory.js';

/** One foreground operation. Never interpret a package name or a file as a shell fragment. */
export async function executeProject(vm, job, signal, handles) {
  const cwd = '/data/project';
  const options = {
    // A bare download belongs to Linux. Use /workspace for the currently attached folder.
    cwd: job.mount?.writable ? '/workspace' : cwd,
    user: 'root',
    signal,
    maxBuffer: 131072,
    env: { NODE_PATH: cwd + '/node_modules', PYTHONPATH: cwd + '/python' },
  };
  if (job.kind === 'install') {
    if (job.mount) throw new Error('Invalid installer context');
    if (job.manager === 'npm') {
      return vm.exec(
        'npm',
        ['install', '--registry', job.registry, '--no-audit', '--no-fund', '--', ...job.packages],
        options,
      );
    }
    if (job.manager !== 'pip') throw new Error('Invalid installer');
    return vm.exec(
      'python3',
      [
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        'install',
        '--target',
        cwd + '/python',
        '--upgrade',
        '--index-url',
        job.registry,
        '--',
        ...job.packages,
      ],
      options,
    );
  }
  if (job.kind !== 'run') throw new Error('Invalid operation');
  if (job.mount) {
    if (job.files.length) throw new Error('Conflicting mounts');
    const { fs, changes } = mountDirectory(job.mount, handles, signal);
    const mount = await vm.mount('/workspace', fs, { readOnly: !job.mount.writable });
    let result;
    try {
      try {
        const [program, ...args] = job.argv;
        result = await vm.exec(program, args, options);
      } finally {
        await mount.unmount();
      }
      signal.throwIfAborted();
      return { ...result, changes: result.exitCode === 0 ? changes() : [] };
    } catch (error) {
      signal.throwIfAborted();
      if (!result || (error.code !== 'EBUSY' && error.code !== 'EIO')) throw error;
      // A detached writer or swallowed I/O failure invalidates both checkpoints.
      const reason =
        error.code === 'EBUSY'
          ? 'A process kept /workspace busy. Run project work in the foreground.'
          : 'Project file I/O failed.';
      return {
        ...result,
        exitCode: null,
        stderr:
          result.stderr + '\n' + reason + ' No changes were saved. Do not replay automatically.',
        changes: [],
      };
    }
  }
  const files = Object.create(null);
  for (const { name, text } of job.files) {
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      /[/\\\0]/.test(name) ||
      Object.hasOwn(files, name)
    )
      throw new Error('Invalid input file');
    files[name] = text;
  }
  const mount = job.files.length ? await vm.mount('/workspace', files, { readOnly: true }) : null;
  try {
    const [program, ...args] = job.argv;
    return await vm.exec(program, args, options);
  } finally {
    await mount?.unmount();
  }
}
