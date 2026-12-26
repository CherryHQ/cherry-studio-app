import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import withWorkspaceRunner from '../../plugins/withWorkspaceRunner';
import { stageWorkspaceBase, bundleName } from '../../plugins/withWorkspaceRunner/base';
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
  it('puts identical base files and pins into the Android base module and iOS resource bundle', async () => {
    const original = process.env;
    try {
      const channel = stage(linux, node, python);
      process.env = {
        ...original,
        CHERRY_RUNTIME_CHANNEL: JSON.stringify(channel),
        CHERRY_RUNTIME_ASSETS: 'channel',
      };
      const { android, ios } = withWorkspaceRunner({}).mods;
      const modRequest = { projectRoot: input, platformProjectRoot: input, projectName: 'Cherry' };
      await android.dangerous({ modRequest });
      const plist = await ios.infoPlist({ modRequest, modResults: {} });
      const assets = join(input, 'app/src/main/assets');
      const json = readFileSync(join(assets, 'workspace-runner.json'), 'utf8');
      expect(json).toBe(plist.modResults.CherryWorkspaceRunner);
      const { bundle } = JSON.parse(json);
      expect(bundle.digests).toHaveLength(4);
      for (const folder of [join(assets, bundleName), join(input, 'Cherry', bundleName)]) {
        expect(readdirSync(folder).sort()).toEqual([...bundle.digests].sort());
        for (const digest of bundle.digests)
          expect(
            createHash('sha256')
              .update(readFileSync(join(folder, digest)))
              .digest('hex'),
          ).toBe(digest);
      }
      delete process.env.CHERRY_RUNTIME_ASSETS;
      await expect(android.dangerous({ modRequest })).rejects.toThrow('Missing');
      delete process.env.CHERRY_RUNTIME_CHANNEL;
      expect(withWorkspaceRunner({}).mods).toBeUndefined();
    } finally {
      process.env = original;
    }
  });

  it('embeds authenticated bases and both catalogs, sharing identical binaries and excluding tool packages', () => {
    const previous = stage(linux, node);
    const next = join(input, 'new-channel');
    writeFileSync(
      join(input, 'recipe.json'),
      JSON.stringify({ tag: 'plugins-2', releases: [{ ...linux, version: '2' }] }),
    );
    const current = stageRuntime(input, next);
    const combined = { ...current, catalogs: [...current.catalogs, ...previous.catalogs] };
    const project = join(input, 'ios');
    const folder = join(project, bundleName);
    // Keep both approved releases under the same build input directory.
    renameSync(join(next, 'plugins-2'), join(output, 'plugins-2'));
    const bundle = stageWorkspaceBase(combined, output, project);
    expect(bundle.version).toBe('2');
    expect(bundle.digests).toHaveLength(5);
    expect(readdirSync(folder).sort()).toEqual([...bundle.digests].sort());
    const script = previous.hosts[0]!;
    expect(readFileSync(join(folder, script), 'utf8')).toBe('host.js');
    expect(bundle.digests).toContain(previous.catalogs[0]!.sha256);
    stageWorkspaceBase(current, output, project);
    expect(readdirSync(folder)).toHaveLength(4);
    writeFileSync(join(output, 'plugins-2', 'host.js'), 'host.JS');
    expect(() => stageWorkspaceBase(current, output, project)).toThrow('integrity');
    expect(() => stageWorkspaceBase({ ...current, hosts: [] }, output, project)).toThrow(
      'Incompatible',
    );
    expect(() => stageWorkspaceBase(current, '', project)).toThrow('Missing');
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
