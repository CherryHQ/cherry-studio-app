import { AppState, type AppStateStatus } from 'react-native';

import {
  type CatalogManifest,
  PARSED_REGISTRY_CACHE_VERSION,
  REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
  REGISTRY_SCHEMA_VERSION,
} from '@/backend/data/services/MobileRegistryLoader';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { HttpError } from '@/backend/services/http';
import type { NetworkRegion } from '@/backend/services/region';

import {
  readActiveProviderRegistrySlot,
  readParsedProviderRegistryCache,
  readProviderRegistrySnapshots,
  readProviderRegistrySnapshotSlot,
  writeParsedProviderRegistryCache,
  writeProviderRegistrySnapshot,
} from '../providerRegistrySnapshot';
import { ProviderRegistryUpdaterService } from '../ProviderRegistryUpdaterService';
import { providerRegistryUpdates } from '../providerRegistryUpdates';

const mockRequest = jest.fn();
const mockGetRegion = jest.fn<Promise<NetworkRegion | null>, []>(async () => 'GLOBAL');
jest.mock('@/backend/core/application/Application', () => ({
  application: { get: () => ({ getRegion: mockGetRegion }) },
}));
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: ({ baseUrl }: { baseUrl: string }) => ({
    request: (request: unknown) => mockRequest(baseUrl, request),
  }),
}));
jest.mock('../providerRegistrySnapshot', () => ({
  readActiveProviderRegistrySlot: jest.fn(),
  readParsedProviderRegistryCache: jest.fn(),
  readProviderRegistrySnapshots: jest.fn(),
  readProviderRegistrySnapshotSlot: jest.fn(),
  writeParsedProviderRegistryCache: jest.fn(),
  writeProviderRegistrySnapshot: jest.fn(),
}));

class Updater extends ProviderRegistryUpdaterService {
  start() {
    return this.onReady();
  }
  stop() {
    return this.onStop();
  }
}

function snapshot(revision: number, minimum = REGISTRY_DESKTOP_COMPATIBILITY_VERSION) {
  const manifest: CatalogManifest = {
    files: { 'models.json': `models-${revision}`, 'provider-models.json': `providers-${revision}` },
    minAppVersion: minimum,
    sourceAppVersion: minimum === '2.0.8' ? '2.0.8' : REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    revision,
  };
  const files = {
    'models.json': JSON.stringify({
      version: manifest.files['models.json'],
      models: [{ id: 'test-model', name: 'Test', maxOutputTokens: revision * 1000 }],
    }),
    'provider-models.json': JSON.stringify({
      version: manifest.files['provider-models.json'],
      overrides: [],
    }),
  };
  return { files, manifest, slot: 'a' as const };
}
function serve(snapshotToServe: ReturnType<typeof snapshot>) {
  mockRequest.mockImplementation(async (_source: string, { path }: { path: string }) => {
    const name = decodeURIComponent(path).split('/').at(-1);
    return {
      data:
        name === 'manifest.json'
          ? JSON.stringify(snapshotToServe.manifest)
          : snapshotToServe.files[name as keyof typeof snapshotToServe.files],
    };
  });
}

let updater: Updater;
const pendingIdle = new Map<number, Parameters<typeof requestIdleCallback>[0]>();
let idleId = 0;
const originalIdleRequest = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback');
const originalIdleCancel = Object.getOwnPropertyDescriptor(globalThis, 'cancelIdleCallback');
const cancelIdle = jest.fn((id: number) => pendingIdle.delete(id));

