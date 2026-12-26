import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import inputs from './inputs.json';

function sha256(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}

// Check the exact bytes copied into the private job directory, including on a cache hit.
function readInput(cache: string, pin: typeof inputs.rootfs) {
  const path = join(cache, pin.sha256);
  const valid = (data: Buffer) => data.length === pin.bytes && sha256(data) === pin.sha256;
  if (existsSync(path)) {
    const data = readFileSync(path);
    if (valid(data)) return data;
  }
  const data = execFileSync(
    '/usr/bin/curl',
    [
      '--disable',
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--retry',
      '3',
      '--connect-timeout',
      '15',
      '--max-time',
      '180',
      '--max-filesize',
      String(pin.bytes),
      pin.url,
    ],
    { maxBuffer: pin.bytes },
  );
  if (!valid(data)) throw new Error('Workspace input integrity failure for ' + pin.url);
  const pending = mkdtempSync(join(cache, 'pending-'));
  try {
    const file = join(pending, 'download');
    writeFileSync(file, data);
    renameSync(file, path);
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
  return data;
}

/** The Mac runner downloads only pinned producer inputs. Optional tools go in the catalog. */
export function fetchRuntimeInputs(cache: string, payload: string) {
  const objects = join(cache, 'objects');
  mkdirSync(objects, { recursive: true });
  const input = join(payload, 'input');
  mkdirSync(input);
  writeFileSync(join(input, 'alpine.erofs'), readInput(objects, inputs.rootfs));
  for (const [name, pin] of Object.entries(inputs.tools)) {
    const directory = join(payload, 'tools', name);
    mkdirSync(directory, { recursive: true });
    const source = readInput(objects, pin);
    execFileSync('/usr/bin/tar', ['-xzf', '-', '-C', directory, '--strip-components', '1'], {
      input: source,
    });
  }
  const kernel = readFileSync(join(payload, 'tools', 'unkernel', 'dist', 'unkernel.wasm'));
  if (sha256(kernel) !== inputs.kernelSha256) throw new Error('Workspace kernel integrity failure');
  const releases = inputs.recipe.releases.map((release) =>
    release.packages ? { ...release, packages: [...inputs.shared, ...release.packages] } : release,
  );
  writeFileSync(join(input, 'recipe.json'), JSON.stringify({ ...inputs.recipe, releases }));
  return sha256(JSON.stringify(inputs));
}
