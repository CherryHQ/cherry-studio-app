import { mountDirectory } from './directory.js';

/** One foreground operation. Never interpret a package name or a file as a shell fragment. */
export async function executeProject(vm, job, signal, handles) {
  const cwd = '/data/project';
  const options = {
    // Keep installs and detached runs on the shared disk. A linked project owns relative paths.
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
  if (job.kind !== 'run' || job.files?.length) throw new Error('Invalid operation');
  if (job.mount) {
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
      if (!result) throw error;
      // The guest disk and the Cherry batch must both stay uncommitted.
      const reason = {
        EBUSY: 'A process kept /workspace busy. Run project work in the foreground.',
        EIO: 'Project file I/O failed.',
        EPERM: 'A project file was removed without a replacement. Use Cherry to delete files.',
      }[error.code];
      if (!reason) throw error;
      return {
        ...result,
        exitCode: null,
        stderr:
          result.stderr + '\n' + reason + ' No changes were saved. Do not replay automatically.',
        changes: [],
      };
    }
  }
  const [program, ...args] = job.argv;
  return vm.exec(program, args, options);
}
