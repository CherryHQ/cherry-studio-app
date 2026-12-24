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
const config = {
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
const binding = { configuration: () => config, prepare, probe, execute, cancel };

beforeEach(() => {
  jest.clearAllMocks();
  mockProfile = 'local';
  mockStorage = 'legacy';
  mockPlatform = 'ios';
  jest.mocked(requireOptionalNativeModule).mockReturnValue(binding);
  jest.mocked(randomUUID).mockReturnValue('b224cca3-7438-4aa7-86b4-9ff8e33ed988');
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