beforeAll(() => {
  Object.defineProperty(globalThis, 'requestIdleCallback', {
    configurable: true,
    value: (callback: Parameters<typeof requestIdleCallback>[0]) => {
      pendingIdle.set(++idleId, callback);
      return idleId;
    },
  });
  Object.defineProperty(globalThis, 'cancelIdleCallback', {
    configurable: true,
    value: cancelIdle,
  });
});
afterAll(() => {
  for (const [key, descriptor] of [
    ['requestIdleCallback', originalIdleRequest],
    ['cancelIdleCallback', originalIdleCancel],
  ] as const) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function flushIdle() {
  for (const [id, callback] of pendingIdle) {
    pendingIdle.delete(id);
    callback({ didTimeout: false, timeRemaining: () => 10 });
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  pendingIdle.clear();
  mockGetRegion.mockResolvedValue('GLOBAL');
  providerRegistryService.clearRemoteSnapshot();
  providerRegistryUpdates.clear();
  jest.mocked(readActiveProviderRegistrySlot).mockResolvedValue(null);
  jest.mocked(readParsedProviderRegistryCache).mockResolvedValue(null);
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([]);
  jest.mocked(readProviderRegistrySnapshotSlot).mockResolvedValue(null);
  jest.mocked(writeParsedProviderRegistryCache).mockResolvedValue(undefined);
  jest.mocked(writeProviderRegistrySnapshot).mockResolvedValue('a');
  updater = new Updater();
});
afterEach(async () => {
  await updater.stop();
  jest.restoreAllMocks();
});

it.each([
  ['CN', 'api.gitcode.com'],
  ['GLOBAL', 'raw.githubusercontent.com'],
  [null, 'api.gitcode.com'],
] as const)('selects the registry mirror from the shared IP region %s', async (region, host) => {
  mockGetRegion.mockResolvedValue(region);
  serve(snapshot(1));
  await updater.ensureReady();
  expect(providerRegistryService.isReady()).toBe(true);
  expect(new URL(mockRequest.mock.calls[0]![0]).hostname).toBe(host);
});

it('downloads every GitCode v4 file through the raw API with the registry branch', async () => {
  mockGetRegion.mockResolvedValue('CN');
  serve(snapshot(1));
  await updater.ensureReady();
  expect(mockRequest).toHaveBeenCalledTimes(3);
  for (const path of ['/v4%2Fmanifest.json', '/v4%2Fmodels.json', '/v4%2Fprovider-models.json']) {
    expect(mockRequest).toHaveBeenCalledWith(
      'https://api.gitcode.com/api/v5/repos/CherryHQ/cherry-studio/raw',
      expect.objectContaining({ path, query: { ref: 'x-files/provider-registry' } }),
    );
  }
});

it('automatically downloads on first launch and shares it with concurrent model selection', async () => {
  serve(snapshot(1));
  await updater.start();
  await Promise.all([updater.ensureReady(), updater.ensureReady()]);
  expect(providerRegistryService.isReady()).toBe(true);
  expect(
    providerRegistryService.lookupModel('openai', 'test-model').presetModel?.maxOutputTokens,
  ).toBe(1000);
  expect(jest.mocked(writeProviderRegistrySnapshot)).toHaveBeenCalledTimes(1);
  expect(
    mockRequest.mock.calls.filter(([, request]) => request.path === '/models.json'),
  ).toHaveLength(1);
});

it('starts from the saved snapshot without contacting the network until a model list opens', async () => {
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([snapshot(1)]);
  serve(snapshot(2));
  await updater.start();
  await updater.ensureReady();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-1');
  expect(mockRequest).not.toHaveBeenCalled();

  await expect(updater.applyUpdate()).resolves.toEqual({ status: 'updated' });
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-2');
  expect(writeProviderRegistrySnapshot).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ revision: 2 }),
    'a',
    expect.anything(),
  );
  await expect(updater.applyUpdate()).resolves.toEqual({ status: 'current' });
});

it('keeps the replacement registry when a cancelled startup restore and cleanup finish late', async () => {
  let restoreStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    restoreStarted = resolve;
  });
  let finishRestore!: (snapshots: ReturnType<typeof snapshot>[]) => void;
  const restore = new Promise<ReturnType<typeof snapshot>[]>((resolve) => {
    finishRestore = resolve;
  });
  jest.mocked(readProviderRegistrySnapshots).mockImplementationOnce(() => {
    restoreStarted();
    return restore;
  });
  const controller = new AbortController();
  const initializing = updater._doInit(controller.signal);
  await started;
  controller.abort();

  const replacement = new Updater();
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([snapshot(2)]);
  try {
    await replacement._doInit();
    finishRestore([snapshot(1)]);
    await initializing;
    await updater.stop();

    expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-2');
    const listener = jest.fn();
    const unsubscribe = providerRegistryUpdates.subscribe(listener);
    unsubscribe();
    expect(listener).toHaveBeenCalledWith({ revision: 2, source: 'cache' });
    expect(mockRequest).not.toHaveBeenCalled();
    expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
  } finally {
    finishRestore([snapshot(1)]);
    await initializing;
    await replacement.stop();
  }
});

it('uses a saved older compatible snapshot offline and retains it after refresh failure', async () => {
  const cached = snapshot(1, '2.0.8');
  cached.manifest.schemaVersion = 1;
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([cached]);
  mockRequest.mockRejectedValue(new Error('Offline'));
  await updater.ensureReady();
  expect(mockRequest).not.toHaveBeenCalled();
  await expect(updater.applyUpdate()).rejects.toThrow('Offline');
  expect(providerRegistryService.isReady()).toBe(true);
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-1');
  expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
});

it('migrates a cached v3 schema to v4 even when its revision is higher', async () => {
  const cached = snapshot(100, '2.1.4');
  cached.manifest.schemaVersion = 3;
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([cached]);
  serve(snapshot(2));
  await updater.start();
  await updater.applyUpdate();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-2');
  expect(writeProviderRegistrySnapshot).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ schemaVersion: 4, revision: 2 }),
    'a',
    expect.anything(),
  );
  expect(mockRequest.mock.calls.every(([source]) => source.endsWith('/v4'))).toBe(true);
});

