/** One foreground operation. Never interpret a package name or a file as a shell fragment. */
export async function executeProject(vm, job, signal) {
  const cwd = '/data/project';
  const options = {
    cwd,
    user: 'user',
    signal,
    maxBuffer: 131072,
    env: { NODE_PATH: cwd + '/node_modules', PYTHONPATH: cwd + '/python' },
  };
  if (job.kind === 'install') {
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
