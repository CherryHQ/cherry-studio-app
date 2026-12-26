import { createOverlay } from './overlay.js';

// Read the selected Alpine packages directly from verified handles. Never expose a host path.
function packageMount(packages) {
  const files = new Map();
  for (const file of packages) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*\.apk$/.test(file.name) || files.has('/' + file.name)) {
      throw new Error('Invalid guest package');
    }
    files.set('/' + file.name, file);
  }
  function missing() {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }
  return {
    readdir(path) {
      if (path !== '/') missing();
      return packages.map(({ name }) => ({ name, type: 'file' }));
    },
    getattr(path) {
      if (path === '/') return { type: 'dir', mode: 0o555 };
      const file = files.get(path);
      if (!file) missing();
      return { type: 'file', size: file.bytes, mode: 0o444, version: 0 };
    },
    open(path, flags) {
      const file = files.get(path);
      if (!file || flags.write || flags.truncate) missing();
      return {
        getattr: () => this.getattr(path),
        close() {},
        read(offset, length) {
          if (
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            !Number.isSafeInteger(length) ||
            length < 0
          )
            missing();
          const count = Math.min(file.bytes - offset, length);
          if (count <= 0) return new Uint8Array();
          const bytes = file.read(offset, count);
          if (bytes.length !== count) throw new Error('Short package read');
          return bytes;
        },
      };
    },
  };
}

export async function installTools(vm, packages, signal) {
  const mount = packages.length
    ? await vm.mount('/mnt/packages', packageMount(packages), { readOnly: true })
    : null;
  try {
    const setup =
      (mount ? 'apk --no-network add /mnt/packages/*.apk && ' : '') +
      'mkdir -p /data/project && chown 1000:1000 /data/project';
    const result = await vm.exec('sh', ['-ec', setup], { user: 'root', maxBuffer: 131072, signal });
    if (result.exitCode !== 0) throw new Error('Workspace setup failed: ' + result.stderr);
  } finally {
    await mount?.unmount();
  }
}

/** Run in a fresh engine. The signed host owns image handles, the seed and optional networking. */
export async function withWorkspace(sdk, options, task) {
  const { checkSupport, createKernel, CowDisk, BaseDisk, decodeKwsparse, SparseBase } = sdk;
  if (!(await checkSupport()).ok) throw new Error('Unsupported workspace engine');
  const module = new WebAssembly.Module(options.kernel());
  const seed = SparseBase.fromKwsparse(decodeKwsparse(options.seed()));
  seed.identity = options.identity;
  const store = createOverlay(options.system, options.project, options.systemDigest);
  const disk = await new CowDisk(seed, { store }).open({ onMismatch: 'refuse' });
  // Flush dirty blocks during large apk transactions to keep the working set bounded.
  const write = disk.write.bind(disk);
  const flush = () => {
    if (disk.dirty.size >= 512 && !disk.saving) return disk.flush();
  };
  disk.write = (offset, views) => {
    const pending = write(offset, views);
    return pending instanceof Promise ? pending.then(flush) : flush();
  };
  const vm = await createKernel({
    kernel: module,
    distro: new BaseDisk(options.rootfs),
    disks: [disk],
    worker: false,
    memoryMiB: options.memoryMiB,
    memoryFallbackMiB: [],
    cpus: 1,
    jit: false,
    net: options.net,
  });
  let result;
  try {
    result = await task(vm);
    // The SDK can acknowledge a pending block flush before Linux writes the last file pages.
    // Wait for the guest's own barrier before requesting the host disk barrier.
    const sync = await vm.exec('sync', [], { user: 'user', signal: options.signal });
    if (sync.exitCode !== 0 || !(await vm.sync({ timeout: 90000 })))
      throw new Error('Workspace sync failed');
  } finally {
    await vm.stop();
    await vm.exited;
  }
  if (!disk.persistent || disk.stats.saveErrors) throw new Error('Workspace storage failure');
  return { result, length: store.finish() };
}
