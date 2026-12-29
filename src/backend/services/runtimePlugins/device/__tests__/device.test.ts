import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';

import { getRuntimeDevice, type Installation } from '..';
import { catalogPin, directory } from '../../__tests__/_files';
import { base, manifest, target } from '../../__tests__/_fixtures';
import { RuntimeCatalogSchema } from '../../catalog';

let mockPlatform = 'ios';
let mockProfile = 'local';
let mockStorage = 'legacy';
jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatform;
    },
  },
}));
jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('expo-file-system', () => ({ Paths: { document: { uri: 'file:///documents/' } } }));
jest.mock('@/shared/data/activeProfile', () => ({ getActiveProfile: () => ({ id: mockProfile }) }));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  getStorageBoot: () => ({ storageId: mockStorage }),
}));

const signal = new AbortController().signal;
const installation: Installation = {
  key: 'd'.repeat(64),
  releases: RuntimeCatalogSchema.parse(manifest).releases,
  systemImage: 'file:///private/secret',
  objects: new Map([[base.kernel.sha256, 'file:///private/kernel']]),
};
const bundle = {
  version: base.version,
  digests: [catalogPin.sha256, base.host.sha256, base.kernel.sha256, base.rootfs.sha256],
};
const bundledRoot = 'file:///Cherry.app/CherryWorkspace.bundle/';
const config = {
  bundle,
  bundledRoot,
  ...target,
  fingerprint: 'build-1',
  host: 'ios-jsc',
  privateRoot: directory,
  catalogs: [catalogPin],
};
const prepare = jest.fn(async () => {});
const probe = jest.fn(async () => [0, 0, 0, 0, 0]);
const cancel = jest.fn();
const execute = jest.fn(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }));
const restoreBundledAsset = jest.fn(async (_hash: string) => {});
const binding = {
  restoreBundledAsset,
  configuration: () => config,
  prepare,
  probe,
  execute,
  cancel,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockProfile = 'local';
  mockStorage = 'legacy';
  mockPlatform = 'ios';
  jest.mocked(requireOptionalNativeModule).mockReturnValue(binding);
  jest.mocked(randomUUID).mockReturnValue('b224cca3-7438-4aa7-86b4-9ff8e33ed988');
});

test('memory samples follow interactive calls without becoming part of the disk identity', async () => {
  const memory = { availableMiB: 3160 };
  const memoryInfo = jest.fn(() => memory);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    configuration: () => ({ ...config, environmentVersion: 1 }),
    memoryInfo,
  });
  const { engine } = getRuntimeDevice()!;
  await engine.prepare(installation, signal);
  await engine.probe(installation, signal);
  expect(memoryInfo).not.toHaveBeenCalled();
  const job = { project: installation.key, kind: 'run' as const, argv: ['id'] };
  await engine.execute(installation, job, signal);
  expect(execute).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ key: installation.key, memory }),
    expect.objectContaining(job),
  );
});

test('only updated clients opt into the shared online root environment', async () => {
  const operation = {
    kind: 'run' as const,
    project: installation.key,
    argv: ['id'],
    mount: { entries: [], sources: [] },
  };
  const older = getRuntimeDevice()!.engine;
  expect(older.sharedLinux).toBe(false);
  expect(older.verifiesImages).toBe(false);
  await expect(older.execute(installation, operation, signal)).rejects.toMatchObject({
    code: 'unavailable',
  });
  expect(execute).not.toHaveBeenCalled();
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    configuration: () => ({ ...config, environmentVersion: 1 }),
  });
  const current = getRuntimeDevice()!.engine;
  expect(current.sharedLinux).toBe(true);
  expect(current.projectFiles).toBe(false);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    configuration: () => ({ ...config, environmentVersion: 1, projectProtocol: 2 }),
  });
  expect(getRuntimeDevice()!.engine.projectFiles).toBe(true);
  await current.execute(installation, operation, signal);
  expect(execute).toHaveBeenCalledWith(expect.any(String), expect.any(Object), {
    ...operation,
    mount: { ...operation.mount, writable: true },
    files: [],
    environmentVersion: 1,
  });
});

test('older clients, incomplete cancellation support and mismatched distribution metadata stay unavailable', () => {
  for (const native of [
    null,
    { ...binding, cancel: undefined },
    { ...binding, execute: undefined },
    {
      ...binding,
      configuration() {
        throw new Error('unavailable');
      },
    },
    ...[
      null,
      { ...config, protocol: 2 },
      { ...config, host: 'unknown' },
      { ...config, host: 'android-v8' },
      { ...config, privateRoot: 'https://example.com/' },
      { ...config, catalogs: [] },
    ].map((value) => ({ ...binding, configuration: () => value })),
  ]) {
    jest.mocked(requireOptionalNativeModule).mockReturnValue(native);
    expect(getRuntimeDevice()).toBeNull();
  }
  expect(prepare).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

test('both platforms require signed base metadata and only Android restores compressed assets', async () => {
  const setConfig = (fields: object) =>
    jest
      .mocked(requireOptionalNativeModule)
      .mockReturnValue({ ...binding, configuration: () => ({ ...config, ...fields }) });
  setConfig({ bundle, bundledRoot });
  expect(getRuntimeDevice()?.bundle).toEqual({ ...bundle, directory: bundledRoot.slice(0, -1) });
  for (const invalid of [
    { bundledRoot: undefined },
    { bundle: undefined },
    { bundle, bundledRoot: 'https://example.org' },
  ]) {
    setConfig(invalid);
    expect(getRuntimeDevice()).toBeNull();
  }
  mockPlatform = 'android';
  setConfig({ host: 'android-v8' });
  await getRuntimeDevice()!.bundle.restore!(base.host.sha256);
  expect(restoreBundledAsset).toHaveBeenCalledWith(base.host.sha256);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    restoreBundledAsset: undefined,
    configuration: () => ({ ...config, host: 'android-v8' }),
  });
  expect(getRuntimeDevice()).toBeNull();
});

