import * as FileSystem from 'expo-file-system/legacy';

import { StorageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { hashLocalFile } from '@/backend/services/file/hash';
import {
  openWorkspaceFiles,
  openWorkspaceAttachments,
  recoverWorkspacePublication,
  publishWorkspaceCompaction,
} from '@/backend/services/file/workspace';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { FileEntrySchema } from '@/shared/data/types/file';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { createRuntimePlugins, createRuntimePluginsModule, type RuntimePluginEngine } from '..';
import { getRuntimeDevice } from '../device';
import { selectRegistry } from '../registries';
import { bundle, bundleUri, catalogPin, createDisk, directory, objectUri } from './_files';
import { base, linux, manifest, node, python, target } from './_fixtures';

jest.mock('@/backend/data/services/fileLibrary', () => ({
  fileLibraryService: { hasWorkspaceEntry: jest.fn(async () => false) },
}));
jest.mock('@/backend/services/file/workspace', () => ({
  openWorkspaceFiles: jest.fn(),
  openWorkspaceAttachments: jest.fn(),
  recoverWorkspacePublication: jest.fn(),
  publishWorkspaceCompaction: jest.fn(),
}));
jest.mock('../registries', () => ({ selectRegistry: jest.fn() }));
jest.mock('../device', () => ({ getRuntimeDevice: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({
  makeDirectoryAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(),
  deleteAsync: jest.fn(),
  moveAsync: jest.fn(),
  getInfoAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  writeAsStringAsync: jest.fn(),
  getFreeDiskStorageAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
}));
jest.mock('@/backend/services/file/hash', () => ({ hashLocalFile: jest.fn() }));

const signal = new AbortController().signal;
const catalog = catalogPin.sha256;
const selection = { catalog, plugins: [node] };

function setup(restore?: (hash: string) => Promise<void>) {
  const disk = createDisk();
  jest.mocked(FileSystem.getFreeDiskStorageAsync).mockResolvedValue(1_000);
  jest.mocked(FileSystem.writeAsStringAsync).mockImplementation(async (uri, text) => {
    disk.contents.set(uri, { bytes: text.length, text, digest: 'b'.repeat(64) });
  });
  const getRegion = jest.fn(async () => 'CN' as const);
  const prepare = jest.fn<
    ReturnType<RuntimePluginEngine['prepare']>,
    Parameters<RuntimePluginEngine['prepare']>
  >(async ({ systemImage }) => {
    disk.contents.set(systemImage, { bytes: 80, digest: 'c'.repeat(64) });
  });
  const probe = jest.fn<
    ReturnType<RuntimePluginEngine['probe']>,
    Parameters<RuntimePluginEngine['probe']>
  >(async ({ releases }) => releases.flatMap((plugin) => plugin.checks.map(() => 0)));
  const execute = jest.fn<
    ReturnType<RuntimePluginEngine['execute']>,
    Parameters<RuntimePluginEngine['execute']>
  >(async (_, job) => ({
    exitCode: 0,
    stdout: 'ok',
    stderr: '',
    ...(job.kind === 'run' && job.mount ? { changes: [] } : {}),
  }));
  const create = (
    fingerprint = 'engine-1',
    sharedLinux = true,
    projectFiles = false,
    verifiesImages = false,
    snapshots = false,
  ) =>
    createRuntimePlugins({
      directory,
      catalogs: [catalogPin],
      bundle: { ...bundle, restore },
      getRegion,
      engine: {
        prepare,
        probe,
        execute,
        target,
        fingerprint,
        sharedLinux,
        connections: sharedLinux,
        projectFiles,
        verifiesImages,
        snapshots,
      },
    });
  return { ...disk, getRegion, prepare, probe, execute, create, runtime: create() };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(openWorkspaceFiles)
    .mockResolvedValue({ entries: [], sources: [], publish: jest.fn() });
});

describe('Cherry project mount', () => {
  const job = { kind: 'run' as const, argv: ['process'] };
  const result = {
    stdout: 'saved',
    stderr: '',
    exitCode: 0,
    changes: [{ path: 'dist' }, { path: 'dist/x.bin', slot: 8, size: 4 }],
  };
  const publishedId = '02254af9-0c88-4358-a0cb-b1d192c79260';
  const tree = {
    entries: [{ path: 'src' }, { path: 'src/main.py', size: 32, revision: 10 }],
    sources: ['', 'file:///private/input'],
    publish: jest.fn(async () => [
      FileEntrySchema.parse({
        id: publishedId,
        filename: 'x.bin',
        size: 4,
        mediaType: 'application/octet-stream',
        updatedAt: 81,
        createdAt: 81,
        provenance: 'generated',
      }),
    ]),
  };
  beforeEach(() => {
    jest.mocked(openWorkspaceFiles).mockResolvedValue(tree);
  });

  test('forwards a connection outside the disk request only for the connected command', async () => {
    const { create, execute } = setup();
    const runtime = create('engine', true, true);
    const jobConnection = { mode: 'git' as const, request: jest.fn() };
    await runtime.install(selection, signal);
    await runtime.execute('orders', job, signal, [], jobConnection);
    await runtime.execute(null, job, signal, [], jobConnection);
    await runtime.execute('other', job, signal);
    expect(execute.mock.calls.map((args) => args[3])).toEqual([
      jobConnection,
      jobConnection,
      undefined,
    ]);
    for (const [, operation] of execute.mock.calls)
      expect(operation).not.toHaveProperty('connection');
  });

  test('the shared disk recovers first and exposes the correct dependency volume and attachments', async () => {
    const { create, execute } = setup();
    const runtime = create('engine', true, true);
    await runtime.install(selection, signal);
    const edits = [{ op: 'trash' as const, path: 'src/main.py' }];
    execute.mockResolvedValueOnce({
      ...result,
      changes: [...result.changes, ...edits],
      pendingLength: 210,
    });
    const inputs = [
      {
        fileEntryId: publishedId,
        name: 'x.bin',
        mediaType: 'application/octet-stream',
        size: 1,
        revision: 1,
      },
    ];
    jest.mocked(openWorkspaceAttachments).mockResolvedValue({
      entries: [{ path: 'x.bin', size: 1, revision: 1 }],
      sources: ['file:///in'],
    });
    await runtime.execute('orders', job, signal, inputs);
    const operation = execute.mock.calls[0]![1];
    const location = directory + '/projects/' + operation.project;
    expect(recoverWorkspacePublication).toHaveBeenCalledWith(location);
    expect(jest.mocked(recoverWorkspacePublication).mock.invocationCallOrder[0]).toBeLessThan(
      execute.mock.invocationCallOrder[0]!,
    );
    expect(operation).toMatchObject({
      folderKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      mount: {
        deferCommit: true,
        attachmentStart: 2,
        volumes: ['node_modules'],
        sources: [...tree.sources, 'file:///in'],
      },
    });
    expect(tree.publish).toHaveBeenCalledWith(['dist'], expect.any(Array), {
      directory: location,
      length: 210,
      edits,
    });
    await runtime.execute(
      'orders',
      { kind: 'install', manager: 'npm', packages: ['is-number'] },
      signal,
    );
    await runtime.execute('other', job, signal);
    await runtime.execute(null, job, signal, inputs);
    const [, install, other, detached] = execute.mock.calls.map(([, op]) => op);
    if (operation.kind !== 'run') throw new Error('run expected');
    expect(install).toMatchObject({ folderKey: operation.folderKey });
    expect(install).not.toHaveProperty('mount');
    expect(other).not.toHaveProperty('folderKey', operation.folderKey);
    expect(detached).toMatchObject({
      mount: { detached: true, attachmentStart: 0, sources: ['file:///in'] },
    });
  });

  test('forwards only the selected folder and returns published receipts without slots or file URIs', async () => {
    const { runtime, execute, requests } = setup();
    execute.mockResolvedValueOnce(result);
    const saved = await runtime.execute('orders', job, signal);
    expect(openWorkspaceFiles).toHaveBeenCalledWith('orders', expect.anything());
    const operation = execute.mock.calls[0]![1];
    expect(operation).toMatchObject({
      kind: 'run',
      argv: job.argv,
      mount: { entries: tree.entries, sources: tree.sources },
    });
    const exchange = directory + '/projects/' + operation.project + '/exchange';
    expect(tree.publish).toHaveBeenCalledWith(
      ['dist'],
      [{ path: 'dist/x.bin', size: 4, uri: exchange + '/8' }],
    );
    expect(saved).toEqual({
      stdout: 'saved',
      stderr: '',
      exitCode: 0,
      published: {
        directories: ['dist'],
        files: [
          {
            path: 'dist/x.bin',
            fileEntryId: publishedId,
            revision: 81,
            mediaType: 'application/octet-stream',
            size: 4,
          },
        ],
      },
    });
    expect(requests).toEqual([]);
    expect(
      jest.mocked(FileSystem.deleteAsync).mock.calls.filter(([path]) => path === exchange),
    ).toHaveLength(2);
  });

  test('never publishes reported changes from failed or cancelled commands', async () => {
    const { runtime, execute } = setup();
    execute.mockResolvedValueOnce({ ...result, exitCode: 1 });
    await expect(runtime.execute('orders', job, signal)).resolves.toEqual({
      stdout: 'saved',
      stderr: '',
      exitCode: 1,
    });
    const abort = new AbortController();
    execute.mockImplementationOnce(async () => {
      abort.abort();
      return result;
    });
    await expect(runtime.execute('orders', job, abort.signal)).rejects.toThrow();
    expect(tree.publish).not.toHaveBeenCalled();
  });

  test('fails closed on a stale host, duplicate slots or an unsafe staging key', async () => {
    const { runtime, execute } = setup();
    for (const changes of [
      undefined,
      [...result.changes, { path: 'other', slot: 8, size: 1 }],
      [{ path: 'x', slot: '../outside', size: 1 }],
    ]) {
      execute.mockResolvedValueOnce({ ...result, changes } as typeof result);
      await expect(runtime.execute('orders', job, signal)).rejects.toThrow();
    }
    expect(tree.publish).not.toHaveBeenCalled();
  });

  test('reports conflicts without replaying an already executed command', async () => {
    const { runtime, execute } = setup();
    execute.mockResolvedValueOnce(result);
    tree.publish.mockRejectedValueOnce(DataApiErrorFactory.conflict('private context'));
    await expect(runtime.execute('orders', job, signal)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(FileSystem.deleteAsync).toHaveBeenLastCalledWith(expect.stringMatching(/\/exchange$/), {
      idempotent: true,
    });
  });

  test('rejects mixed mounts and obsolete privilege flags before opening Linux', async () => {
    const { runtime, execute } = setup();
    for (const input of [
      { ...job, root: true },
      { ...job, workspace: 'read' },
      { ...job, workspace: 'write' },
      { ...job, files: [{ name: 'a', text: 'x' }] },
      { kind: 'install' as const, manager: 'npm' as const, packages: ['x'], root: true },
    ]) {
      await expect(runtime.execute('orders', input, signal)).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    expect(execute).not.toHaveBeenCalled();
    expect(openWorkspaceFiles).not.toHaveBeenCalled();
  });
});

test('the bundled Linux base is selected without downloads, then initialized once by approved offline use', async () => {
  const { runtime, create, getRegion, requests, prepare, probe, execute, contents } = setup();
  const selected = { catalog, plugins: [linux] };
  expect(await runtime.selected(signal)).toEqual(selected);
  expect(await runtime.preview(selected, signal)).toMatchObject({
    status: 'ready',
    downloadBytes: 0,
    reusedBytes: 30,
  });
  expect(prepare).not.toHaveBeenCalled();
  const job = { kind: 'run' as const, argv: ['uname', '-m'] };
  await Promise.all([
    runtime.execute('orders', job, signal),
    runtime.execute('other', job, signal),
  ]);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(probe).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]![0].objects.get(base.host.sha256)).toBe(bundleUri(base.host.sha256));
  expect([...contents.keys()].some((uri) => uri.includes('/objects/'))).toBe(false);
  await runtime.dispose();
  const newer = create('upgrade');
  await newer.execute('orders', job, signal);
  expect(probe).toHaveBeenCalledTimes(2);
  expect(prepare).toHaveBeenCalledTimes(1);
  const installation = execute.mock.calls[0]![0];
  expect(execute.mock.calls.at(-1)![0].systemImage).toBe(installation.systemImage);
  contents.delete(installation.systemImage.replace('system.img', 'receipt.json'));
  await expect(newer.execute('orders', job, signal)).rejects.toMatchObject({ code: 'not-ready' });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(getRegion).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
});

test.each([true, false])(
  'published images have one verification owner on reuse (native=%s)',
  async (native) => {
    const { create, execute, contents } = setup();
    const runtime = create('new', true, true, native);
    await runtime.execute(null, command, signal);
    const first = execute.mock.calls[0]![0];
    const inputs = [
      first.systemImage,
      ...[base.host, base.kernel, base.rootfs].map((asset) => bundleUri(asset.sha256)),
    ];
    const hashes = jest.mocked(hashLocalFile);
    hashes.mockClear();
    await runtime.execute(null, command, signal);
    expect(execute.mock.calls[1]![0]).toMatchObject({
      key: first.key,
      systemDigest: 'c'.repeat(64),
    });
    const checked = () => hashes.mock.calls.map(([path]) => path);
    for (const path of inputs) expect(checked().includes(path)).toBe(!native);
    expect(checked()).toContain(bundleUri(catalog));
    // The plugin manager has no native execution to vouch for the files.
    hashes.mockClear();
    await runtime.preview(await runtime.selected(signal), signal);
    expect(checked()).toEqual(expect.arrayContaining(inputs));
    contents.delete(first.systemImage);
    await expect(runtime.execute(null, command, signal)).rejects.toMatchObject({
      code: 'not-ready',
    });
    expect(execute).toHaveBeenCalledTimes(2);
  },
);

test('a failed native verification is surfaced without retrying the command', async () => {
  const { create, execute } = setup();
  const runtime = create('new', true, true, true);
  await runtime.execute(null, command, signal);
  execute.mockRejectedValueOnce(new Error('image changed'));
  await expect(runtime.execute(null, command, signal)).rejects.toThrow('image changed');
  expect(execute).toHaveBeenCalledTimes(2);
});

test('Android restores only missing or corrupt base files offline and checks the replacement', async () => {
  const restore = jest.fn(async (hash: string) => {
    const uri = bundleUri(hash);
    contents.set(uri, archive.get(uri)!);
  });
  const { runtime, contents, requests, getRegion } = setup(restore);
  const archive = new Map(contents);
  contents.clear();
  const selected = { catalog, plugins: [linux] };
  await expect(runtime.preview(selected, signal)).resolves.toMatchObject({ downloadBytes: 0 });
  expect(restore).toHaveBeenCalledTimes(4);
  const kernel = bundleUri(base.kernel.sha256);
  contents.set(kernel, { bytes: base.kernel.bytes, digest: 'f'.repeat(64) });
  await runtime.preview(selected, signal);
  expect(restore).toHaveBeenCalledTimes(5);
  expect(restore).toHaveBeenLastCalledWith(base.kernel.sha256);
  contents.delete(kernel);
  restore.mockImplementationOnce(async () => {});
  await expect(runtime.install(selected, signal)).rejects.toMatchObject({ code: 'verification' });
  expect(requests).toEqual([]);
  expect(getRegion).not.toHaveBeenCalled();
});

test('a bundled runtime downloads only tool archives and restores a selected toolchain across app upgrades', async () => {
  const { runtime, create, requests, contents, prepare, execute, getRegion } = setup();
  expect(await runtime.preview(selection, signal)).toMatchObject({
    status: 'absent',
    downloadBytes: 20,
    reusedBytes: 30,
  });
  await runtime.install(selection, signal);
  expect(requests.map((url) => url.split('/').at(-1)).sort()).toEqual(['node.apk', 'shared.apk']);
  expect(contents.has(objectUri(base.kernel.sha256))).toBe(false);
  const job = { kind: 'run' as const, argv: ['node', '-v'] };
  await runtime.execute('orders', job, signal);
  await runtime.dispose();
  getRegion.mockClear();
  const newer = create('upgraded');
  expect(await newer.selected(signal)).toEqual({ catalog, plugins: [linux, node] });
  await newer.execute('orders', job, signal);
  expect(execute.mock.calls[1]![0].systemDigest).toBe(execute.mock.calls[0]![0].systemDigest);
  expect(execute.mock.calls[1]![1].project).toBe(execute.mock.calls[0]![1].project);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(getRegion).not.toHaveBeenCalled();
  expect(requests).toHaveLength(2);
});

test.each([false, true])(
  'a disk survives consecutive host-only replacements offline (tools=%s)',
  async (withTools) => {
    const { runtime, contents, requests, prepare, probe, execute, getRegion } = setup();
    const job = { kind: 'run' as const, argv: ['id'] };
    if (withTools) await runtime.install(selection, signal);
    await runtime.execute('orders', job, signal);
    const first = execute.mock.calls[0]![0];
    await runtime.dispose();
    requests.length = 0;
    function changeHost(digit: string, rootfs = base.rootfs) {
      const host = { ...base.host, sha256: digit.repeat(64) };
      const next = {
        ...base,
        host,
        kernel: { ...base.kernel, tag: 'linux-' + digit },
        rootfs: { ...rootfs, tag: 'linux-' + digit },
      };
      const text = JSON.stringify({ ...manifest, releases: [next, ...manifest.releases.slice(1)] });
      const pin = { ...catalogPin, bytes: text.length, sha256: sha256HexOfText(text) };
      contents.set(bundleUri(pin.sha256), { text, bytes: pin.bytes, digest: pin.sha256 });
      contents.set(bundleUri(host.sha256), { bytes: host.bytes, digest: host.sha256 });
      contents.set(bundleUri(rootfs.sha256), { bytes: rootfs.bytes, digest: rootfs.sha256 });
      const owner = createRuntimePlugins({
        directory,
        catalogs: [pin],
        getRegion,
        bundle: {
          ...bundle,
          digests: [pin.sha256, host.sha256, next.kernel.sha256, rootfs.sha256],
        },
        engine: { prepare, probe, execute, target, sharedLinux: true, fingerprint: 'engine-1' },
      });
      return { owner, pin, host };
    }
    for (const digit of ['b', 'c']) {
      const { owner, pin, host } = changeHost(digit);
      const selected = await owner.selected(signal);
      expect(selected.catalog).toBe(pin.sha256);
      expect(await owner.preview(selected, signal)).toMatchObject({
        key: first.key,
        status: 'ready',
        downloadBytes: 0,
      });
      await owner.execute('orders', job, signal);
      const opened = execute.mock.calls.at(-1)![0];
      expect(opened.systemImage).toBe(first.systemImage);
      expect(execute.mock.calls.at(-1)![1].project).toBe(execute.mock.calls[0]![1].project);
      expect(opened.releases[0]).toMatchObject({ host });
      await owner.dispose();
    }
    const { owner } = changeHost('d', { ...base.rootfs, sha256: 'f'.repeat(64) });
    await expect(owner.execute('orders', job, signal)).rejects.toMatchObject({
      code: 'untrusted-catalog',
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledTimes(3);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(requests).toEqual([]);
  },
);

test.each([catalog, base.host.sha256, base.kernel.sha256, base.rootfs.sha256])(
  'corrupt or absent app asset %s never falls back to the network or a cached copy',
  async (digest) => {
    const { runtime, getRegion, contents, requests, prepare } = setup();
    const uri = bundleUri(digest);
    const local = contents.get(uri)!;
    contents.set(objectUri(digest), local);
    contents.set(uri, { ...local, digest: 'e'.repeat(64) });
    await expect(runtime.install(selection, signal)).rejects.toMatchObject({
      code: 'verification',
    });
    contents.delete(uri);
    await expect(runtime.install(selection, signal)).rejects.toMatchObject({
      code: 'verification',
    });
    expect(requests).toEqual([]);
    expect(getRegion).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  },
);

test('catalog reads only accept trusted pins and never initiate a network transfer', async () => {
  const { runtime, getRegion, requests, prepare } = setup();
  await expect(runtime.readCatalog('untrusted', signal)).rejects.toMatchObject({
    code: 'untrusted-catalog',
  });
  await expect(runtime.open(selection, signal)).rejects.toMatchObject({ code: 'not-ready' });
  expect(getRegion).not.toHaveBeenCalled();
  expect(await runtime.preview(selection, signal)).toMatchObject({
    status: 'absent',
    releases: [linux, node],
    downloadBytes: 20,
    reusedBytes: 30,
    extraDiskBytes: 60,
  });
  expect(requests).toHaveLength(0);
  expect(prepare).not.toHaveBeenCalled();
});

test('two installs share the same published image and a fresh owner can open it entirely offline', async () => {
  const { runtime, create, getRegion, prepare, probe, requests, contents } = setup();
  const both = { catalog, plugins: [node, python] };
  const [key, other] = await Promise.all([
    runtime.install(both, signal),
    runtime.install({ catalog, plugins: [python, node] }, signal),
  ]);
  expect(other).toBe(key);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(probe).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(3);
  expect([...contents.keys()].some((uri) => uri.includes('.part'))).toBe(false);
  await runtime.dispose();
  getRegion.mockClear();
  const next = create();
  expect(await next.preview(both, signal)).toMatchObject({
    key,
    status: 'ready',
    downloadBytes: 0,
    reusedBytes: 60,
    extraDiskBytes: 0,
  });
  const opened = await next.open(both, signal);
  expect(opened.systemImage).toBe(`${directory}/installations/${key}/system.img`);
  expect(opened.objects.get(base.kernel.sha256)).toBe(bundleUri(base.kernel.sha256));
  expect(getRegion).not.toHaveBeenCalled();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(probe).toHaveBeenCalledTimes(1);
});

test.each([
  [0, 0],
  [0, 0, 1],
])(
  'a failed or missing check never replaces a working Linux installation (%s, %s)',
  async (...codes) => {
    const { runtime, probe, contents } = setup();
    const linuxOnly = { catalog, plugins: [linux] };
    const key = await runtime.install(linuxOnly, signal);
    probe.mockResolvedValueOnce(codes);
    await expect(runtime.install(selection, signal)).rejects.toMatchObject({ code: 'probe' });
    expect(await runtime.preview(selection, signal)).toMatchObject({
      status: 'absent',
      downloadBytes: 0,
    });
    expect(await runtime.preview(linuxOnly, signal)).toMatchObject({ status: 'ready', key });
    expect([...contents.keys()].some((uri) => uri.includes('.part'))).toBe(false);
  },
);

test('no probing or publishing after cancellation even if the engine completes late', async () => {
  const { runtime, prepare, probe, contents } = setup();
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  prepare.mockImplementationOnce(async ({ systemImage }) => {
    started.resolve();
    await finish.promise;
    contents.set(systemImage, { bytes: 80, digest: 'c'.repeat(64) });
  });
  const result = runtime.install(selection, controller.signal);
  await started.promise;
  controller.abort(new Error('cancelled'));
  finish.resolve();
  await expect(result).rejects.toThrow('cancelled');
  expect(probe).not.toHaveBeenCalled();
  expect(
    [...contents.keys()].every(
      (key) => key.includes('/objects/') || key.startsWith(bundle.directory),
    ),
  ).toBe(true);
  await expect(runtime.open(selection, signal)).rejects.toMatchObject({ code: 'not-ready' });
});

test('a stale candidate and insufficient space never count as an installation', async () => {
  const { runtime, contents, prepare, requests } = setup();
  const { key } = await runtime.preview(selection, signal);
  const stale = `${directory}/installations/${key}.part/receipt.json`;
  contents.set(stale, { bytes: 5, digest: '0'.repeat(64) });
  jest.mocked(FileSystem.getFreeDiskStorageAsync).mockResolvedValueOnce(3);
  await expect(runtime.install(selection, signal)).rejects.toMatchObject({ code: 'disk-space' });
  expect(prepare).not.toHaveBeenCalled();
  await expect(runtime.open(selection, signal)).rejects.toMatchObject({ code: 'not-ready' });
  await runtime.install(selection, signal);
  expect(contents.has(stale)).toBe(false);
  expect(requests).toHaveLength(2);
});

test('opening a corrupt image is offline and explicit repair fetches only the missing archive', async () => {
  const { runtime, contents, requests, prepare } = setup();
  await runtime.install(selection, signal);
  const opened = await runtime.open(selection, signal);
  contents.delete(objectUri('4'.repeat(64)));
  contents.set(opened.systemImage, { bytes: 80, digest: '0'.repeat(64) });
  await expect(runtime.open(selection, signal)).rejects.toMatchObject({ code: 'not-ready' });
  await expect(runtime.preview(selection, signal)).resolves.toMatchObject({
    status: 'repair',
    downloadBytes: 10,
  });
  expect(requests).toHaveLength(2);
  await runtime.install(selection, signal);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(requests).toHaveLength(3);
});

test('offline use still works after deleting setup archives', async () => {
  const { runtime, contents, requests } = setup();
  await runtime.install(selection, signal);
  contents.delete(objectUri('4'.repeat(64)));
  contents.delete(objectUri('a'.repeat(64)));
  await expect(runtime.preview(selection, signal)).resolves.toMatchObject({
    status: 'ready',
    downloadBytes: 0,
  });
  await runtime.install(selection, signal);
  await expect(
    runtime.execute('orders', { kind: 'run', argv: ['node', '-v'] }, signal),
  ).resolves.toMatchObject({ exitCode: 0 });
  expect(requests).toHaveLength(2);
});

test('an upgraded native engine checks Linux on the verified image without rerunning installed tools', async () => {
  const { create, probe, prepare, execute, requests } = setup();
  const original = create('previous', true, true, true);
  const all = { catalog, plugins: [node, python] };
  await original.install(all, signal);
  const job = { kind: 'run' as const, argv: ['pwd'] };
  await original.execute(null, job, signal);
  const image = execute.mock.calls[0]![0];
  expect(probe.mock.calls[0]![0].releases.flatMap((r) => r.checks)).toHaveLength(5);
  await original.dispose();
  requests.length = 0;
  execute.mockClear();
  probe.mockClear();
  const upgraded = create('new', true, true, true);
  probe.mockResolvedValueOnce([1]);
  await expect(upgraded.execute(null, job, signal)).rejects.toMatchObject({ code: 'probe' });
  expect(execute).not.toHaveBeenCalled();
  await upgraded.execute(null, job, signal);
  await upgraded.execute(null, job, signal);
  expect(probe.mock.calls.map(([input]) => input.releases.map((r) => r.id))).toEqual([
    ['linux'],
    ['linux'],
  ]);
  expect(probe.mock.calls[1]![0].systemDigest).toEqual(image.systemDigest);
  expect(execute.mock.calls[0]![0]).toMatchObject(image);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(requests).toEqual([]);
});

test('an OS change rechecks the original disk offline without moving an existing project', async () => {
  const { runtime, create, probe, requests, prepare, execute } = setup();
  const original = await runtime.install(selection, signal);
  const job = { kind: 'run' as const, argv: ['pwd'] };
  await runtime.execute('orders', job, signal);
  await runtime.dispose();
  const updated = create('engine-2');
  probe.mockResolvedValueOnce([1]);
  await expect(updated.execute('orders', job, signal)).rejects.toMatchObject({ code: 'probe' });
  expect(execute).toHaveBeenCalledTimes(1);
  await updated.execute('orders', job, signal);
  expect((await updated.open(selection, signal)).key).toBe(original);
  expect(probe).toHaveBeenCalledTimes(3);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[1][0].key).toBe(original);
  expect(execute.mock.calls[1][1].project).toBe(execute.mock.calls[0][1].project);
  expect(requests).toHaveLength(2);
});

test('changing a picker while the catalog is being read cannot swap an approved selection', async () => {
  const { runtime } = setup();
  const choice = { catalog, plugins: [node] };
  const pending = runtime.install(choice, signal);
  choice.plugins[0] = python;
  const key = await pending;
  expect(await runtime.preview(selection, signal)).toMatchObject({ key, status: 'ready' });
  expect(await runtime.preview(choice, signal)).toMatchObject({ status: 'absent' });
});

test('a failed publication leaves no ready receipt and can retry without refetching', async () => {
  const { runtime, requests } = setup();
  const move = jest.mocked(FileSystem.moveAsync);
  const original = move.getMockImplementation()!;
  move.mockImplementation(async (paths) => {
    if (paths.from.includes('/installations/')) throw new Error('interrupted');
    return original(paths);
  });
  await expect(runtime.install(selection, signal)).rejects.toThrow('interrupted');
  expect(await runtime.preview(selection, signal)).toMatchObject({ status: 'absent' });
  move.mockImplementation(original);
  await runtime.install(selection, signal);
  expect(requests).toHaveLength(2);
});

function createWorkflow() {
  const fixture = setup();
  const releaseWorkspace = jest.fn();
  const gate = new StorageMutationGate();
  jest.mocked(getRuntimeDevice).mockReturnValue({
    bundle,
    catalogs: [catalogPin],
    directory,
    engine: {
      target,
      releaseWorkspace,
      execute: fixture.execute,
      prepare: fixture.prepare,
      probe: fixture.probe,
      fingerprint: 'engine-1',
    },
  });
  const workflow = createRuntimePluginsModule({
    getRegion: fixture.getRegion,
    assertWritable: () => gate.assertWritable(),
  });
  return { ...fixture, workflow, gate, releaseWorkspace };
}

test('the workflow exposes only catalog metadata and permits local reads during backup', async () => {
  const { workflow, gate, requests } = createWorkflow();
  const plugins = workflow.module;
  expect(plugins.availability()).toEqual({ status: 'supported', catalogs: [catalog] });
  expect(requests).toHaveLength(0);
  const entries = await plugins.readCatalog(catalog, signal);
  expect(entries[1]).toMatchObject({ ...node, kind: 'tool', requires: [linux] });
  expect(JSON.stringify(entries)).not.toMatch(/sha256|kernel.wasm|host.js|checks|packages/);
  const thaw = gate.freeze();
  await expect(plugins.install(selection, signal)).rejects.toMatchObject({ code: 'busy' });
  expect(await plugins.readCatalog(catalog, signal)).toEqual(entries);
  expect((await plugins.preview(selection, signal)).status).toBe('absent');
  expect(requests).toHaveLength(0);
  thaw();
  const install = plugins.install(selection, signal);
  expect(workflow.busy()).toBe(true);
  await install;
  expect(workflow.busy()).toBe(false);
  expect((await plugins.preview(selection, signal)).status).toBe('ready');
  await workflow.dispose();
  expect(plugins.availability().status).toBe('unavailable');
  await expect(plugins.install(selection, signal)).rejects.toMatchObject({ code: 'unavailable' });
});

test('the public workflow hides native paths and keeps actionable compatibility errors', async () => {
  const { workflow, prepare } = createWorkflow();
  const plugins = workflow.module;
  const missing = { catalog, plugins: [{ ...node, version: 'future' }] };
  await expect(plugins.preview(missing, signal)).rejects.toMatchObject({ code: 'missing' });
  prepare.mockRejectedValueOnce(new Error('Cannot open file:///private/customer'));
  await expect(plugins.install(selection, signal)).rejects.toMatchObject({
    code: 'failed',
    message: 'failed',
  });
  expect(workflow.busy()).toBe(false);
});

test('teardown cancels an active installation and drains work before releasing the host', async () => {
  const { workflow, prepare, probe, releaseWorkspace } = createWorkflow();
  const started = Promise.withResolvers<AbortSignal>();
  const stopped = Promise.withResolvers<void>();
  prepare.mockImplementationOnce(async (_, nativeSignal) => {
    started.resolve(nativeSignal);
    await stopped.promise;
  });
  const pending = workflow.module.install(selection, signal);
  const rejected = expect(pending).rejects.toMatchObject({ code: 'unavailable' });
  const nativeSignal = await started.promise;
  const disposing = workflow.dispose();
  expect(nativeSignal.aborted).toBe(true);
  expect(workflow.busy()).toBe(true);
  expect(releaseWorkspace).not.toHaveBeenCalled();
  stopped.resolve();
  await disposing;
  await rejected;
  expect(releaseWorkspace).toHaveBeenCalledTimes(1);
  expect(workflow.busy()).toBe(false);
  expect(probe).not.toHaveBeenCalled();
});

test('tool archives overlap, but the installation waits for the slowest verified download', async () => {
  const { runtime, receive, prepare, requests } = setup();
  const gate = Promise.withResolvers<void>();
  receive.mockImplementationOnce(async (digest) => {
    await gate.promise;
    return { bytes: 10, digest };
  });
  const pending = runtime.install({ catalog, plugins: [node, python] }, signal);
  await new Promise((resolve) => setImmediate(resolve));
  const started = requests.length;
  expect(prepare).not.toHaveBeenCalled();
  gate.resolve();
  await pending;
  expect(started).toBe(3);
  expect(requests).toHaveLength(3);
  expect(prepare).toHaveBeenCalledTimes(1);
});

test('an archive failure joins sibling cleanup before a fresh install can reuse the destinations', async () => {
  const { runtime, receive, prepare, contents } = setup();
  const sibling = Promise.withResolvers<void>();
  receive.mockImplementationOnce(async () => {
    await sibling.promise;
    throw new Error('ENOSPC');
  });
  receive.mockImplementationOnce(async (digest) => {
    sibling.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    return { bytes: 10, digest };
  });
  await expect(runtime.install(selection, signal)).rejects.toMatchObject({ reason: 'disk-space' });
  expect(prepare).not.toHaveBeenCalled();
  expect([...contents.keys()].some((uri) => uri.includes('/objects/'))).toBe(false);
  await runtime.install(selection, signal);
  expect(prepare).toHaveBeenCalledTimes(1);
});

test('one download total spans missing archives, shared packages and a mirror retry', async () => {
  const { runtime, receive, requests, contents } = setup();
  const report = jest.fn();
  const shared = 'a'.repeat(64);
  contents.set(objectUri(shared), { bytes: 10, digest: shared });
  receive.mockResolvedValueOnce({ bytes: 10, digest: '0'.repeat(64) });
  await runtime.install({ catalog, plugins: [node, python] }, signal, report);
  expect(requests).toHaveLength(3);
  expect(report.mock.calls.map(([event]) => event)).toEqual([
    { status: 'downloading', receivedBytes: 0, totalBytes: 20 },
    { status: 'downloading', receivedBytes: 10, totalBytes: 20 },
    { status: 'verifying' },
    { status: 'preparing' },
    { status: 'probing' },
  ]);
  report.mockClear();
  await runtime.install({ catalog, plugins: [node, python] }, signal, report);
  expect(report).not.toHaveBeenCalled();
});

test('a failing progress subscriber cannot break a shared download or publication', async () => {
  const { workflow, requests, prepare } = createWorkflow();
  const plugins = workflow.module;
  const broken = jest.fn(() => {
    throw new Error('page detached');
  });
  const current = jest.fn();
  const [first, second] = await Promise.all([
    plugins.install(selection, signal, broken),
    plugins.install(selection, signal, current),
  ]);
  expect(first).toBe(second);
  expect(broken).toHaveBeenCalledTimes(1);
  expect(current).toHaveBeenCalledWith(expect.objectContaining({ status: 'verifying' }));
  expect(requests).toHaveLength(2);
  expect(prepare).toHaveBeenCalledTimes(1);
});
const command = {
  kind: 'run' as const,
  argv: ['cat', '/workspace/orders.csv'],
};

test('an existing project gains installed tools offline without swapping out its committed base', async () => {
  const { runtime, execute, create, getRegion, requests } = setup();
  const first = await runtime.install(selection, signal);
  await runtime.execute('folder A', command, signal);
  await runtime.install({ catalog, plugins: [node, python] }, signal);
  await runtime.dispose();
  getRegion.mockClear();
  requests.length = 0;
  const reopened = create();
  await reopened.execute('folder A', command, signal);
  await reopened.dispose();
  await create().execute('folder A', command, signal);
  await create().execute('folder B', command, signal);
  expect(execute.mock.calls.map(([image, op]) => [image.key, op.kind])).toEqual([
    [first, 'run'],
    [first, 'extend'],
    [first, 'run'],
    [first, 'run'],
    [first, 'run'],
  ]);
  expect(execute.mock.calls[1]![0].releases.map(({ id }) => id)).toEqual(['linux', 'python']);
  expect(new Set(execute.mock.calls.map(([, op]) => op.project)).size).toBe(1);
  expect(getRegion).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
});

test('missing archives leave previous tools usable without a background download', async () => {
  const { runtime, execute, contents, requests, create } = setup();
  await runtime.execute('folder A', command, signal);
  // Earlier clients published the template before applying it to the shared disk.
  await create('legacy', false).install(selection, signal);
  contents.delete(objectUri('4'.repeat(64)));
  requests.length = 0;
  await runtime.execute('folder A', command, signal);
  await expect(
    runtime.execute(
      'folder A',
      { kind: 'install', manager: 'npm', packages: ['is-number'] },
      signal,
    ),
  ).rejects.toMatchObject({ code: 'missing' });
  expect(execute.mock.calls.map(([, op]) => op.kind)).toEqual(['run', 'run']);
  expect(requests).toEqual([]);
  const selected = await runtime.selected(signal);
  await expect(runtime.preview(selected, signal)).resolves.toMatchObject({
    status: 'repair',
    pendingTools: ['node'],
    downloadBytes: 10,
  });
  await runtime.install(selected, signal);
  expect(requests.map((url) => url.split('/').at(-1))).toEqual(['node.apk']);
  expect(execute.mock.calls.at(-1)![1].kind).toBe('extend');
  contents.delete(objectUri('4'.repeat(64)));
  await expect(runtime.preview(selected, signal)).resolves.toMatchObject({
    status: 'ready',
    downloadBytes: 0,
  });
  await expect(
    create().execute(null, { kind: 'install', manager: 'npm', packages: ['is-number'] }, signal),
  ).resolves.toMatchObject({ exitCode: 0 });
  expect(execute.mock.calls.map(([, op]) => op.kind)).toEqual(['run', 'run', 'extend', 'install']);
});

test('a committed extension survives interruption before the active selection was replaced', async () => {
  const { runtime, contents, create } = setup();
  await runtime.execute(null, command, signal);
  await runtime.install(selection, signal);
  contents.delete(directory + '/active.json');
  const reopened = create();
  const selected = await reopened.selected(signal);
  expect(selected.plugins).toEqual([linux, node]);
  await expect(reopened.preview(selected, signal)).resolves.toMatchObject({ status: 'ready' });
});

test('failed extension never advances the tools or starts the requested command', async () => {
  const { runtime, execute, create } = setup();
  await runtime.execute('folder A', command, signal);
  execute.mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'probe failed' });
  await expect(runtime.install(selection, signal)).rejects.toMatchObject({ code: 'probe' });
  expect((await runtime.selected(signal)).plugins).toEqual([linux]);
  await runtime.install(selection, signal);
  await create().execute('folder A', command, signal);
  expect(execute.mock.calls.map(([, op]) => op.kind)).toEqual(['run', 'extend', 'extend', 'run']);
});

test('adding Python to a running Node disk applies only the missing tools before success', async () => {
  const { runtime, prepare, execute, contents } = setup();
  await runtime.install(selection, signal);
  await runtime.execute(null, command, signal);
  const key = execute.mock.calls[0]![0].key;
  contents.delete(objectUri('4'.repeat(64)));
  const both = { catalog, plugins: [node, python] };
  await expect(runtime.preview(both, signal)).resolves.toMatchObject({
    downloadBytes: 10,
    pendingTools: ['python'],
  });
  expect(await runtime.install(both, signal)).toBe(key);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls.at(-1)![1].kind).toBe('extend');
  expect(execute.mock.calls.at(-1)![0].releases.map((x) => x.id)).toEqual(['linux', 'python']);
  await runtime.execute(
    'folder B',
    { kind: 'install', manager: 'pip', packages: ['idna'] },
    signal,
  );
  expect(execute.mock.calls.map(([, op]) => op.kind)).toEqual(['run', 'extend', 'install']);
});

