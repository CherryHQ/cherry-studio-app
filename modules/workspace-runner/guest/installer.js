// Only the named-package shortcuts use these workers. Load the bundled CLI before
// accepting the first request. An incompatible tool can still use its normal CLI.
const npm = String.raw`
const fs = require('node:fs')
const modules = require('node:module')
const cli = fs.realpathSync(process.argv[1])
if (cli !== '/usr/lib/node_modules/npm/bin/npm-cli.js') process.exit(1)
// The resident worker and its snapshot retain the loaded modules. Generating
// a second cache under /tmp costs CPU on first use and disappears on reboot.
const load = modules.createRequire(cli)
if (!load('../package.json').version.startsWith('11.')) process.exit(1)
load('graceful-fs').gracefulify(fs)
const Npm = load('../lib/npm.js')
const { cache } = load('@npmcli/agent')
if (!cache?.agent?.values || !cache.clear || !Npm.prototype.unload) process.exit(1)
// npm loads its install command and the dependency tree lazily on first exec.
load('../lib/commands/install.js')
load('@npmcli/arborist')
const env = { ...process.env }

async function serve() {
  const lines = require('node:readline').createInterface({ input: process.stdin })
  process.stdout.write('R')
  for await (const line of lines) {
    const [mark, argv, pythonPath] = JSON.parse(line)
    if (!argv) { process.stdout.write(mark); continue }
    process.env.PYTHONPATH = pythonPath
    const command = new Npm({ argv })
    let status = 0
    try {
      const request = await command.load()
      if (request.command !== 'install') throw Error('Invalid npm operation')
      await command.exec(request.command, request.args)
      status = process.exitCode || 0
    } catch (error) {
      console.error(error.message)
      status = Number.isInteger(error.exitCode) && error.exitCode > 0 ? error.exitCode : 1
    } finally {
      command.unload()
      for (const agent of cache.agent.values()) agent.destroy()
      cache.clear()
      for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name]
      Object.assign(process.env, env)
    }
    if (fs.fstatSync(2).size > 131072) process.exit(1)
    const error = fs.readFileSync('/proc/self/fd/2')
    fs.ftruncateSync(2, 0)
    process.stdout.write(mark)
    process.stdout.write(error)
    process.stdout.write('\n' + status + mark)
    if (status) break
  }
}
serve().then(() => process.exit(0), () => process.exit(1))
`;

// The single-threaded parent never calls pip.main or imports the installed project.
// Each child gets normal CLI teardown and cannot mutate the next child's globals.
const pip = String.raw`
import json, os, runpy, sys, threading
# Import the common code once. Only the child constructs a configured command.
import pip._internal.commands.install
if threading.active_count() != 1:
    sys.exit(1)
sys.stdout.write("R")
for line in sys.stdin:
    mark, argv, python_path = json.loads(line)
    if argv is None:
        sys.stdout.write(mark)
        continue
    pid = os.fork()
    if not pid:
        os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
        os.environ["PYTHONPATH"] = python_path
        sys.argv = ["pip", *argv]
        runpy.run_module("pip", run_name="__main__", alter_sys=True)
        sys.exit(0)
    status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
    if os.fstat(2).st_size > 131072:
        sys.exit(1)
    sys.stdout.write(mark)
    with open('/proc/self/fd/2', 'rb') as errors:
        sys.stdout.buffer.write(errors.read())
    os.ftruncate(2, 0)
    sys.stdout.write("\n" + str(status) + mark)
    if status:
        break
`;

async function readOutput(reader, mark, limit, reply = false) {
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error('Installer stopped before completing the request');
    bytes += value.byteLength;
    if (bytes > limit + (reply ? 2 : 1) * mark.length)
      throw new Error('Installer output is too large');
    text += decoder.decode(value, { stream: true });
    if (text.endsWith(mark) && (!reply || text.indexOf(mark) < text.length - mark.length))
      return text.slice(0, -mark.length);
  }
}

// A root command can upgrade the tools behind a live interpreter. Recheck their
// entry points only when returning from user code, never on the command path.
async function toolStamp(vm, manager, options) {
  const files =
    manager === 'npm'
      ? '"$(command -v node)" "$(command -v npm)" /usr/lib/node_modules/npm/lib/npm.js'
      : '"$(command -v python3)" /usr/lib/python3.*/site-packages/pip/__main__.py /usr/lib/python3.*/site-packages/pip/_internal/commands/install.py';
  const stamp = await vm.exec(
    '/bin/busybox',
    [
      'sh',
      '-ec',
      '/bin/busybox stat -Lc "%d:%i" .; exec /bin/busybox stat -Lc "%d:%i:%s:%Y:%Z" ' + files,
    ],
    options,
  );
  return stamp.exitCode === 0 ? stamp.stdout : null;
}

function delimiter() {
  return '\0' + crypto.getRandomValues(new Uint32Array(4)).join('-') + '\0';
}