it('prefers the saved v4 snapshot over an older schema with a higher revision', async () => {
  const older = snapshot(100, '2.0.8');
  older.manifest.schemaVersion = 1;
  jest
    .mocked(readProviderRegistrySnapshots)
    .mockResolvedValue([older, { ...snapshot(2), slot: 'b' }]);
  await updater.ensureReady();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-2');
  expect(mockRequest).not.toHaveBeenCalled();
});

it('downloads v4 when the producer version predates its minimum reader', async () => {
  const remote = snapshot(1);
  remote.manifest.sourceAppVersion = '2.1.10';
  serve(remote);
  await updater.applyUpdate();
  expect(providerRegistryService.isReady()).toBe(true);
  expect(writeProviderRegistrySnapshot).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ schemaVersion: 4, minAppVersion: '2.1.11' }),
    undefined,
    expect.anything(),
  );
});

it('rejects an old-schema manifest returned from the v4 publication path', async () => {
  const remote = snapshot(1, '2.0.8');
  remote.manifest.schemaVersion = 1;
  serve(remote);
  await expect(updater.ensureReady()).rejects.toThrow('Unsupported registry schema');
  expect(providerRegistryService.isReady()).toBe(false);
  expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
});

it('falls back to the previous complete snapshot when the newest payload is invalid', async () => {
  const corrupt = snapshot(2);
  corrupt.files['models.json'] = JSON.stringify({ version: 'mismatched', models: [] });
  jest
    .mocked(readProviderRegistrySnapshots)
    .mockResolvedValue([corrupt, { ...snapshot(1), slot: 'b' }]);
  await updater.ensureReady();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-1');
  expect(mockRequest).not.toHaveBeenCalled();
});

it('keeps first download retryable after cooldown and uses the fallback host', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  mockRequest.mockRejectedValue(new Error('Offline'));
  await expect(updater.ensureReady()).rejects.toThrow('Offline');
  expect(providerRegistryService.isReady()).toBe(false);
  clock.mockReturnValue(now + 15 * 60 * 1000);
  const remote = snapshot(1);
  serve(remote);
  const success = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation((source, request) =>
    source.includes('githubusercontent')
      ? Promise.reject(new Error('Host unavailable'))
      : success(source, request),
  );
  await updater.ensureReady();
  expect(providerRegistryService.isReady()).toBe(true);
  expect(writeProviderRegistrySnapshot).toHaveBeenCalledWith(
    remote.files,
    remote.manifest,
    undefined,
    expect.anything(),
  );
});

it('does not replace the active snapshot when durable storage fails', async () => {
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([snapshot(1)]);
  await updater.ensureReady();
  serve(snapshot(2));
  jest.mocked(writeProviderRegistrySnapshot).mockRejectedValue(new Error('Storage full'));
  await expect(updater.applyUpdate()).rejects.toThrow('Storage full');
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-1');
});

it('rejects unsupported first downloads without reporting an empty catalog as current', async () => {
  const unsupported = snapshot(1);
  unsupported.manifest.minAppVersion = '9.0.0';
  unsupported.manifest.sourceAppVersion = '9.0.0';
  serve(unsupported);
  await expect(updater.ensureReady()).rejects.toThrow('No provider registry source is available');
  expect(providerRegistryService.isReady()).toBe(false);
  expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
});

it('aborts an in-flight download on stop and never activates it afterwards', async () => {
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  mockRequest.mockImplementation(
    (_source, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        requested();
      }),
  );
  const ready = updater.ensureReady().catch(() => undefined);
  await started;
  await updater.stop();
  await ready;
  expect(providerRegistryService.isReady()).toBe(false);
  expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
});

it('stops while region detection is still pending', async () => {
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  mockGetRegion.mockImplementationOnce(
    () =>
      new Promise(() => {
        requested();
      }),
  );
  const update = updater.applyUpdate().catch(() => undefined);
  await started;
  await updater.stop();
  await update;
  expect(mockRequest).not.toHaveBeenCalled();
  expect(providerRegistryService.isReady()).toBe(false);
});

it.each([
  new HttpError('Rate limited', { kind: 'http', status: 429 }),
  new HttpError('Offline', { kind: 'network' }),
])(
  'cools down failed sources across startup and repeated readiness checks: %s',
  async (failure) => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    mockRequest.mockRejectedValue(failure);
    await updater.start();
    await expect(updater.ensureReady()).rejects.toBe(failure);
    expect(mockRequest).toHaveBeenCalledTimes(2);
    for (let count = 0; count < 3; count++) {
      await expect(updater.ensureReady()).rejects.toBe(failure);
      await expect(updater.applyUpdate()).rejects.toBe(failure);
    }
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
    clock.mockReturnValue(now + 15 * 60 * 1000);
    serve(snapshot(1));
    await updater.ensureReady();
    expect(providerRegistryService.isReady()).toBe(true);
    expect(mockRequest).toHaveBeenCalledTimes(5);
  },
);

