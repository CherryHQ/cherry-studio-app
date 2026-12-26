import { execFileSync } from 'node:child_process';
import {
  constants,
  copyFileSync,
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
  writeFileSync(join(work, 'disk.bin'), gunzipSync(datadisk));
  writeFileSync(
    join(work, 'entry.mjs'),
    [
      'import * as sdk from ' + JSON.stringify(join(sdk, 'web.mjs')) + ';',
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
