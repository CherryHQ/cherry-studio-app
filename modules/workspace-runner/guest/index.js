import { trackHotspots } from './hotspots.js';
import { createOverlay } from './overlay.js';
import { restoreWorkspace, saveWorkspace } from './snapshot.js';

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

export async function installTools(vm, packages, signal, extending = false) {
  const mount = packages.length
    ? await vm.mount('/mnt/packages', packageMount(packages), { readOnly: true })
    : null;
  try {
    const setup = [];
    if (mount) setup.push('apk --no-network add /mnt/packages/*.apk');
    if (!extending) setup.push('mkdir -p /data/project');
    if (!setup.length) throw new Error('Missing extension packages');
    const result = await vm.exec('sh', ['-ec', setup.join(' && ')], {
      user: 'root',
      maxBuffer: 131072,
      signal,
    });
    if (result.exitCode !== 0) throw new Error('Workspace setup failed: ' + result.stderr);
  } finally {
    await mount?.unmount();
  }
}

// Each tier lists guest MiB and the minimum usable Android RAM for it. iOS reports
// process headroom directly. Target at most half the headroom above the 128 MiB floor.
const memoryTiers = [
  [2048, 18432],
  [1536, 14336],
  [1024, 9216],
  [512, 6800],
  [384, 4800],
  [256, 0],
];

function bootOptions(options) {
  const { availableMiB = 0, totalMiB = Infinity } = options.memory ?? {};
  const tiers = memoryTiers
    .filter(([size, minimum]) => totalMiB >= minimum && availableMiB >= size * 2)
    .map(([size]) => size);
  // kwemu compiles hot ARM64 blocks to Wasm outside guest RAM. Keep the interpreter
  // when headroom is unknown or only the minimum tier fits, even for offline installs.
  const jit = tiers.length > 0;
  if (!options.net) return { memoryMiB: options.offlineMemoryMiB, memoryFallbackMiB: [], jit };
  // The SDK can retry allocation before executing anything. Never replay a started command.
  const [memoryMiB, ...memoryFallbackMiB] = [...tiers, 128];
  return { memoryMiB, memoryFallbackMiB, jit };
}

async function boot(sdk, options, cold = false) {
  const { checkSupport, createKernel, CowDisk, BaseDisk, decodeKwsparse, SparseBase } = sdk;
  if (!(await checkSupport()).ok) throw new Error('Unsupported workspace engine');
  const module = new WebAssembly.Module(options.kernel());
  const seed = SparseBase.fromKwsparse(decodeKwsparse(options.seed()));
  // The bundled init runs kwbox growfs on /data. Preserve the sparse seed and the
  // overlay identity so the kernel also extends existing 4 GiB filesystems in place.
  seed.size = Math.max(seed.size, 16 * 1024 ** 3);
  seed.identity = options.identity;
  // Until reattachment succeeds a failed restore must leave the write cursor untouched.
  let checking = !cold && !!options.cache;
  const store = createOverlay(
    options.system,
    {
      ...options.project,
      write(offset, bytes) {
        if (checking) throw new Error('Write during snapshot validation');
        options.project.write(offset, bytes);
      },
    },
    options.systemDigest,
  );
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
  const settings = bootOptions(options);
  const create = (restore) =>
    createKernel({
      restore,
      kernel: module,
      distro: new BaseDisk(options.rootfs),
      disks: [disk],
      worker: false,
      zram: options.zram,
      // Both native hosts lack the shared-memory workers required by the SMP kernel.
      cpus: 1,
      ...settings,
      net: options.net,
    });
  let restored;
  if (checking) {
    try {
      restored = await restoreWorkspace(sdk, options, disk, settings, create, guestProcesses);
      checking = false;
    } catch {
      options.signal.throwIfAborted();
      return boot(sdk, options, true);
    }
  }
  const vm = restored?.vm ?? (await create());
  const hotspots =
    settings.jit && options.kernelDigest
      ? trackHotspots(vm.kernel, options.kernelDigest, options.hotspots)
      : undefined;
  return { vm, disk, store, hotspots, ...restored };
}

// A command can exit successfully while a detached child still owns its credentials.
// Exclude only our probe, the exact managed installer and their kwtty parents.
// Mounts can wake kernel workers with /proc/PID/exe symlinks. Compare only userspace.
async function guestProcesses(vm, signal, installers) {
  const result = await vm.exec(
    '/bin/busybox',
    [
      'sh',
      '-ec',
      `test -r /proc/self/status
      owned=" $$ $PPID "
      for worker do
        parent=
        while read -r field value; do
          if [ "$field" = PPid: ]; then parent=$value; break; fi
        done < "/proc/$worker/status"
        read -r comm < "/proc/$parent/comm"
        test "$comm" = kwtty
        owned="$owned$worker $parent "
      done
      for dir in /proc/[0-9]*; do
        case "$owned" in *" \${dir##*/} "*) continue;; esac
        while read -r key value; do
          if [ "$key" = Kthread: ]; then [ "$value" = 1 ] && continue 2; break; fi
        done 2>/dev/null < "$dir/status"
        if [ -d "$dir" ]; then echo "$dir"; fi
      done`,
      'sh',
      ...Array.from(installers?.values() ?? [], (worker) => String(worker.state.pid)),
    ],
    { user: 'root', signal, maxBuffer: 131072 },
  );
  return result.exitCode === 0 ? result.stdout : null;
}