test('older binaries retain per-folder bindings after a change of default and restart', async () => {
  const { execute, create, getRegion } = setup();
  const runtime = create('legacy', false);
  expect(await runtime.selected(signal)).toEqual({ catalog, plugins: [linux] });
  const first = await runtime.install(selection, signal);
  await runtime.execute('folder A', command, signal);
  const second = await runtime.install({ catalog, plugins: [python] }, signal);
  await runtime.dispose();
  getRegion.mockClear();
  const reopened = create('legacy', false);
  await reopened.execute('folder A', command, signal);
  await reopened.execute('folder B', command, signal);
  expect(execute.mock.calls.map(([image]) => image.key)).toEqual([first, first, second]);
  const [a, b, c] = execute.mock.calls.map(([, job]) => job.project);
  expect(a).toMatch(/^[a-f0-9]{64}$/);
  expect(a).toBe(b);
  expect(c).not.toBe(a);
  expect(getRegion).not.toHaveBeenCalled();
  expect(selectRegistry).not.toHaveBeenCalled();
});

test('npm never writes to a hidden volume when the project owns node_modules', async () => {
  const { create, execute } = setup();
  const runtime = create('new', true, true);
  await runtime.install(selection, signal);
  const job = { kind: 'install' as const, manager: 'npm' as const, packages: ['is-number'] };
  jest.mocked(fileLibraryService.hasWorkspaceEntry).mockResolvedValueOnce(true);
  await expect(runtime.execute('orders', job, signal)).rejects.toMatchObject({
    code: 'project-dependencies',
  });
  expect(fileLibraryService.hasWorkspaceEntry).toHaveBeenCalledWith(
    'orders',
    'node_modules',
    expect.anything(),
  );
  expect(selectRegistry).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(openWorkspaceFiles).not.toHaveBeenCalled();
  await runtime.execute(null, job, signal);
  expect(fileLibraryService.hasWorkspaceEntry).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(1);
});