it('does not revisit a rate-limited preferred source after downloading from fallback', async () => {
  mockGetRegion.mockResolvedValue('CN');
  serve(snapshot(1));
  const success = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation((source, request) =>
    source.includes('gitcode')
      ? Promise.reject(new HttpError('Rate limited', { kind: 'http', status: 429 }))
      : success(source, request),
  );
  await updater.ensureReady();
  await updater.applyUpdate();
  expect(mockRequest.mock.calls.filter(([source]) => source.includes('gitcode'))).toHaveLength(1);
  expect(
    mockRequest.mock.calls.filter(
      ([source, request]) => source.includes('github') && request.path === '/manifest.json',
    ),
  ).toHaveLength(2);
  expect(providerRegistryService.isReady()).toBe(true);
});

it('cools down a source whose payload download fails without re-reading its manifest', async () => {
  serve(snapshot(1));
  const success = mockRequest.getMockImplementation()!;
  const failure = new HttpError('Rate limited', { kind: 'http', status: 429 });
  mockRequest.mockImplementation((source, request) =>
    request.path.endsWith('manifest.json') ? success(source, request) : Promise.reject(failure),
  );
  await expect(updater.ensureReady()).rejects.toBe(failure);
  const requests = mockRequest.mock.calls.length;
  await expect(updater.ensureReady()).rejects.toBe(failure);
  expect(mockRequest).toHaveBeenCalledTimes(requests);
  expect(
    mockRequest.mock.calls.filter(([, request]) => request.path.endsWith('manifest.json')),
  ).toHaveLength(2);
  expect(writeProviderRegistrySnapshot).not.toHaveBeenCalled();
});

it('lets explicit forced retry recover immediately after an offline cold-start cooldown', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const failure = new HttpError('Offline', { kind: 'network' });
  mockRequest.mockRejectedValue(failure);

  await expect(updater.ensureReady()).rejects.toBe(failure);
  expect(mockRequest).toHaveBeenCalledTimes(2);

  await expect(updater.ensureReady()).rejects.toBe(failure);
  expect(mockRequest).toHaveBeenCalledTimes(2);

  serve(snapshot(1));
  await updater.ensureReady({ force: true });
  expect(providerRegistryService.isReady()).toBe(true);
  expect(mockRequest).toHaveBeenCalledTimes(5);
  clock.mockRestore();
});

function captureAppStateListeners() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    const handler = listener as (status: AppStateStatus) => void;
    listeners.add(handler);
    return {
      remove: () => {
        listeners.delete(handler);
        remove();
      },
    };
  });
  return {
    emit(status: AppStateStatus) {
      for (const listener of [...listeners]) {
        listener(status);
      }
    },
    listeners,
    remove,
  };
}

it('uses a short retry cooldown for initial transient network failures while keeping 429 on 15-minute cooldown', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const networkFailure = new HttpError('Offline', { kind: 'network' });
  mockRequest.mockRejectedValue(networkFailure);

  await updater.start();
  await expect(updater.ensureReady()).rejects.toBe(networkFailure);
  expect(mockRequest).toHaveBeenCalledTimes(2);

  // Within the short initial cooldown, repeated calls still deduplicate.
  clock.mockReturnValue(now + 2_999);
  await expect(updater.ensureReady()).rejects.toBe(networkFailure);
  expect(mockRequest).toHaveBeenCalledTimes(2);

  // After the short cooldown, first download recovers automatically without manual force.
  clock.mockReturnValue(now + 3_000);
  serve(snapshot(1));
  await updater.ensureReady();
  expect(providerRegistryService.isReady()).toBe(true);
  expect(mockRequest).toHaveBeenCalledTimes(5);

  // Once a snapshot is already ready, refresh network failures retain the 15-minute cooldown
  // (and the previously failed fallback mirror also stays on 15-minute cooldown).
  mockRequest.mockRejectedValue(networkFailure);
  await expect(updater.applyUpdate()).rejects.toBe(networkFailure);
  expect(mockRequest).toHaveBeenCalledTimes(6);
  clock.mockReturnValue(now + 3_000 + 60_000);
  await expect(updater.applyUpdate()).rejects.toBe(networkFailure);
  expect(mockRequest).toHaveBeenCalledTimes(6);
});