// The guest sees up to 2 GiB of RAM and cannot see the phone's resident footprint.
// Sample before sync clears Dirty. Only reclaim after at least 16 MiB of writes
// dominate the cache. Cold npm/pip reads alone can account for over 64 MiB.
const syncResident = `
cached=0 dirty=0
while read -r key kib unit; do
  case "$key" in
    Cached:) cached=$kib ;;
    Dirty:) dirty=$kib; break ;;
  esac
done 2>/dev/null < /proc/meminfo || :
/bin/busybox sync
if [ "$dirty" -ge 16384 ] && [ "$dirty" -gt "$((cached / 2))" ]; then
  echo 1 2>/dev/null > /proc/sys/vm/drop_caches || :
fi
`;

/** Each successful run has a durable boundary, even when the next command reuses Linux. */
export async function withWorkspace(sdk, options, task, session) {
  const resumed = !!session?.current;
  if (options.saving && !resumed && bootOptions(options).memoryMiB < 256) {
    return { length: options.project.length, result: { exitCode: null, stdout: '', stderr: '' } };
  }
  const machine = session?.current ?? (await boot(sdk, options));
  const { vm, disk, store } = machine;
  if (session) {
    session.current = undefined;
    machine.lifecycle =
      !resumed && machine.restoreMs !== undefined
        ? { kernel: 'restored', restoreMs: machine.restoreMs }
        : { kernel: resumed ? 'resumed' : 'started' };
  }
  let result;
  function checkpoint() {
    const length = store.finish();
    if (result?.exitCode === 0 && options.compact) options.compact(store, result);
    return { result, length };
  }
  try {
    if (session && machine.baseline === undefined) {
      // The original disk seeds the shared working directory for user 1000.
      // Only adopt that directory, never a symlink or the user's files below it.
      const owner = await vm.exec(
        '/bin/busybox',
        [
          'sh',
          '-ec',
          'if [ -d /data/project ] && [ ! -L /data/project ] && ' +
            '[ "$(/bin/busybox stat -c %u:%g /data/project)" = 1000:1000 ]; then ' +
            '/bin/busybox chown -h 0:0 /data/project; fi',
        ],
        { user: 'root', signal: options.signal },
      );
      if (owner.exitCode !== 0) throw new Error('Cannot prepare the shared working directory');
      machine.baseline = await guestProcesses(vm, options.signal);
    }
    result = await task(vm, session ? machine : undefined);
    let reusable = false;
    if (session) {
      const lifecycle = machine.lifecycle;
      if (result.exitCode !== 0) lifecycle.release = 'exit';
      else if (machine.baseline === null) lifecycle.release = 'baseline';
      else {
        const current = await guestProcesses(vm, options.signal, machine.installers);
        if (current === null) lifecycle.release = 'probe';
        else if (current !== machine.baseline) lifecycle.release = 'processes';
        else reusable = true;
      }
      result.lifecycle = lifecycle;
    }
    // Linux must write its file pages before CowDisk drains pending saves. vm.sync()
    // requests a second guest sync and can time out waiting for a new block flush.
    options.report?.('checkpoint');
    const syncOptions = { user: 'root', signal: options.signal };
    // The snapshot already has a durable copy of clean file pages on disk.
    // Reclaim those pages before copying RAM, leaving live interpreter heaps intact.
    const syncScript = options.saving
      ? '/bin/busybox sync; echo 1 2>/dev/null > /proc/sys/vm/drop_caches || :'
      : syncResident;
    const sync = reusable
      ? await vm.exec('/bin/sh', ['-ec', syncScript], syncOptions)
      : await vm.exec('sync', [], syncOptions);
    if (sync.exitCode !== 0) throw new Error('Workspace sync failed');
    await disk.flush();
    options.signal.throwIfAborted();
    if (result?.exitCode === 0 && machine.hotspots) {
      const hints = machine.hotspots();
      if (hints) result.hotspots = hints;
    }
    if (reusable && disk.persistent && !disk.stats.saveErrors) {
      if (options.saving) {
        await saveWorkspace(sdk, machine, options);
        if (disk.stats.saveErrors) throw new Error('Workspace storage failure');
      }
      const saved = checkpoint();
      if (!options.saving && machine.installers?.size && machine.savedLength !== saved.length)
        machine.lifecycle.needsSnapshot = true;
      // CowDisk's speculative reads can retain whole native read ranges through subarrays.
      // Only drop clean read-ahead after both sync barriers. Dirty blocks stay with the disk.
      disk.ahead?.clear();
      session.current = machine;
      return { ...saved, reusable: true };
    }
  } finally {
    if (!session?.current) {
      await vm.stop();
      await vm.exited;
    }
  }
  if (!disk.persistent || disk.stats.saveErrors) throw new Error('Workspace storage failure');
  return checkpoint();
}