test('disk-only commits use the shared journal without publishing project files or exposing staging slots', async () => {
  const { create, execute } = setup();
  const runtime = create('new', true, true);
  await runtime.install(selection, signal);
  const done = { exitCode: 0, stdout: 'ok', stderr: '' };
  const packed = { ...done, pendingLength: 100, compaction: { slot: 0, length: 24 } };
  execute.mockResolvedValue(packed);
  await expect(runtime.execute(null, command, signal)).resolves.toEqual(done);
  await expect(
    runtime.execute('A', { kind: 'install', manager: 'npm', packages: ['is-number'] }, signal),
  ).resolves.toEqual(done);
  const project = execute.mock.calls[0]![1].project;
  expect(execute.mock.calls.map(([, job]) => job.compact)).toEqual([true, true]);
  expect(publishWorkspaceCompaction).toHaveBeenCalledTimes(2);
  expect(publishWorkspaceCompaction).toHaveBeenCalledWith(directory + '/projects/' + project, 24);
  expect(openWorkspaceFiles).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce({ ...packed, pendingLength: 20 });
  await expect(runtime.execute(null, command, signal)).rejects.toMatchObject({
    code: 'incompatible',
  });
  expect(publishWorkspaceCompaction).toHaveBeenCalledTimes(2);
});