it('retries a missing initial catalog automatically when the app returns active after a network block', async () => {
  const appState = captureAppStateListeners();
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const failure = new HttpError('Network blocked by permission prompt', { kind: 'network' });
  mockRequest.mockRejectedValue(failure);

  await updater.start();
  await expect(updater.ensureReady()).rejects.toBe(failure);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(appState.listeners.size).toBe(1);

  // Permission dialog dismissed -> AppState returns active before the 3s cooldown expires.
  serve(snapshot(1));
  clock.mockReturnValue(now + 500);
  appState.emit('active');
  await updater.ensureReady();
  expect(providerRegistryService.isReady()).toBe(true);
  expect(mockRequest).toHaveBeenCalledTimes(5);
  expect(appState.remove).toHaveBeenCalledTimes(1);
  expect(appState.listeners.size).toBe(0);
});

it('does not bypass HTTP 429 cooldown when the app returns to foreground', async () => {
  const appState = captureAppStateListeners();
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const rateLimit = new HttpError('Rate limited', { kind: 'http', status: 429 });
  mockRequest.mockRejectedValue(rateLimit);

  await updater.start();
  await expect(updater.ensureReady()).rejects.toBe(rateLimit);
  expect(mockRequest).toHaveBeenCalledTimes(2);

  clock.mockReturnValue(now + 10_000);
  serve(snapshot(1));
  appState.emit('active');
  await expect(updater.ensureReady()).rejects.toBe(rateLimit);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(providerRegistryService.isReady()).toBe(false);
});

it('recovers via primary source when foreground resumes while an initial attempt is stuck on fallback', async () => {
  mockGetRegion.mockResolvedValue('CN');
  const appState = captureAppStateListeners();

  let rejectFallback!: (error: Error) => void;
  let fallbackStarted!: () => void;
  const waitingOnFallback = new Promise<void>((resolve) => {
    fallbackStarted = resolve;
  });
  const remote = snapshot(1);
  let gitcodeAttempts = 0;

  mockRequest.mockImplementation(async (source: string, { path }: { path: string }) => {
    if (source.includes('gitcode')) {
      gitcodeAttempts += 1;
      if (gitcodeAttempts === 1) {
        throw new HttpError('Wireless data not granted yet', { kind: 'network' });
      }
      const name = decodeURIComponent(path).split('/').at(-1);
      return {
        data:
          name === 'manifest.json'
            ? JSON.stringify(remote.manifest)
            : remote.files[name as keyof typeof remote.files],
      };
    }
    fallbackStarted();
    return new Promise((_resolve, reject) => {
      rejectFallback = reject;
    });
  });

  await updater.start();
  const readiness = updater.ensureReady();
  await waitingOnFallback;

  // User taps Allow while the first attempt has already moved to the slow fallback source.
  appState.emit('active');
  rejectFallback(new HttpError('Timed out', { kind: 'timeout' }));

  await readiness;
  expect(providerRegistryService.isReady()).toBe(true);
  expect(gitcodeAttempts).toBe(4); // 1 failed manifest + 3 succeeded files on follow-up pass
});

it('automatically retries a failed initial network download in the background with a bounded cap', async () => {
  jest.useFakeTimers();
  try {
    const failure = new HttpError('Offline', { kind: 'network' });
    mockRequest.mockRejectedValue(failure);

    await updater.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(providerRegistryService.isReady()).toBe(false);

    // Stay in foreground with no AppState event or manual ensureReady; recover on retry 1.
    serve(snapshot(1));
    await jest.advanceTimersByTimeAsync(3_000);
    expect(providerRegistryService.isReady()).toBe(true);
    expect(mockRequest).toHaveBeenCalledTimes(5);
  } finally {
    jest.useRealTimers();
  }
});

it('caps automatic initial background retries while staying offline', async () => {
  jest.useFakeTimers();
  try {
    mockRequest.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));

    await updater.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRequest).toHaveBeenCalledTimes(2);

    // 2 bounded background retries (2 sources each) = 6 total requests, then stops.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockRequest).toHaveBeenCalledTimes(6);
    expect(providerRegistryService.isReady()).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('preserves 429 cooldown when parallel payload downloads fail with network error first and 429 second', async () => {
  const appState = captureAppStateListeners();
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const remote = snapshot(1);
  let rejectProviderModels!: (error: Error) => void;
  let providerModelsStarted!: () => void;
  const waitingOnProviderModels = new Promise<void>((resolve) => {
    providerModelsStarted = resolve;
  });
  const networkFailure = new HttpError('Socket reset', { kind: 'network' });
  const rateLimit = new HttpError('Rate limited', { kind: 'http', status: 429 });

  mockRequest.mockImplementation(async (source: string, { path }: { path: string }) => {
    if (!source.includes('github')) {
      throw rateLimit;
    }
    if (path === '/manifest.json') {
      return { data: JSON.stringify(remote.manifest) };
    }
    if (path === '/models.json') {
      return Promise.reject(networkFailure);
    }
    providerModelsStarted();
    return new Promise((_resolve, reject) => {
      rejectProviderModels = reject;
    });
  });

  await updater.start();
  const readiness = updater.ensureReady();
  await waitingOnProviderModels;
  rejectProviderModels(rateLimit);
  await expect(readiness).rejects.toBe(rateLimit);

  const callsAfterFailure = mockRequest.mock.calls.length;
  clock.mockReturnValue(now + 10_000);
  serve(remote);
  appState.emit('active');
  await expect(updater.ensureReady()).rejects.toBe(rateLimit);
  expect(mockRequest).toHaveBeenCalledTimes(callsAfterFailure);
});