// A detachable terminal survives a restore. Keep stderr on a private, unlinked
// descriptor and frame it separately, so package diagnostics never become stdout.
function connect(child, state) {
  const out = child.output.getReader();
  return {
    state,
    async stop() {
      child.kill('SIGKILL');
      await out.cancel();
      await child.ended;
    },
    async ready(restored) {
      if (!restored) {
        const first = await out.read();
        return !first.done && new TextDecoder().decode(first.value) === 'R';
      }
      const mark = delimiter();
      await child.write(JSON.stringify([mark, null, null]) + '\n');
      return (await readOutput(out, mark, 0)) === '';
    },
    async execute(argv, options) {
      const { signal, maxBuffer: limit } = options;
      const abort = () => child.kill('SIGKILL');
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      try {
        const mark = delimiter();
        await child.write(JSON.stringify([mark, argv, options.env.PYTHONPATH]) + '\n');
        const frame = await readOutput(out, mark, 2 * limit + 5, true);
        signal.throwIfAborted();
        const boundary = frame.indexOf(mark);
        const match = /\n(-?\d{1,3})$/.exec(frame);
        if (!match || boundary < 0 || boundary + mark.length > match.index)
          throw new Error('Invalid installer response');
        const stdout = frame.slice(0, boundary);
        const stderr = frame.slice(boundary + mark.length, match.index);
        const encoder = new TextEncoder();
        if (encoder.encode(stdout).length > limit || encoder.encode(stderr).length > limit)
          throw new Error('Installer output is too large');
        const code = Number(match[1]);
        return { stdout, stderr, exitCode: code < 0 ? null : code };
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
  };
}

async function start(vm, manager, options) {
  const stamp = await toolStamp(vm, manager, options);
  if (!stamp) return;
  const command =
    manager === 'npm'
      ? 'exec node --max-opt=0 --single-threaded -e "$1" "$(command -v npm)"'
      : 'exec python3 -I -u -c "$1"';
  const child = await vm.spawn(
    '/bin/sh',
    [
      '-ec',
      'stty raw -echo; err=$(mktemp); exec 2>>"$err"; rm "$err"; ' + command,
      'sh',
      manager === 'npm' ? npm : pip,
    ],
    {
      cwd: '/data/project',
      user: 'root',
      env: { NODE_PATH: '/data/project/node_modules' },
      signal: options.signal,
      detachable: true,
    },
  );
  const worker = connect(child, { manager, stamp, pid: child.pid, id: child.sessionId });
  if (await worker.ready(false)) return worker;
  await child.close();
}

export async function reconnectInstallers(vm, states, terminals) {
  if (!states?.length || states.length !== terminals?.length) throw new Error('Missing installer');
  const workers = new Map();
  for (const state of states) {
    const terminal = terminals.find((t) => t.id === state.id && t.pid === state.pid);
    if (!terminal || workers.has(state.manager)) throw new Error('Invalid installer');
    const child = await vm.attach(terminal, { replay: false });
    const worker = connect(child, state);
    if (child.pid !== state.pid || !(await worker.ready(true))) throw new Error('Installer lost');
    state.checkTools = true;
    workers.set(state.manager, worker);
  }
  return workers;
}

export async function preloadInstaller(vm, machine, manager, signal) {
  if (manager !== 'npm' && manager !== 'pip') throw new Error('Invalid installer');
  machine.installers ??= new Map();
  if (machine.installers.has(manager)) return;
  const started = Date.now();
  const worker = await start(vm, manager, { cwd: '/data/project', user: 'root', signal });
  if (worker) {
    machine.installers.set(manager, worker);
    machine.lifecycle.readyMs = Date.now() - started;
  }
}

// Only unbound workers may accept a first request for any project. Never retain
// arguments, a project's handles or its cancellation signal across calls.
export async function runInstaller(vm, machine, job, root, options) {
  const { manager, registry, folderKey, packages } = job;
  if (manager !== 'npm' && manager !== 'pip') throw new Error('Invalid installer');
  const args =
    manager === 'npm'
      ? [
          'install',
          ...(folderKey ? ['--prefix', root] : []),
          '--registry',
          registry,
          '--no-audit',
          '--no-fund',
          '--',
          ...packages,
        ]
      : [
          '--isolated',
          '--disable-pip-version-check',
          'install',
          '--target',
          root + '/python',
          '--upgrade',
          // Let Python compile just the modules a project imports.
          '--no-compile',
          '--index-url',
          registry,
          '--',
          ...packages,
        ];
  if (machine && vm.spawn) {
    const started = Date.now();
    const workers = (machine.installers ??= new Map());
    let worker = workers.get(manager);
    const state = worker?.state;
    if (
      worker &&
      ((state.registry && (state.folderKey !== folderKey || state.registry !== registry)) ||
        (state.checkTools && state.stamp !== (await toolStamp(vm, manager, options))))
    ) {
      await worker.stop();
      workers.delete(manager);
      worker = undefined;
    }
    if (machine.lifecycle) machine.lifecycle.installer = worker ? 'reused' : 'started';
    if (!worker) worker = await start(vm, manager, options);
    if (worker) {
      if (!workers.has(manager) && machine.lifecycle)
        machine.lifecycle.readyMs = Date.now() - started;
      Object.assign(worker.state, { folderKey, registry, checkTools: false });
      workers.set(manager, worker);
      return worker.execute(args, options);
    }
    // Never fall back after dispatch, even on a broken pipe.
    if (machine.lifecycle) machine.lifecycle.installer = 'cli';
    options.signal.throwIfAborted();
  }
  return manager === 'npm'
    ? vm.exec('npm', args, options)
    : vm.exec('python3', ['-m', 'pip', ...args], options);
}
