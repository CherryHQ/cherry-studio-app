import { mountDirectory } from './directory.js';

const shared = '/data/project';

function dependencyRoot(key) {
  if (key === undefined) return shared;
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid project key');
  return '/data/dependencies/' + key;
}

async function bindVolumes(vm, root, names, signal, release) {
  if (!names.length) return;
  if (names.some((name) => name !== 'node_modules' && name !== '.venv'))
    throw new Error('Invalid dependency mount');
  // Pass paths as literal positional parameters. Linux owns links, modes and package caches.
  const options = { user: 'root', signal };
  const bound = await vm.exec(
    '/bin/busybox',
    [
      'sh',
      '-ec',
      'root=$1; shift; for name do mkdir -p "$root/$name"; mount --bind "$root/$name" "/workspace/$name"; done',
      'sh',
      root,
      ...names,
    ],
    options,
  );
  if (bound.exitCode !== 0) throw new Error('Cannot mount project dependencies');
  release.push(async () => {
    const result = await vm.exec(
      '/bin/busybox',
      ['umount', ...names.map((name) => '/workspace/' + name)],
      options,
    );
    if (result.exitCode !== 0)
      throw Object.assign(new Error('Dependency mount busy'), { code: 'EBUSY' });
  });
}

/** One foreground operation. Never interpret a package name or a file as a shell fragment. */
export async function executeProject(vm, job, signal, handles, report = () => {}) {
  const root = dependencyRoot(job.folderKey);
  const project = job.mount && !job.mount.detached;
  const options = {
    cwd: project && job.mount.writable ? '/workspace' : shared,
    user: 'root',
    signal,
    maxBuffer: 131072,
    env: {
      // A generated script in /tmp resolves require() from its own path, even with cwd=/workspace.
      NODE_PATH:
        (project && job.folderKey ? '/workspace/node_modules:' : '') + shared + '/node_modules',
      PYTHONPATH: root === shared ? shared + '/python' : root + '/python:' + shared + '/python',
    },
  };
  if (job.kind === 'install') {
    report('install');
    if (job.mount) throw new Error('Invalid installer context');
    if (job.manager === 'npm') {
      return vm.exec(
        'npm',
        [
          'install',
          ...(root === shared ? [] : ['--prefix', root]),
          '--registry',
          job.registry,
          '--no-audit',
          '--no-fund',
          '--',
          ...job.packages,
        ],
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
        root + '/python',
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
  const [program, ...args] = job.argv;
  if (!job.mount) {
    report('command');
    return vm.exec(program, args, options);
  }

  report('mount');
  const { entries, attachmentStart = entries.length, volumes = [] } = job.mount;
  const directory = mountDirectory(
    attachmentStart === entries.length
      ? job.mount
      : { ...job.mount, entries: entries.slice(0, attachmentStart) },
    handles,
    signal,
  );
  const release = [];
  async function attach(path, fs, readOnly) {
    const mount = await vm.mount(path, fs, { readOnly });
    release.push(() => mount.unmount());
  }
  let result, attachments;
  try {
    try {
      if (attachmentStart < entries.length) {
        attachments = mountDirectory(
          { entries: entries.slice(attachmentStart), writable: false },
          handles,
          signal,
          attachmentStart,
        );
        await attach('/attachments', attachments.fs, true);
      }
      if (project) {
        await attach('/workspace', directory.fs, !job.mount.writable);
        await bindVolumes(vm, root, volumes, signal, release);
      }
      report('command');
      result = await vm.exec(program, args, options);
      report('unmount');
    } finally {
      while (release.length) await release.pop()();
    }
    signal.throwIfAborted();
    attachments?.checkIO();
    if (result.exitCode !== 0) directory.checkIO();
    return { ...result, changes: result.exitCode === 0 ? directory.changes() : [] };
  } catch (error) {
    signal.throwIfAborted();
    if (!result) throw error;
    const reason = {
      EBUSY: 'A process kept /workspace busy. Run project work in the foreground.',
      EIO: 'Project file I/O failed' + (error.stage ? ' while ' + error.stage : '') + '.',
    }[error.code];
    if (!reason) throw error;
    return {
      ...result,
      exitCode: null,
      stderr:
        (result.stderr || '') +
        '\n' +
        reason +
        ' No changes were saved. Do not replay automatically.',
      changes: [],
    };
  }
}