test('switching chats and folders reuses one disk and opens only the requested Cherry mount', async () => {
  const { runtime, create, execute, contents } = setup();
  const download = { kind: 'run' as const, argv: ['wget', 'https://example.org/tool'] };
  const read = {
    kind: 'run' as const,
    argv: ['ls', '/workspace'],
  };
  await runtime.execute(null, download, signal);
  const folder = jest.mocked(openWorkspaceFiles);
  await runtime.execute('folder A', read, signal);
  await runtime.dispose();
  const reopened = create();
  await reopened.execute('folder B', read, signal);
  await reopened.execute(null, download, signal);
  expect(folder.mock.calls.map(([id]) => id)).toEqual(['folder A', 'folder B']);
  const disks = execute.mock.calls.map(([, op]) => op.project);
  expect(new Set(disks).size).toBe(1);
  expect(contents.get(directory + '/environment.json')?.text).toBe(JSON.stringify(disks[0]));
  expect(execute.mock.calls.map(([, op]) => 'mount' in op)).toEqual([false, true, true, false]);
  expect(execute).toHaveBeenCalledTimes(4);
});

test.each([true, false])(
  'adopts an old disk once without merging or deleting independent disks (selected=%s)',
  async (selected) => {
    const { create, contents, execute } = setup();
    const legacy = create('legacy', false);
    await legacy.execute('A', command, signal);
    const a = execute.mock.calls[0]![1].project;
    if (selected) await legacy.execute('B', command, signal);
    const expected = execute.mock.calls.at(-1)![1].project;
    const root = directory + '/projects';
    contents.set(root, { bytes: 0, digest: '' });
    jest.mocked(FileSystem.readDirectoryAsync).mockResolvedValue(selected ? [a, expected] : [a]);
    await legacy.dispose();
    const modern = create();
    await modern.execute(selected ? 'B' : null, { kind: 'run', argv: ['id'] }, signal);
    await create().execute('A', command, signal);
    expect(execute.mock.calls.slice(-2).map(([, op]) => op.project)).toEqual([expected, expected]);
    for (const key of [a, expected])
      expect(contents.has(root + '/' + key + '/selection.json')).toBe(true);
    contents.delete(root + '/' + expected + '/selection.json');
    await expect(create().execute('A', command, signal)).rejects.toMatchObject({
      code: 'not-ready',
    });
  },
);

