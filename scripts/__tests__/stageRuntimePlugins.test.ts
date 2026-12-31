import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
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
import inputs from '../runtimePlugins/inputs.json';
import { prepareRuntimeBuild } from '../runtimePlugins/prepare';
import { stageRuntime } from '../runtimePlugins/stage';
import { verifyRuntimePackage } from '../verifyRuntimePackage';

jest.mock('node:child_process', () => ({ execFileSync: jest.fn() }));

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
      delete process.env.EAS_BUILD_PROFILE;
      expect(withWorkspaceRunner({}).mods).toBeUndefined();
      process.env.EAS_BUILD_PROFILE = 'development';
      const missing = withWorkspaceRunner({}).mods;
      await expect(missing.android.dangerous({ modRequest })).rejects.toThrow(
        'CHERRY_RUNTIME_CHANNEL',
      );
      await expect(missing.ios.infoPlist({ modRequest, modResults: {} })).rejects.toThrow(
        'CHERRY_RUNTIME_CHANNEL',
      );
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

  describe('native package verification', () => {
    function mockArchive(entries: Map<string, Buffer>) {
      jest
        .mocked(execFileSync)
        .mockReset()
        .mockImplementation((command, args, options) => {
          if (!Array.isArray(args)) throw new Error('Missing archive path');
          if (command === '/usr/bin/plutil') return String(options?.input);
          if (args[0] === '-Z1') return [...entries.keys()].join('\n');
          const bytes = entries.get(args[2]);
          if (!bytes) throw new Error('Missing entry ' + args[2]);
          return Buffer.from(bytes);
        });
    }

    it.each([
      ['apk', ''],
      ['aab', 'base/'],
      ['ipa', 'Payload/Cherry.app/'],
    ])('requires the signed base without tool archives in %s', (ext, root) => {
      const channel = stage(linux, node, python);
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        CHERRY_RUNTIME_CHANNEL: JSON.stringify(channel),
        CHERRY_RUNTIME_ASSETS: output,
      };
      const entries = new Map<string, Buffer>();
      const ios = ext === 'ipa';
      const folder = (ios ? root : root + 'assets/') + bundleName + '/';
      const app = join(input, 'app');
      const bundle = stageWorkspaceBase(channel, output, app);
      const pins = JSON.stringify({ ...channel, bundle });
      const metadata = root + (ios ? 'Info.plist' : 'assets/workspace-runner.json');
      const data = (value: string) =>
        Buffer.from(ios ? JSON.stringify({ CherryWorkspaceRunner: value }) : value);
      entries.set(metadata, data(pins));
      for (const digest of bundle.digests)
        entries.set(folder + digest, readFileSync(join(app, bundleName, digest)));
      mockArchive(entries);
      const verify = () => verifyRuntimePackage('test.' + ext, env);
      if (!ios) {
        const lib = 'lib/arm64-v8a/libjavet-v8-android.v.6.0.5.so';
        expect(verify).toThrow('arm64');
        entries.set('workspaceengine/' + lib, Buffer.from('split'));
        expect(verify).toThrow('arm64');
        entries.set(root + lib, Buffer.from('base'));
        expect(verify).toThrow('arm64');
        entries.delete('workspaceengine/' + lib);
        entries.set('workspaceengine/manifest/AndroidManifest.xml', Buffer.from('manifest'));
        expect(verify).toThrow('base module');
        entries.delete('workspaceengine/manifest/AndroidManifest.xml');
      }
      verify();
      entries.set(metadata, data(JSON.stringify(channel)));
      expect(verify).toThrow('channel mismatch');
      entries.set(metadata, data(pins));
      entries.set(folder + 'node.apk', Buffer.from('node.apk'));
      expect(verify).toThrow('resource count');
      entries.delete(folder + 'node.apk');
      const host = folder + channel.hosts[0]!;
      entries.set(host, Buffer.from('host.JS'));
      expect(verify).toThrow('resource mismatch');
      entries.delete(host);
      expect(verify).toThrow('resource count');
    });
  });

  describe('native runner preparation', () => {
    const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
    const pin = sha('approved inputs');
    let host: string;
    let recipe: typeof linux;
    let temporary: string;
    const prepare = () => prepareRuntimeBuild(input, pin, temporary);

    beforeEach(() => {
      host = 'synthetic runtime A';
      recipe = linux;
      temporary = join(input, 'jobs');
      mkdirSync(temporary);
      writeFileSync(join(input, pin + '.tar'), 'approved inputs');
      // No bundler, native compiler or network. Exercise the exact file boundary of both subprocesses.
      jest
        .mocked(execFileSync)
        .mockReset()
        .mockImplementation((command, args) => {
          if (!Array.isArray(args)) throw new Error('Missing arguments');
          if (command === '/usr/bin/tar') {
            const payload = args.at(-1);
            const directory = join(payload, 'input');
            mkdirSync(directory);
            writeFileSync(
              join(directory, 'recipe.json'),
              JSON.stringify({ tag: 'cherry-runtime', releases: [recipe, node] }),
            );
            for (const name of [linux.rootfs, ...node.packages])
              writeFileSync(join(directory, name), name);
            if (existsSync(output)) cpSync(output, join(payload, 'retained'), { recursive: true });
          } else {
            expect(command).toBe(process.execPath);
            expect(args[1]).toMatch(/scripts\/bundleRuntimeHost\.mjs$/);
            const directory = args.at(-1);
            writeFileSync(join(directory, linux.host), host, { flag: 'wx' });
            writeFileSync(join(directory, linux.kernel), 'synthetic kernel', { flag: 'wx' });
          }
          return Buffer.alloc(0);
        });
    });

    it('binds both platforms to the generated bytes, with stable retries and a fresh tag after guest edits', async () => {
      const first = await prepare();
      const retry = await prepare();
      expect(retry.channel).toEqual(first.channel);
      expect(retry.assets).not.toBe(first.assets);
      host = 'synthetic runtime B';
      const { channel, assets, catalog } = await prepare();
      expect(catalog.tag).not.toBe(first.catalog.tag);
      const attachments = join(assets, catalog.tag);
      const bytes = readFileSync(join(attachments, 'catalog.json'));
      expect(catalog).toMatchObject({ sha256: sha(bytes), bytes: bytes.length });
      const release = JSON.parse(bytes.toString()).releases[0];
      expect(release.host).toEqual({
        name: 'host.js',
        bytes: host.length,
        sha256: sha(host),
        tag: catalog.tag,
      });
      expect(release.kernel.sha256).toBe(sha('synthetic kernel'));
      expect(channel.hosts).toEqual([sha(host)]);
      expect(JSON.parse(readFileSync(join(assets, 'workspace-runner.json'), 'utf8'))).toEqual(
        channel,
      );
      expect(readdirSync(attachments).sort()).toEqual(
        ['catalog.json', linux.host, linux.kernel, ...node.packages, linux.rootfs].sort(),
      );
      const bundle = stageWorkspaceBase(channel, assets, join(input, 'ios'));
      expect(bundle.digests).toContain(sha(host));
      expect(bundle.digests).not.toContain(sha('node.apk'));
      expect(readdirSync(join(assets, '..'))).toEqual(['assets']);
    });

    it('keeps approved older projects readable and rejects damaged or incompatible history', async () => {
      const previous = stage(linux, node);
      const { channel, assets, catalog } = await prepare();
      expect(channel.catalogs).toEqual([catalog, ...previous.catalogs]);
      expect(channel.hosts).toEqual([sha(host), ...previous.hosts]);
      expect(stageWorkspaceBase(channel, assets, join(input, 'ios')).digests).toContain(
        previous.hosts[0],
      );
      recipe = { ...linux, kernelAbi: 8 };
      await expect(prepare()).rejects.toThrow('incompatible');
      writeFileSync(join(output, 'plugins-1', 'host.js'), 'damaged');
      await expect(prepare()).rejects.toThrow('integrity');
      expect(readdirSync(temporary)).toHaveLength(1);
    });

    it('rejects missing, unapproved and altered inputs before extraction or execution', async () => {
      await expect(prepareRuntimeBuild(input, '', temporary)).rejects.toThrow('SHA256');
      await expect(prepareRuntimeBuild(input, sha('absent'), temporary)).rejects.toThrow();
      writeFileSync(join(input, pin + '.tar'), 'tampered');
      await expect(prepare()).rejects.toThrow('integrity');
      expect(execFileSync).not.toHaveBeenCalled();
      expect(readdirSync(temporary)).toEqual([]);
    });

    it('never signs a recipe that bypasses the generated host or a partially failed producer', async () => {
      recipe = { ...linux, host: linux.rootfs };
      await expect(prepare()).rejects.toThrow('generated Linux');
      jest.mocked(execFileSync).mockImplementationOnce(() => {
        throw new Error('archive failure');
      });
      await expect(prepare()).rejects.toThrow('archive failure');
      expect(readdirSync(temporary)).toEqual([]);
    });
  });

  describe('repository-pinned runner inputs', () => {
    const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
    const run = jest.mocked(execFileSync);
    const prepare = () => prepareRuntimeBuild(input, undefined, input);
    const downloads: string[] = [];

    beforeEach(() => {
      downloads.length = 0;
      for (const pin of [inputs.rootfs, ...Object.values(inputs.tools)]) {
        jest.replaceProperty(pin, 'sha256', sha(pin.url));
        jest.replaceProperty(pin, 'bytes', pin.url.length);
      }
      jest.replaceProperty(inputs, 'kernelSha256', sha('kernel'));
      run.mockReset().mockImplementation((command, args) => {
        if (!Array.isArray(args)) throw new Error('Missing arguments');
        if (command === '/usr/bin/curl') {
          const url = args.at(-1);
          downloads.push(url);
          return Buffer.from(url);
        }
        if (command === '/usr/bin/tar') {
          const to = args[args.indexOf('-C') + 1];
          if (to.endsWith('/unkernel')) {
            mkdirSync(join(to, 'dist'));
            writeFileSync(join(to, 'dist', 'unkernel.wasm'), 'kernel');
          }
        } else {
          expect(command).toBe(process.execPath);
          writeFileSync(join(args.at(-1), 'host.js'), 'host');
          writeFileSync(join(args.at(-1), 'kernel.wasm'), 'kernel');
        }
        return Buffer.alloc(0);
      });
    });
    afterEach(() => {
      jest.restoreAllMocks();
      run.mockReset();
    });

    it('produces a shared base from an empty cache and never fetches optional tools on the runner', async () => {
      const { assets, channel, catalog } = await prepare();
      expect(downloads).toEqual([
        inputs.rootfs.url,
        ...Object.values(inputs.tools).map((tool) => tool.url),
      ]);
      const files = join(assets, catalog.tag);
      expect(readdirSync(files).sort()).toEqual([
        'alpine.erofs',
        'catalog.json',
        'host.js',
        'kernel.wasm',
      ]);
      const { releases } = JSON.parse(readFileSync(join(files, 'catalog.json'), 'utf8'));
      expect(releases.map((release: { id: string }) => release.id)).toEqual([
        'linux',
        'node',
        'python',
      ]);
      expect(releases[1].packages).toHaveLength(22);
      expect(releases[2].packages).toHaveLength(28);
      expect(releases[1].packages).toContainEqual(
        expect.objectContaining({
          tag: 'alpine-v3.24-community',
          name: expect.stringMatching(/^npm-/),
        }),
      );
      expect(stageWorkspaceBase(channel, assets, join(input, 'app')).digests).toHaveLength(4);
      downloads.length = 0;
      expect((await prepare()).channel).toEqual(channel);
      expect(downloads).toEqual([]);
      writeFileSync(join(input, 'objects', inputs.rootfs.sha256), 'damaged');
      expect((await prepare()).channel).toEqual(channel);
      expect(downloads).toEqual([inputs.rootfs.url]);
    });

    it('rejects damaged downloads and a mismatched kernel before host production', async () => {
      run.mockReturnValueOnce(Buffer.from('wrong'));
      await expect(prepare()).rejects.toThrow('integrity');
      expect(readdirSync(join(input, 'objects'))).toEqual([]);
      jest.replaceProperty(inputs, 'kernelSha256', sha('other'));
      await expect(prepare()).rejects.toThrow('kernel integrity');
      expect(run.mock.calls.some(([cmd]) => cmd === process.execPath)).toBe(false);
    });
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