it('does not hit a fallback source twice with 429 when force retry arrives mid-flight', async () => {
  mockGetRegion.mockResolvedValue('CN');
  const rateLimit = new HttpError('Rate limited', { kind: 'http', status: 429 });
  let rejectGitcode!: (error: Error) => void;
  let gitcodeStarted!: () => void;
  const waitingOnGitcode = new Promise<void>((resolve) => {
    gitcodeStarted = resolve;
  });

  mockRequest.mockImplementation((source: string) => {
    if (source.includes('gitcode')) {
      gitcodeStarted();
      return new Promise((_resolve, reject) => {
        rejectGitcode = reject;
      });
    }
    return Promise.reject(rateLimit);
  });

  const first = updater.ensureReady();
  await waitingOnGitcode;

  // User clicks Retry while gitcode is still in flight; github starts after the click and 429s.
  const forced = updater.ensureReady({ force: true });
  rejectGitcode(rateLimit);

  await expect(first).rejects.toBe(rateLimit);
  await expect(forced).rejects.toBe(rateLimit);
  expect(mockRequest.mock.calls.filter(([source]) => source.includes('github'))).toHaveLength(1);
});

it('does not register an AppState listener when ensureReady runs before lifecycle onReady', async () => {
  const appState = captureAppStateListeners();
  mockRequest.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));

  await expect(updater.ensureReady()).rejects.toThrow('Offline');
  expect(appState.listeners.size).toBe(0);
});

it('restores the 15-minute cooldown for a failed primary source once the fallback installs the catalog', async () => {
  mockGetRegion.mockResolvedValue('CN');
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  serve(snapshot(1));
  const success = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation((source, request) =>
    source.includes('gitcode')
      ? Promise.reject(new HttpError('Offline', { kind: 'network' }))
      : success(source, request),
  );

  await updater.ensureReady();
  expect(providerRegistryService.isReady()).toBe(true);

  // Past the 3s initial cooldown, gitcode must stay on 15-minute cooldown because a catalog is active.
  clock.mockReturnValue(now + 10_000);
  await updater.applyUpdate();
  expect(mockRequest.mock.calls.filter(([source]) => source.includes('gitcode'))).toHaveLength(1);
});

it('keeps the scheduled initial background retry alive when ensureReady checks during cooldown', async () => {
  jest.useFakeTimers();
  try {
    const failure = new HttpError('Offline', { kind: 'network' });
    mockRequest.mockRejectedValue(failure);

    await updater.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRequest).toHaveBeenCalledTimes(2);

    // User opens a model screen during the 3s cooldown; ensureReady rejects without cancelling retry.
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(updater.ensureReady()).rejects.toBe(failure);
    expect(mockRequest).toHaveBeenCalledTimes(2);

    // Network recovers before the original 3s timer fires; background retry heals automatically.
    serve(snapshot(1));
    await jest.advanceTimersByTimeAsync(2_000);
    expect(providerRegistryService.isReady()).toBe(true);
    expect(mockRequest).toHaveBeenCalledTimes(5);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps primary source cooldown intact when foreground resumes mid-flight and fallback succeeds', async () => {
  mockGetRegion.mockResolvedValue('CN');
  const appState = captureAppStateListeners();
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const remote = snapshot(1);
  let resolveFallbackManifest!: (value: { data: string }) => void;
  let fallbackStarted!: () => void;
  const waitingOnFallback = new Promise<void>((resolve) => {
    fallbackStarted = resolve;
  });

  mockRequest.mockImplementation(async (source: string, { path }: { path: string }) => {
    if (source.includes('gitcode')) {
      throw new HttpError('Offline', { kind: 'network' });
    }
    if (path === '/manifest.json') {
      if (!resolveFallbackManifest) {
        fallbackStarted();
        return new Promise((resolve) => {
          resolveFallbackManifest = resolve;
        });
      }
      return { data: JSON.stringify(remote.manifest) };
    }
    const name = decodeURIComponent(path).split('/').at(-1);
    return { data: remote.files[name as keyof typeof remote.files] };
  });

  await updater.start();
  const readiness = updater.ensureReady();
  await waitingOnFallback;

  // Foreground resumes while fallback is downloading, then fallback succeeds.
  appState.emit('active');
  resolveFallbackManifest({ data: JSON.stringify(remote.manifest) });
  await readiness;
  expect(providerRegistryService.isReady()).toBe(true);

  // Subsequent refresh must keep gitcode on its 15-minute cooldown.
  clock.mockReturnValue(now + 10_000);
  await updater.applyUpdate();
  expect(mockRequest.mock.calls.filter(([source]) => source.includes('gitcode'))).toHaveLength(1);
});

