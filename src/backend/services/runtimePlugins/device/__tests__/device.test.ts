import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';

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
const mockProfiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { document: { uri: 'file:///documents/' }, cache: 'cache' },
  File: class {
    readonly name: string;
    constructor(_parent: string, name: string) {
      this.name = name;
    }
    get size() {
      return mockProfiles.get(this.name)?.length ?? 0;
    }
    async text() {
      return mockProfiles.get(this.name);
    }
    async write(value: string) {
      mockProfiles.set(this.name, value);
    }
  },
}));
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
  mockProfiles.clear();
  mockProfile = 'local';
  mockStorage = 'legacy';
  mockPlatform = 'ios';
  jest.mocked(requireOptionalNativeModule).mockReturnValue(binding);
  jest.mocked(randomUUID).mockReturnValue('b224cca3-7438-4aa7-86b4-9ff8e33ed988');
});

test.each(['ios', 'android'])(
  '%s keeps hot profiles out of command results, probes and other stores',
  async (platform) => {
    mockPlatform = platform;
    const host = platform === 'ios' ? 'ios-jsc' : 'android-v8';
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      ...binding,
      configuration: () => ({ ...config, environmentVersion: 1, host }),
      memoryInfo: () => ({ availableMiB: 2048 }),
    });
    const job = { project: installation.key, kind: 'run' as const, argv: ['id'] };
    const result = { exitCode: 0, stdout: 'ok', stderr: '' };
    const success = {
      ...result,
      hotspots: '44,55',
      lifecycle: { kernel: 'started', restart: 'memory' } as const,
    };
    execute.mockResolvedValueOnce(success);
    const first = getRuntimeDevice()!;
    expect(await first.engine.execute(installation, job, signal)).toEqual(result);
    const path = `workspace-jit-v1-${first.directory.split('/').at(-1)}`;
    expect(mockProfiles.get(path)).toBe(success.hotspots);
    const next = getRuntimeDevice()!;
    const failure = { ...result, exitCode: 1, hotspots: '66' };
    execute.mockResolvedValueOnce(failure);
    await next.engine.execute(installation, job, signal);
    expect(execute).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ hotspots: '44,55' }),
      expect.any(Object),
    );
    expect(mockProfiles.get(path)).toBe(success.hotspots);
    await next.engine.probe(installation, signal);
    expect(probe).toHaveBeenCalledWith(
      expect.any(String),
      expect.not.objectContaining({ hotspots: expect.anything() }),
    );
    mockStorage = 'second';
    await getRuntimeDevice()!.engine.execute(installation, job, signal);
    expect(execute).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.not.objectContaining({ hotspots: expect.anything() }),
      expect.any(Object),
    );
  },
);

test('eviction and failed profile writes cannot prevent execution or lose the result', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    configuration: () => ({ ...config, environmentVersion: 1 }),
    memoryInfo: () => ({ availableMiB: 2048 }),
  });
  const { engine, directory } = getRuntimeDevice()!;
  mockProfiles.set(`workspace-jit-v1-${directory.split('/').at(-1)}`, '14');
  jest.spyOn(File.prototype, 'text').mockRejectedValueOnce(new Error('evicted'));
  jest.spyOn(File.prototype, 'write').mockRejectedValueOnce(new Error('full'));
  const output = { exitCode: 0, stdout: 'ok', stderr: '' };
  const response = { ...output, hotspots: '15' };
  execute.mockResolvedValueOnce(response);
  await expect(
    engine.execute(installation, { kind: 'extend', project: installation.key }, signal),
  ).resolves.toEqual(output);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(File.prototype.write).toHaveBeenCalledWith('15');
  jest.restoreAllMocks();
});

test('only commands and package installs sample headroom independently of disk identity', async () => {
  const memory = { availableMiB: 3160 };
  const memoryInfo = jest.fn(() => memory);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    configuration: () => ({ ...config, environmentVersion: 1 }),
    memoryInfo,
  });
  const { engine } = getRuntimeDevice()!;
  await engine.prepare({ ...installation, releases: installation.releases.slice(0, 1) }, signal);
  await engine.probe(installation, signal);
  expect(memoryInfo).not.toHaveBeenCalled();
  await engine.prepare(installation, signal);
  expect(prepare).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ key: installation.key, memory }),
  );
  const extension = { kind: 'extend' as const, project: installation.key };
  await engine.execute(installation, extension, signal);
  expect(execute).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ key: installation.key, memory }),
    extension,
  );
  memoryInfo.mockReturnValue({ availableMiB: 0 });
  const job = { project: installation.key, kind: 'run' as const, argv: ['id'] };
  await engine.execute(installation, job, signal);
  expect(execute).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ key: installation.key, memory: { availableMiB: 0 } }),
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