test('rejects a corrupt shared disk reference without creating a replacement', async () => {
  const { runtime, contents, execute } = setup();
  contents.set(directory + '/environment.json', { bytes: 9, digest: '', text: '"../other"' });
  await expect(runtime.execute('A', command, signal)).rejects.toMatchObject({ code: 'invalid' });
  expect(execute).not.toHaveBeenCalled();
});

test('a missing active file after interruption recovers the previous selection', async () => {
  const { contents, runtime, create } = setup();
  await runtime.install(selection, signal);
  const old = await runtime.selected(signal);
  await runtime.install({ catalog, plugins: [python] }, signal);
  contents.delete(directory + '/active.json');
  expect(await create().selected(signal)).toEqual(old);
});

test('only the backend picks a registry and a failed package job is not replayed', async () => {
  const { runtime, execute, getRegion } = setup();
  await runtime.install(selection, signal);
  const job = {
    kind: 'install' as const,
    manager: 'npm' as const,
    packages: ['@scope/reader@^2.0', 'lodash'],
  };
  for (const bad of [
    { ...job, packages: ['--registry'] },
    { ...job, packages: ['git+https://elsewhere'] },
    { ...job, registry: 'https://elsewhere' },
  ]) {
    await expect(runtime.execute('a', bad, signal)).rejects.toMatchObject({ code: 'invalid' });
  }
  await expect(
    runtime.execute('a', { ...job, manager: 'pip', packages: ['idna==3.10'] }, signal),
  ).rejects.toMatchObject({ code: 'missing' });
  expect(selectRegistry).not.toHaveBeenCalled();
  const registry = 'https://registry.npmjs.org/';
  jest.mocked(selectRegistry).mockResolvedValueOnce(registry);
  execute.mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'script failed' });
  await expect(runtime.execute('a', job, signal)).resolves.toMatchObject({ exitCode: 1 });
  expect(selectRegistry).toHaveBeenCalledWith('npm', getRegion, expect.anything());
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0][1]).toMatchObject({ ...job, registry });
});

