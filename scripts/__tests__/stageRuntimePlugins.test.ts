import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { stageRuntime } from '../runtimePlugins/stage';

const base = { id: 'linux', version: '1' };
const metadata = {
  publisher: 'Example',
  license: 'MIT',
  extraDiskBytes: null,
  checks: [['uname', '-m']],
};
const linux = {
  ...base,
  ...metadata,
  kind: 'linux',
  libc: 'musl',
  protocol: 1,
  kernelAbi: 7,
  architecture: 'aarch64',
  host: 'host.js',
  kernel: 'kernel.wasm',
  rootfs: 'root.erofs',
};
const node = {
  ...metadata,
  kind: 'tool',
  id: 'node',
  version: '2',
  requires: [base],
  packages: ['lib.apk', 'node.apk'],
};
const python = { ...node, id: 'python', packages: ['lib.apk', 'python.apk'] };

describe('runtime plugin channel', () => {
  let input: string;
  let output: string;
  function stage(...releases: unknown[]) {
    writeFileSync(join(input, 'recipe.json'), JSON.stringify({ tag: 'plugins-1', releases }));
    return stageRuntime(input, output);
  }
  beforeEach(() => {
    input = mkdtempSync(join(tmpdir(), 'cherry-runtime-'));
    output = join(input, 'channel');
    for (const file of [
      linux.host,
      linux.kernel,
      linux.rootfs,
      ...node.packages,
      ...python.packages,
    ])
      writeFileSync(join(input, file), file);
  });
  afterEach(() => rmSync(input, { recursive: true, force: true }));

  it('pins the bytes actually staged, shares packages, and keeps build metadata out of the release', () => {
    const channel = stage(linux, node, python);
    const dir = join(output, 'plugins-1');
    expect(readdirSync(dir).sort()).toEqual([
      'catalog.json',
      'host.js',
      'kernel.wasm',
      'lib.apk',
      'node.apk',
      'python.apk',
      'root.erofs',
    ]);
    const manifest = readFileSync(join(dir, 'catalog.json'));
    expect(channel.catalogs).toEqual([
      {
        name: 'catalog.json',
        tag: 'plugins-1',
        bytes: manifest.length,
        sha256: createHash('sha256').update(manifest).digest('hex'),
      },
    ]);
    expect(channel.hosts).toEqual([createHash('sha256').update('host.js').digest('hex')]);
    expect(JSON.parse(readFileSync(join(output, 'workspace-runner.json'), 'utf8'))).toEqual(
      channel,
    );
    expect(() => stage(linux)).toThrow();
    expect(readFileSync(join(dir, 'catalog.json'))).toEqual(manifest);
  });
  it('rejects an unusable dependency and leaves no partial release', () => {
    expect(() => stage(linux, { ...node, requires: [{ ...base, version: 'missing' }] })).toThrow(
      'missing',
    );
    expect(readdirSync(output)).toEqual([]);
  });
  it('rejects paths, reserved names, links and external package sources', () => {
    symlinkSync(join(input, 'host.js'), join(input, 'link.js'));
    for (const host of ['../host.js', 'catalog.json', 'link.js'])
      expect(() => stage({ ...linux, host })).toThrow();
    expect(() => stage(linux, { ...node, packages: ['https://example.com/lib.apk'] })).toThrow();
    expect(existsSync(join(output, 'workspace-runner.json'))).toBe(false);
  });
});