test.each([
  ['ios', 'ios-jsc'],
  ['android', 'android-v8'],
])(
  '%s %s forwards opaque object references and guest checks without host paths',
  async (platform, host) => {
    mockPlatform = platform;
    jest
      .mocked(requireOptionalNativeModule)
      .mockReturnValue({ ...binding, configuration: () => ({ ...config, host }) });
    const device = getRuntimeDevice()!;
    expect(prepare).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
    await device.engine.prepare(installation, signal);
    await device.engine.probe(installation, signal);
    const expected = expect.objectContaining({
      scope: device.directory.split('/').at(-1),
      key: installation.key,
      kernel: { sha256: base.kernel.sha256, bytes: base.kernel.bytes },
      packages: [
        expect.objectContaining({ name: 'node.apk' }),
        expect.objectContaining({ name: 'shared.apk' }),
        expect.objectContaining({ name: 'python.apk' }),
      ],
      checks: [
        ['uname', '-m'],
        ['node', '-v'],
        ['npm', '-v'],
        ['python', '-V'],
        ['pip', '-V'],
      ],
    });
    expect(prepare).toHaveBeenCalledWith(expect.any(String), expected);
    expect(probe).toHaveBeenCalledWith(expect.any(String), expected);
    expect(JSON.stringify([prepare.mock.calls, probe.mock.calls])).not.toMatch(
      /file:|private|secret|https:/,
    );
  },
);

test.each([
  ['android', 'android-v8'],
  ['ios', 'ios-jsc'],
])(
  '%s sends only document-relative keys and preserves source slots across stores',
  async (platform, host) => {
    mockPlatform = platform;
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      ...binding,
      configuration: () => ({
        ...config,
        host,
        environmentVersion: 1,
        projectProtocol: 3,
        verifiesImages: true,
      }),
    });
    const { engine } = getRuntimeDevice()!;
    const relative = 'profiles/one/stores/two/Data/Files/b224cca3-7438-4aa7-86b4-9ff8e33ed988.';
    const sources = ['', 'file:///documents/' + relative + '%E5%9B%BE'];
    const operation = {
      kind: 'run' as const,
      argv: ['cat', 'out/item.图'],
      project: installation.key,
      mount: { entries: [{ path: 'out' }, { path: 'out/item.图', size: 4 }], sources },
    };
    expect(engine.projectFiles).toBe(true);
    expect(engine.verifiesImages).toBe(true);
    await engine.execute(installation, operation, signal);
    expect(execute).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({
        mount: { ...operation.mount, writable: true, sources: ['', relative + '图'] },
      }),
    );
    for (const other of ['file:///documents-other/', 'file:///documents/%2e%2e/']) {
      sources[1] = other + relative + 'bin';
      await expect(engine.execute(installation, operation, signal)).rejects.toMatchObject({
        code: 'invalid',
      });
    }
    expect(execute).toHaveBeenCalledTimes(1);
  },
);

test('a profile change and a store restore each select a different directory', () => {
  const original = getRuntimeDevice()!;
  mockProfile = 'private-profile';
  const profile = getRuntimeDevice()!;
  mockStorage = '3cc9b489-6ef1-4938-91d4-a27b14539052';
  const restored = getRuntimeDevice()!;
  expect(new Set([original.directory, profile.directory, restored.directory]).size).toBe(3);
  expect(restored.directory).toMatch(/\/[0-9a-f]{64}$/);
  expect(restored.directory).not.toContain(mockProfile);
});

test('a native cancellation is targeted and cleanup waits for the pending operation to settle', async () => {
  const device = getRuntimeDevice()!;
  const controller = new AbortController();
  const stopped = Promise.withResolvers<void>();
  prepare.mockReturnValueOnce(stopped.promise);
  let finished = false;
  const operation = device.engine.prepare(installation, controller.signal).finally(() => {
    finished = true;
  });
  controller.abort(new Error('cancel'));
  await Promise.resolve();
  expect(cancel).toHaveBeenCalledWith('b224cca3-7438-4aa7-86b4-9ff8e33ed988');
  expect(finished).toBe(false);
  stopped.resolve();
  await expect(operation).rejects.toThrow('cancel');
  await expect(device.engine.probe(installation, controller.signal)).rejects.toThrow('cancel');
  expect(probe).not.toHaveBeenCalled();
});