test('a stopped workflow joins project teardown and cannot start a queued job', async () => {
  const { workflow, execute } = createWorkflow();
  const { module: plugins, projects } = workflow;
  expect(await projects.available(signal)).toBe(true);
  await plugins.install(selection, signal);
  const started = Promise.withResolvers<void>();
  execute.mockImplementationOnce(async (_image, _job, linked) => {
    started.resolve();
    return new Promise((_, reject) =>
      linked.addEventListener('abort', () => reject(linked.reason)),
    );
  });
  const first = projects.execute('A', command, signal);
  await started.promise;
  const queued = projects.execute('B', command, signal);
  const settled = Promise.allSettled([first, queued]);
  await workflow.dispose();
  expect((await settled).map((x) => x.status)).toEqual(['rejected', 'rejected']);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(await projects.available(signal)).toBe(false);
});

test.each(['npm', 'pip'] as const)(
  'a matching %s install keeps the in-flight preload',
  async (manager) => {
    jest.useFakeTimers();
    const { create, execute } = setup();
    const runtime = create('engine-1', true, true, true, true);
    const ready = Promise.withResolvers<void>();
    try {
      await runtime.install({ catalog, plugins: [manager === 'npm' ? node : python] }, signal);
      execute.mockImplementationOnce(async (_, __, wait) => {
        await ready.promise;
        wait.throwIfAborted();
        return { stdout: '', stderr: '', exitCode: 0 };
      });
      await jest.advanceTimersByTimeAsync(1600);
      const install = runtime.execute(null, { kind: 'install', manager, packages: ['x'] }, signal);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0][2].aborted).toBe(false);
      ready.resolve();
      await expect(install).resolves.toMatchObject({ exitCode: 0 });
      expect(execute.mock.calls.map(([, job]) => job.kind)).toEqual(['snapshot', 'install']);
    } finally {
      ready.resolve();
      await runtime.dispose();
      jest.useRealTimers();
    }
  },
);