it('reschedules initial background retry when an interleaved ensureReady supersedes the primary failure', async () => {
  jest.useFakeTimers();
  try {
    mockGetRegion.mockResolvedValue('CN');
    const networkFailure = new HttpError('Offline', { kind: 'network' });
    const rateLimit = new HttpError('Rate limited', { kind: 'http', status: 429 });

    mockRequest.mockImplementation((source: string) =>
      Promise.reject(source.includes('gitcode') ? networkFailure : rateLimit),
    );

    // T=0: gitcode fails with network error (seq 1) and github returns 429 (seq 2);
    // a background retry timer is scheduled with cutoffSeq=2.
    await updater.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRequest).toHaveBeenCalledTimes(2);

    // Simulate wall-clock advancing past the 3s cooldown before the pending timer fires:
    // non-force ensureReady() retries gitcode (seq 3 > cutoffSeq=2) and fails again.
    jest.setSystemTime(Date.now() + 3_100);
    await expect(updater.ensureReady()).rejects.toBe(rateLimit);
    expect(mockRequest).toHaveBeenCalledTimes(3);

    // Old timer fires with stale cutoffSeq=2 (clears nothing) and reschedules for seq 3's cooldown.
    serve(snapshot(1));
    await jest.advanceTimersByTimeAsync(3_000);
    expect(providerRegistryService.isReady()).toBe(false);

    // Rescheduled timer fires after seq 3's 3s cooldown and heals automatically.
    await jest.advanceTimersByTimeAsync(3_000);
    expect(providerRegistryService.isReady()).toBe(true);
    expect(mockRequest).toHaveBeenCalledTimes(6);
  } finally {
    jest.useRealTimers();
  }
});

