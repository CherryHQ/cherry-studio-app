import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const [toolPath, recipePath] = process.argv.slice(2);
if (!toolPath || !recipePath) throw new Error('Expected extracted tool and recipe directories');
const tools = resolve(toolPath);
const sdk = join(tools, 'unkernel/dist');
const guest = resolve(import.meta.dirname, '../modules/workspace-runner/guest');
const { bundledBoot, loadKernelModule, bundledKernelUrl } = await import(
  pathToFileURL(join(sdk, 'node.mjs')).href
);
const { datadisk } = bundledBoot(await loadKernelModule(bundledKernelUrl));

// Keep the producer-only SDK, generated seed and build tools outside the app dependency graph.
const work = mkdtempSync(join(tmpdir(), 'cherry-workspace-'));
try {
  // The pinned SDK uses these helpers to send its sparse snapshot to a worker.
  // Expose them from the same module instance as createKernel (the page map
  // lives in a WeakMap). Never modify the verified inputs in the producer cache.
  const bundled = join(work, 'sdk');
  cpSync(sdk, bundled, { recursive: true });
  appendFileSync(
    join(bundled, '_chunks/core.mjs'),
    '\nexport { sentSnapshot, receivedSnapshot };\n',
  );
  appendFileSync(
    join(bundled, 'web.mjs'),
    '\nexport { sentSnapshot, receivedSnapshot } from "./_chunks/core.mjs";\n',
  );
  writeFileSync(join(work, 'disk.bin'), gunzipSync(datadisk));
  writeFileSync(
    join(work, 'entry.mjs'),
    [
      "import * as sdk from './sdk/web.mjs';",
      'import {installWorkspaceHost} from ' + JSON.stringify(join(guest, 'host.js')) + ';',
      "import seed from './disk.bin';",
      'installWorkspaceHost(sdk,()=>seed);',
    ].join('\n'),
  );
  execFileSync(
    join(tools, 'esbuild/bin/esbuild'),
    [
      'entry.mjs',
      '--loader:.bin=binary',
      '--bundle',
      '--minify',
      '--format=iife',
      '--platform=browser',
      '--target=es2022',
      '--define:import.meta.url="file:///bundled/web.mjs"',
      '--outfile=bundle.js',
    ],
    { cwd: work, stdio: 'inherit' },
  );
  const source = [
    join(guest, 'environment.js'),
    join(tools, 'fast-text-encoding/text.min.js'),
    join(guest, 'decoding.js'),
    join(tools, 'web-streams-polyfill/dist/polyfill.js'),
    join(work, 'bundle.js'),
  ]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n;\n');
  execFileSync(process.execPath, ['--check'], { input: source });
  mkdirSync(recipePath, { recursive: true });
  writeFileSync(join(recipePath, 'host.js'), source, { flag: 'wx' });
  copyFileSync(
    join(sdk, 'unkernel.wasm'),
    join(recipePath, 'kernel.wasm'),
    constants.COPYFILE_EXCL,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