test('adding Python to a Node project prepares pip first and then rebuilds npm', async () => {
  jest.useFakeTimers();
  const { create, execute } = setup();
  const runtime = create('engine-1', true, true, true, true);
  try {
    await runtime.install(selection, signal);
    await runtime.execute(null, { kind: 'run', argv: ['pwd'] }, signal);
    await runtime.install({ catalog, plugins: [node, python] }, signal);
    await jest.advanceTimersByTimeAsync(3100);
    expect(
      execute.mock.calls.map(([, job]) => (job.kind === 'snapshot' ? job.manager : job.kind)),
    ).toEqual(['run', 'extend', 'pip', 'npm']);
  } finally {
    await runtime.dispose();
    jest.useRealTimers();
  }
});

test('prewarm runs after publication, yields to a real command and is never started after disposal', async () => {
  jest.useFakeTimers();
  try {
    const { create, execute } = setup();
    const runtime = create('engine-1', true, true, true, true);
    await runtime.install({ catalog, plugins: [node, python] }, signal);
    expect(execute).not.toHaveBeenCalled();
    execute.mockImplementationOnce(async (_, __, wait) => {
      await new Promise<void>((resolve) =>
        wait.addEventListener('abort', () => resolve(), { once: true }),
      );
      wait.throwIfAborted();
      throw new Error('missing cancellation');
    });
    await jest.advanceTimersByTimeAsync(1600);
    expect(execute.mock.calls[0]?.[1]).toMatchObject({ kind: 'snapshot', manager: 'npm' });
    const result = await runtime.execute(null, { kind: 'run', argv: ['pwd'] }, signal);
    expect(result.exitCode).toBe(0);
    expect(execute.mock.calls.map(([, op]) => op.kind)).toEqual(['snapshot', 'run']);
    await runtime.install({ catalog, plugins: [node, python] }, signal);
    await runtime.dispose();
    await jest.advanceTimersByTimeAsync(3000);
    expect(execute).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});