it('only retries sources whose transient cooldown has matured when two sources fail at staggered times', async () => {
  jest.useFakeTimers();
  try {
    mockGetRegion.mockResolvedValue('CN');
    const networkFailure = new HttpError('Offline', { kind: 'network' });
    let rejectFallback!: (error: Error) => void;
    let fallbackStarted!: () => void;
    const waitingOnFallback = new Promise<void>((resolve) => {
      fallbackStarted = resolve;
    });

    mockRequest.mockImplementation((source: string) => {
      if (source.includes('gitcode')) {
        return Promise.reject(networkFailure);
      }
      fallbackStarted();
      return new Promise((_resolve, reject) => {
        rejectFallback = reject;
      });
    });

    // T=0: gitcode fails; T=2.9s: github fails with a transient error.
    await updater.start();
    await waitingOnFallback;
    await jest.advanceTimersByTimeAsync(2_900);
    rejectFallback(networkFailure);
    await jest.advanceTimersByTimeAsync(0);
    expect(mockRequest.mock.calls.filter(([source]) => source.includes('gitcode'))).toHaveLength(1);
    expect(mockRequest.mock.calls.filter(([source]) => source.includes('github'))).toHaveLength(1);

    // At T=3.0s only gitcode's cooldown has expired; github must remain cooled down until T=5.9s.
    await jest.advanceTimersByTimeAsync(100);
    expect(mockRequest.mock.calls.filter(([source]) => source.includes('gitcode'))).toHaveLength(2);
    expect(mockRequest.mock.calls.filter(([source]) => source.includes('github'))).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});

it('cold-starts from the active slot parsed cache without reading raw snapshots or running Zod', async () => {
  const cached = snapshot(2);
  const parsedSnapshot = providerRegistryService.parseRemoteSnapshot({
    models: JSON.parse(cached.files['models.json']),
    providerModels: JSON.parse(cached.files['provider-models.json']),
  });
  const parseSpy = jest.spyOn(providerRegistryService, 'parseRemoteSnapshot');
  jest.mocked(readActiveProviderRegistrySlot).mockResolvedValue({
    revision: 2,
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    slot: 'b',
  });
  jest.mocked(readParsedProviderRegistryCache).mockResolvedValue({
    cacheVersion: PARSED_REGISTRY_CACHE_VERSION,
    desktopCompatibilityVersion: REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
    manifest: cached.manifest,
    slot: 'b',
    snapshot: parsedSnapshot,
  });

  await updater.start();

  expect(providerRegistryService.isReady()).toBe(true);
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-2');
  expect(parseSpy).not.toHaveBeenCalled();
  expect(readParsedProviderRegistryCache).toHaveBeenCalledTimes(1);
  expect(readParsedProviderRegistryCache).toHaveBeenCalledWith('b');
  expect(readProviderRegistrySnapshotSlot).not.toHaveBeenCalled();
  expect(readProviderRegistrySnapshots).not.toHaveBeenCalled();
});

it('rebuilds the parsed cache from the raw snapshot after Mobile stops filtering Sonnet 5.5', async () => {
  const raw = snapshot(3);
  const sonnet = {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    reasoning: { wireDialect: 'adaptive-between-tools' },
  };
  const oldModels = JSON.parse(raw.files['models.json']);
  raw.files['models.json'] = JSON.stringify({
    ...oldModels,
    models: [...oldModels.models, sonnet],
  });
  jest.mocked(readActiveProviderRegistrySlot).mockResolvedValue({
    revision: 3,
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    slot: 'a',
  });
  jest.mocked(readParsedProviderRegistryCache).mockResolvedValue({
    cacheVersion: 1,
    desktopCompatibilityVersion: REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
    manifest: raw.manifest,
    slot: 'a',
    snapshot: { models: oldModels, providerModels: JSON.parse(raw.files['provider-models.json']) },
  });
  jest.mocked(readProviderRegistrySnapshotSlot).mockResolvedValueOnce({ ...raw, slot: 'a' });

  await updater.start();

  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-3');
  expect(readProviderRegistrySnapshotSlot).toHaveBeenCalledTimes(1);
  expect(readProviderRegistrySnapshotSlot).toHaveBeenCalledWith('a');
  expect(writeParsedProviderRegistryCache).not.toHaveBeenCalled();
  flushIdle();
  expect(writeParsedProviderRegistryCache).toHaveBeenCalledWith(
    'a',
    raw.manifest,
    expect.objectContaining({
      models: expect.objectContaining({
        version: 'models-3',
        models: expect.arrayContaining([expect.objectContaining(sonnet)]),
      }),
    }),
  );
});

it('cancels the deferred raw-snapshot backfill when stopped before idle', async () => {
  const raw = snapshot(3);
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([raw]);

  await updater.start();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-3');
  expect(writeParsedProviderRegistryCache).not.toHaveBeenCalled();
  expect(pendingIdle.size).toBe(1);

  await updater.stop();
  expect(cancelIdle).toHaveBeenCalledWith(idleId);
  flushIdle();
  expect(writeParsedProviderRegistryCache).not.toHaveBeenCalled();
});

it('cancels pending backfill before publishing a newer active slot', async () => {
  const raw = snapshot(3);
  jest.mocked(readProviderRegistrySnapshots).mockResolvedValue([raw]);
  serve(snapshot(4));

  await updater.start();
  expect(pendingIdle.size).toBe(1);
  await updater.applyUpdate();
  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-4');
  flushIdle();
  expect(writeParsedProviderRegistryCache).not.toHaveBeenCalled();
});

it('falls back to the active raw snapshot when parsed cache revision mismatches active pointer', async () => {
  const stale = snapshot(2);
  const current = snapshot(4);
  const parsedStale = providerRegistryService.parseRemoteSnapshot({
    models: JSON.parse(stale.files['models.json']),
    providerModels: JSON.parse(stale.files['provider-models.json']),
  });
  jest.mocked(readActiveProviderRegistrySlot).mockResolvedValue({
    revision: 4,
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    slot: 'b',
  });
  jest.mocked(readParsedProviderRegistryCache).mockResolvedValue({
    cacheVersion: PARSED_REGISTRY_CACHE_VERSION,
    desktopCompatibilityVersion: REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
    manifest: stale.manifest,
    slot: 'b',
    snapshot: parsedStale,
  });
  jest.mocked(readProviderRegistrySnapshotSlot).mockResolvedValueOnce({ ...current, slot: 'b' });

  await updater.start();

  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-4');
  expect(readProviderRegistrySnapshotSlot).toHaveBeenCalledWith('b');
  flushIdle();
  expect(writeParsedProviderRegistryCache).toHaveBeenCalledWith(
    'b',
    current.manifest,
    expect.objectContaining({
      models: expect.objectContaining({ version: 'models-4' }),
    }),
  );
});

it('falls back to the previous slot when the active slot snapshot is invalid', async () => {
  const corrupt = snapshot(2);
  corrupt.files['models.json'] = JSON.stringify({ version: 'mismatched', models: [] });
  jest.mocked(readActiveProviderRegistrySlot).mockResolvedValue({
    revision: 2,
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    slot: 'b',
  });
  jest.mocked(readParsedProviderRegistryCache).mockResolvedValue(null);
  jest
    .mocked(readProviderRegistrySnapshotSlot)
    .mockResolvedValueOnce({ ...corrupt, slot: 'b' })
    .mockResolvedValueOnce({ ...snapshot(1), slot: 'a' });

  await updater.ensureReady();

  expect(providerRegistryService.getCatalogVersion('models.json')).toBe('models-1');
  expect(mockRequest).not.toHaveBeenCalled();
});