test.each(['ios', 'android'])(
  '%s routes only the current job and releases the native listener before reuse',
  async (platform) => {
    mockPlatform = platform;
    const host = platform === 'ios' ? 'ios-jsc' : 'android-v8';
    const remove = jest.fn();
    type Listener = (event: { id: string; key: string; request: string }) => void;
    let send: Listener;
    const done = Promise.withResolvers<void>();
    const reply = jest.fn(() => done.resolve());
    const request = jest.fn(async () => ({
      status: 200,
      type: 'text/plain',
      body: Uint8Array.of(0, 255),
    }));
    const run = jest.fn(async (id: string, _data: unknown, job: { connection?: unknown }) => {
      if (job.connection) {
        const request = JSON.stringify({ method: 'GET', path: '/call', body: '' });
        send({ id: 'old', key: 'wrong', request });
        send({ id, key: 'current', request });
        await done.promise;
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      ...binding,
      reply,
      execute: run,
      configuration: () => ({ ...config, environmentVersion: 1, host }),
      addListener: (_name: string, listener: Listener) => {
        send = listener;
        return { remove };
      },
    });
    const { engine } = getRuntimeDevice()!;
    const job = { kind: 'run' as const, project: installation.key, argv: ['sh'] };
    expect(engine.connections).toBe(true);
    await engine.execute(installation, job, signal, { mode: 'tool', request });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenCalledWith(
      'current',
      JSON.stringify({ status: 200, type: 'text/plain', body: 'AP8=' }),
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][2].connection).toBe('tool');
    await engine.execute(installation, job, signal);
    expect(run.mock.calls[1][2]).not.toHaveProperty('connection');
  },
);

test('cancelling a connected command aborts the pending app operation and drops its late reply', async () => {
  const controller = new AbortController();
  const ready = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<void>();
  const remove = jest.fn();
  const reply = jest.fn();
  let send: (event: { id: string; key: string; request: string }) => void;
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    ...binding,
    reply,
    configuration: () => ({ ...config, environmentVersion: 1 }),
    addListener: (_name: string, listener: typeof send) => {
      send = listener;
      return { remove };
    },
    cancel: () => finish.resolve(),
    async execute(id: string) {
      send({
        id,
        key: 'one',
        request: JSON.stringify({ method: 'GET', path: '/call', body: '' }),
      });
      await finish.promise;
      return { exitCode: null, stdout: '', stderr: '' };
    },
  });
  const { engine } = getRuntimeDevice()!;
  const command = engine.execute(
    installation,
    { kind: 'run', argv: ['sh'], project: installation.key },
    controller.signal,
    {
      mode: 'tool',
      async request(_method, _path, _body, pending) {
        ready.resolve(pending);
        await finish.promise;
        return { status: 200, type: 'application/json', body: new Uint8Array() };
      },
    },
  );
  const pending = await ready.promise;
  controller.abort(new Error('stop'));
  await expect(command).rejects.toThrow('stop');
  expect(pending.aborted).toBe(true);
  expect(reply).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledTimes(1);
});

test.each(['android', 'ios'] as const)(
  '%s keeps the authorization and large transfer outside the guest reply',
  async (platform) => {
    mockPlatform = platform;
    const host = platform === 'ios' ? 'ios-jsc' : 'android-v8';
    let send: (event: { id: string; key: string; request: string }) => void;
    const startGit = jest.fn(() => true);
    const remove = jest.fn();
    const secret = 'never-return-this-header';
    const replies: string[] = [];
    const finished = Promise.withResolvers<void>();
    const verified = Promise.withResolvers<void>();
    const verify = jest.fn(async () => ({
      status: 504,
      type: 'text/plain',
      body: new TextEncoder().encode('GitHub fetch timed out.'),
    }));
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      ...binding,
      configuration: () => ({ ...config, environmentVersion: 1, host }),
      addListener: (_name: string, listener: typeof send) => {
        send = listener;
        return { remove };
      },
      startGit,
      reply(_key: string, value: string) {
        replies.push(value);
        (replies.length === 1 ? finished : verified).resolve();
      },
      async execute(id: string) {
        send({
          id,
          key: 'open',
          request: JSON.stringify({
            method: 'POST',
            path: '/org/game/git-upload-pack',
            length: 34 * 1024 ** 2,
            body: 'AP8=',
          }),
        });
        await finished.promise;
        send({ id, key: 'check', request: JSON.stringify({ status: -1, type: '' }) });
        await verified.promise;
        return { exitCode: 128, stdout: '', stderr: 'RPC failed' };
      },
    });
    const { engine } = getRuntimeDevice()!;
    const result = await engine.execute(
      installation,
      { kind: 'run', project: installation.key, argv: ['git'] },
      signal,
      {
        mode: 'git',
        async request(_method, _path, prefix) {
          expect(prefix).toEqual(Uint8Array.of(0, 255));
          return {
            url: 'https://github.com/org/game.git/git-upload-pack',
            headers: { Authorization: secret },
            verify,
          };
        },
      },
    );
    expect(startGit).toHaveBeenCalledWith(
      'open',
      'https://github.com/org/game.git/git-upload-pack',
      { Authorization: secret },
      34 * 1024 ** 2,
    );
    expect(verify).toHaveBeenCalledWith(-1, '');
    expect(replies.map((v) => JSON.parse(v).status)).toEqual([100, 504]);
    expect(JSON.stringify(replies)).not.toContain(secret);
    expect(result.stderr).toContain('GitHub fetch timed out.');
    expect(remove).toHaveBeenCalledTimes(1);
  },
);
