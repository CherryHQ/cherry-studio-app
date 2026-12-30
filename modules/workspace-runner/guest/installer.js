// Only the named-package shortcuts use these workers. Load the bundled CLI before
// accepting the first request. An incompatible tool can still use its normal CLI.
const npm = String.raw`
const fs = require('node:fs')
const modules = require('node:module')
const cli = fs.realpathSync(process.argv[1])
if (cli !== '/usr/lib/node_modules/npm/bin/npm-cli.js') process.exit(1)
modules.enableCompileCache?.()
const load = modules.createRequire(cli)
if (!load('../package.json').version.startsWith('11.')) process.exit(1)
load('graceful-fs').gracefulify(fs)
const Npm = load('../lib/npm.js')
const { cache } = load('@npmcli/agent')
if (!cache?.agent?.values || !cache.clear || !Npm.prototype.unload) process.exit(1)
const env = { ...process.env }

async function serve() {
  const lines = require('node:readline').createInterface({ input: process.stdin })
  process.stdout.write('R')
  for await (const line of lines) {
    const [mark, argv] = JSON.parse(line)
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
    process.stderr.write(mark)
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
    mark, argv = json.loads(line)
    pid = os.fork()
    if not pid:
        os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
        sys.argv = ["pip", *argv]
        runpy.run_module("pip", run_name="__main__", alter_sys=True)
        sys.exit(0)
    status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
    sys.stderr.write(mark)
    sys.stdout.write("\n" + str(status) + mark)
    if status:
        break
`;

async function readOutput(reader, mark, limit) {
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  while (!text.endsWith(mark)) {
    const { done, value } = await reader.read();
    if (done) throw new Error('Installer stopped before completing the request');
    bytes += value.byteLength;
    if (bytes > limit + mark.length) throw new Error('Installer output is too large');
    text += decoder.decode(value, { stream: true });
  }
  return text.slice(0, -mark.length);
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

async function start(vm, key, job, options) {
  const started = Date.now();
  // Resolve npm through the same PATH as a normal command. The bootstrap only
  // loads npm internals for the Alpine CLI, never a user's replacement.
  const { manager, folderKey } = job;
  const stamp = await toolStamp(vm, manager, options);
  // Avoid tiering up short-lived npm initialization code on an emulated CPU.
  // The flags apply to this interpreter only, never to project scripts.
  const [program, ...args] =
    manager === 'npm'
      ? [
          '/bin/sh',
          '-ec',
          'exec node --max-opt=0 --single-threaded -e "$1" "$(command -v npm)"',
          'sh',
          npm,
        ]
      : ['python3', '-I', '-u', '-c', pip];
  const child = await vm.spawn(program, args, { ...options, pty: false });
  const input = child.stdin.getWriter();
  const out = child.stdout.getReader();
  const err = child.stderr.getReader();
  const abort = () => child.kill('SIGKILL');
  return {
    key,
    folderKey,
    stamp,
    pid: child.pid,
    async stop() {
      await Promise.all([input.close(), out.cancel(), err.cancel()]);
      await child.ended;
    },
    async execute(argv, signal, limit, first, lifecycle) {
      signal.throwIfAborted();
      signal.addEventListener('abort', abort);
      try {
        if (first) {
          const ready = await out.read();
          signal.throwIfAborted();
          if (ready.done || new TextDecoder().decode(ready.value) !== 'R') {
            await child.close();
            return;
          }
          if (lifecycle) lifecycle.readyMs = Date.now() - started;
        }
        // Both pipes carry arbitrary package output. A fresh delimiter separates
        // each response and its status, even across partial reads and newlines.
        const mark = '\0' + crypto.getRandomValues(new Uint32Array(4)).join('-') + '\0';
        await input.write(JSON.stringify([mark, argv]) + '\n');
        const [frame, stderr] = await Promise.all([
          readOutput(out, mark, limit + 5),
          readOutput(err, mark, limit),
        ]);
        signal.throwIfAborted();
        const match = /\n(-?\d{1,3})$/.exec(frame);
        if (!match) throw new Error('Invalid installer response');
        const code = Number(match[1]);
        return { stdout: frame.slice(0, match.index), stderr, exitCode: code < 0 ? null : code };
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
  };
}

// The workspace writer already serializes operations. Retain one worker, never
// its request, its handles or its cancellation signal. Shells can replace tooling.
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
          '--index-url',
          registry,
          '--',
          ...packages,
        ];
  if (machine && vm.spawn) {
    const key = JSON.stringify([manager, folderKey, registry]);
    const previous = machine.installer;
    const first =
      previous?.key !== key ||
      (previous.checkTools &&
        (!previous.stamp || previous.stamp !== (await toolStamp(vm, manager, options))));
    if (first) {
      await previous?.stop();
      machine.installer = await start(vm, key, job, options);
    }
    machine.installer.checkTools = false;
    if (machine.lifecycle) machine.lifecycle.installer = first ? 'started' : 'reused';
    const result = await machine.installer.execute(
      args,
      options.signal,
      options.maxBuffer,
      first,
      machine.lifecycle,
    );
    if (result) return result;
    // No request was sent. Never fall back after dispatch, even on a broken pipe.
    machine.installer = undefined;
    if (machine.lifecycle) machine.lifecycle.installer = 'cli';
    options.signal.throwIfAborted();
  }
  return manager === 'npm'
    ? vm.exec('npm', args, options)
    : vm.exec('python3', ['-m', 'pip', ...args], options);
}
