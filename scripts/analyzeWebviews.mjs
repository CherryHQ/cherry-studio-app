import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

import { WEBVIEW_TARGETS } from './webviewBuildCache.mjs';

const { values } = parseArgs({ options: { devtools: { type: 'boolean' } } });
const mode = values.devtools ? 'full' : 'report';
let total = 0;
let compressed = 0;

for (const name of Object.keys(WEBVIEW_TARGETS)) {
  const root = resolve(import.meta.dirname, '../packages', name);
  const { build } = createRequire(join(root, 'package.json'))('vite');
  const { output } = await build({
    root,
    logLevel: 'warn',
    build: {
      write: false,
      rolldownOptions: { cwd: root, devtools: { mode } },
    },
  });

  const logs = join(root, 'node_modules/.rolldown');
  const report = values.devtools ? logs : join(logs, 'report/dist/entry.md');
  console.log(`\n${name}  ${relative(process.cwd(), report)}`);
  // The inline plugins replace the chunks after Rolldown measures them.
  for (const asset of output) {
    const content = asset.type === 'chunk' ? asset.code : asset.source;
    const bytes = Buffer.byteLength(content);
    const gzip = gzipSync(content).byteLength;
    total += bytes;
    compressed += gzip;
    console.log(`  ${asset.fileName}  ${bytes} bytes  ${gzip} gzip bytes`);
  }
}

console.log(`\nTotal  ${total} bytes  ${compressed} gzip bytes`);
