import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Linking, Platform } from 'react-native';

import { HttpError } from '@/backend/services/http';
import type { NetworkRegion } from '@/backend/services/region';
import type {
  ApkUpdateRelease,
  AppUpdateDownload,
  DomesticAppStore,
} from '@/shared/contracts/appUpdate';

import { createAppUpdateModule } from '..';
import type { NativeApkInstallResult } from '../../../../../modules/app-update';
import { runningUpdate } from '../runningUpdate';

const mockLogger = { warn: jest.fn() };
jest.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ warn: (...args: unknown[]) => mockLogger.warn(...args) }),
  },
}));

jest.mock('expo-application', () => ({
  nativeApplicationVersion: '1.9.0',
  nativeBuildVersion: '19',
  applicationId: 'com.example.app',
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '9.0.0', extra: { isApkUpdatesEnabled: true } } },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' }, Linking: { openURL: jest.fn() } }));
jest.mock('../runningUpdate', () => ({ runningUpdate: { channel: 'production-apk' } }));
const mockNative = {
  isApkInstallationEnabled: jest.fn(() => true),
  installApk: jest.fn(async (): Promise<NativeApkInstallResult> => 'opened'),
  checkPlayUpdate: jest.fn(async () => ({ available: true, versionCode: 20 })),
  getDomesticStore: jest.fn((): DomesticAppStore | null => 'oppo'),
  openDomesticStore: jest.fn(async (_store: DomesticAppStore) => {}),
};
const mockGetNative = jest.fn(() => mockNative as typeof mockNative | null);
const mockGetStorefrontCountry = jest.fn(async (): Promise<string | null> => null);
jest.mock('../../../../../modules/app-update', () => ({
  getNativeAppStoreUpdate: () => ({ getStorefrontCountry: mockGetStorefrontCountry }),
  getNativeAppUpdate: () => mockGetNative(),
}));
const mockDownload = {
  download: jest.fn(async () => {}),
  cancelDownload: jest.fn(async () => {}),
  getDownload: jest.fn((): AppUpdateDownload => ({ status: 'idle' })),
  subscribeDownload: jest.fn(),
  dispose: jest.fn(async () => {}),
  invalidateReady: jest.fn(),
  clearObsoleteFailure: jest.fn(),
};
jest.mock('../createApkDownload', () => ({ createApkDownload: () => mockDownload }));
const mockCheckApk = jest.fn();
const mockAssertApk = jest.fn();
const mockCheckAppStore = jest.fn();
const mockCheckNativeDomestic = jest.fn();
jest.mock('../nativeDomesticStoreRelease', () => ({
  checkNativeDomesticStoreRelease: (...args: unknown[]) => mockCheckNativeDomestic(...args),
}));
jest.mock('../apkRelease', () => ({
  ...jest.requireActual('../apkRelease'),
  assertApkRelease: (...args: unknown[]) => mockAssertApk(...args),
}));
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: ({ baseUrl, operation }: { baseUrl: string; operation: string }) => ({
    request: (request: unknown) => mockCheckApk(baseUrl, request, operation),
  }),
}));
jest.mock('../appStoreRelease', () => ({
  checkAppStoreRelease: (...args: unknown[]) => mockCheckAppStore(...args),
}));
const mockPermission = jest.fn(async () => true);
const mockGetRegion = jest.fn(async (): Promise<NetworkRegion | null> => 'CN');
const create = () =>
  createAppUpdateModule({
    getRegion: mockGetRegion,
    requestInstallPermission: mockPermission,
  });
const apk: ApkUpdateRelease = {
  channel: 'apk',
  id: 'apk:1.10.0',
  currentVersion: '1.9.0',
  notes: null,
  latestVersion: '1.10.0',
  downloadUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/cherry-studio-1.10.0-android.apk',
  checksumUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/SHA256SUMS',
};
const gitcodeApi = 'https://api.gitcode.com/api/v5';
const githubApi = 'https://api.github.com';
const githubApk: ApkUpdateRelease = {
  ...apk,
  downloadUrl: apk.downloadUrl.replace('gitcode.com', 'github.com'),
  checksumUrl: apk.checksumUrl.replace('gitcode.com', 'github.com'),
};
const gitcodeMetadata = {
  tag_name: 'v1.10.0',
  prerelease: false,
  release_status: 'latest',
  assets: [
    {
      name: 'cherry-studio-1.10.0-android.apk',
      type: 'attach',
      browser_download_url: apk.downloadUrl,
    },
    { name: 'SHA256SUMS', type: 'attach', browser_download_url: apk.checksumUrl },
  ],
};
const githubMetadata = {
  ...gitcodeMetadata,
  draft: false,
  assets: gitcodeMetadata.assets.map((asset) => ({
    ...asset,
    browser_download_url: asset.browser_download_url.replace('gitcode.com', 'github.com'),
  })),
};

function rateLimit(retryAfter?: string) {
  return new HttpError('Rate limited', { kind: 'http', status: 429, retryAfter });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetStorefrontCountry.mockResolvedValue(null);
  mockGetRegion.mockResolvedValue('CN');
  mockGetNative.mockReturnValue(mockNative);
  mockNative.isApkInstallationEnabled.mockReturnValue(true);
  mockNative.checkPlayUpdate.mockResolvedValue({ available: true, versionCode: 20 });
  mockNative.getDomesticStore.mockReturnValue('oppo');
  mockCheckNativeDomestic.mockResolvedValue({ status: 'upToDate', currentVersion: '1.9.0' });
  mockCheckApk.mockReset().mockImplementation(async (baseUrl, _request, operation) => {
    if (operation !== 'apk.release') throw new Error(`Unexpected operation: ${operation}`);
    return { data: baseUrl === gitcodeApi ? gitcodeMetadata : githubMetadata };
  });
  mockDownload.getDownload.mockReturnValue({ status: 'idle' });
  jest.mocked(Linking.openURL).mockResolvedValue(undefined);
  jest.replaceProperty(globalThis, '__DEV__', false);
});
afterEach(() => jest.restoreAllMocks());

test('a native domestic-channel mismatch cannot fail application construction', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  mockNative.getDomesticStore.mockImplementationOnce(() => {
    throw new Error('Channel mismatch');
  });
  const updates = create();
  await expect(updates.check()).resolves.toEqual({
    status: 'unavailable',
    reason: 'nativeUnavailable',
  });
  expect(mockCheckApk).not.toHaveBeenCalled();
  expect(mockCheckNativeDomestic).not.toHaveBeenCalled();
  await updates.dispose();
});

test('domestic distribution uses GitCode when no client query exists and only updates through the store', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const updates = create();
  const result = await updates.check();
  expect(result).toEqual({
    status: 'available',
    channel: 'domestic-stores',
    store: 'oppo',
    id: 'domestic-stores:oppo:apk:1.10.0',
    currentVersion: '1.9.0',
    latestVersion: '1.10.0',
    notes: null,
    notesSource: 'gitcode',
  });
  expect(result).not.toHaveProperty('downloadUrl');
  expect(result).not.toHaveProperty('checksumUrl');
  expect(mockCheckApk).toHaveBeenCalledWith(
    gitcodeApi,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
    'apk.release',
  );
  expect(mockCheckNativeDomestic).not.toHaveBeenCalled();
  expect(mockDownload.download).not.toHaveBeenCalled();
  expect(mockNative.openDomesticStore).not.toHaveBeenCalled();
  await expect(updates.download(apk)).rejects.toThrow('disabled');
  await expect(updates.install()).rejects.toThrow('disabled');
  await expect(updates.requestInstallPermission()).rejects.toThrow('disabled');
  if (result.status !== 'available') throw new Error('Expected store release');
  await updates.openStore(result);
  expect(mockNative.openDomesticStore).toHaveBeenCalledWith('oppo');
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('OPPO preserves the GitHub notes and their source when GitCode is rate limited', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const notes = '- GitHub release notes';
  mockCheckApk.mockRejectedValueOnce(rateLimit('120')).mockResolvedValueOnce({
    data: { ...githubMetadata, body: `# Release\n\n${notes}` },
  });
  const updates = create();
  const result = await updates.check();

  expect(result).toEqual({
    status: 'available',
    channel: 'domestic-stores',
    store: 'oppo',
    id: 'domestic-stores:oppo:apk:1.10.0',
    currentVersion: '1.9.0',
    latestVersion: '1.10.0',
    notes,
    notesSource: 'github',
  });
  if (result.status !== 'available') throw new Error('Expected store release');
  await expect(updates.releaseNotes(result, 'en')).resolves.toBe(notes);
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([gitcodeApi, githubApi]);
});

test.each([
  ['1.10.0', gitcodeMetadata, { status: 'upToDate', currentVersion: '1.10.0' }],
  ['1.9.0', { ...gitcodeMetadata, assets: [] }, { status: 'unavailable', reason: 'noRelease' }],
] as const)(
  'OPPO preserves the non-update result for installed version %s',
  async (version, metadata, result) => {
    jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
    jest.replaceProperty(Application, 'nativeApplicationVersion', version);
    mockCheckApk.mockResolvedValueOnce({ data: metadata });
    await expect(create().check()).resolves.toEqual(result);
    expect(mockNative.openDomesticStore).not.toHaveBeenCalled();
  },
);

test('a failed query does not claim an update or open the store', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  mockCheckApk.mockRejectedValueOnce(new Error('Offline'));
  await expect(create().check()).rejects.toThrow('Offline');
  expect(mockNative.openDomesticStore).not.toHaveBeenCalled();
});

test('a store action must match the module’s resolved store', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const updates = create();
  const result = await updates.check();
  if (result.status !== 'available' || result.channel !== 'domestic-stores')
    throw new Error('Expected domestic store release');
  await expect(updates.openStore({ ...result, store: 'vivo' })).rejects.toThrow('unavailable');
  expect(mockNative.openDomesticStore).not.toHaveBeenCalled();
});

test('checks the installed version, forwards cancellation, and never downloads on discovery', async () => {
  const signal = new AbortController().signal;
  await expect(create().check(signal)).resolves.toEqual({ status: 'available', ...apk });
  expect(mockCheckApk).toHaveBeenCalledWith(
    gitcodeApi,
    expect.objectContaining({ signal }),
    'apk.release',
  );
  expect(mockDownload.clearObsoleteFailure).toHaveBeenCalledWith(apk.id);
  expect(mockDownload.download).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test.each([
  ['GLOBAL', githubApi],
  ['CN', gitcodeApi],
  [null, gitcodeApi],
] as const)('region %s selects %s for APK updates', async (region, source) => {
  mockGetRegion.mockResolvedValue(region);
  await create().check();
  expect(mockCheckApk.mock.calls[0]?.[0]).toBe(source);
});

test('App Store lookup uses the current storefront even on a CN network', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.replaceProperty(runningUpdate, 'channel', 'production-ios');
  mockGetStorefrontCountry.mockResolvedValue('JP');
  mockCheckAppStore.mockResolvedValue({ status: 'upToDate', currentVersion: '1.9.0' });
  await create().check();
  expect(mockGetRegion).not.toHaveBeenCalled();
  expect(mockCheckAppStore).toHaveBeenCalledWith('com.example.app', '1.9.0', 'JP', undefined);
});

test('a missing storefront does not guess a country or query Apple', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.replaceProperty(runningUpdate, 'channel', 'production-ios');
  await expect(create().check()).resolves.toEqual({
    status: 'unavailable',
    reason: 'storefrontUnavailable',
  });
  expect(mockCheckAppStore).not.toHaveBeenCalled();
  expect(mockGetRegion).not.toHaveBeenCalled();
});

test('cancelling while region is being resolved prevents update discovery', async () => {
  const controller = new AbortController();
  mockGetRegion.mockImplementationOnce(async () => {
    controller.abort();
    return 'CN';
  });
  await expect(create().check(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockCheckApk).not.toHaveBeenCalled();
});

test('only successful discovery can clear a withdrawn package failure', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const updates = create();
  mockCheckApk.mockRejectedValueOnce(new Error('Offline'));
  await expect(updates.check()).rejects.toThrow('Offline');
  expect(mockDownload.clearObsoleteFailure).not.toHaveBeenCalled();

  const controller = new AbortController();
  clock.mockReturnValue(now + 15 * 60 * 1000);
  mockCheckApk.mockImplementationOnce(async () => {
    controller.abort();
    return { data: gitcodeMetadata };
  });
  await expect(updates.check(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockDownload.clearObsoleteFailure).not.toHaveBeenCalled();

  mockCheckApk.mockResolvedValueOnce({ data: { ...gitcodeMetadata, assets: [] } });
  await expect(updates.check()).resolves.toEqual({ status: 'unavailable', reason: 'noRelease' });
  expect(mockDownload.clearObsoleteFailure).toHaveBeenCalledWith(null);
});

test('missing or malformed installed versions cannot produce an update decision', async () => {
  jest.replaceProperty(Application, 'nativeApplicationVersion', null);
  await expect(create().check()).resolves.toEqual({
    status: 'unavailable',
    reason: 'unknownVersion',
  });
  jest.replaceProperty(Application, 'nativeApplicationVersion', 'unknown');
  await expect(create().check()).rejects.toThrow('Invalid release version');
  expect(mockCheckApk).not.toHaveBeenCalled();
});

test.each(['preview', null, 'production-ios'])(
  'unconfigured Android channel %s stays disabled despite an OTA flag',
  async (channel) => {
    jest.replaceProperty(runningUpdate, 'channel', channel);
    const updates = create();
    expect(updates.isEnabled).toBe(false);
    await expect(updates.check()).resolves.toEqual({
      status: 'unavailable',
      reason: 'unsupported',
    });
    await expect(updates.download(apk)).rejects.toThrow('disabled');
    await expect(updates.install()).rejects.toThrow('disabled');
    await expect(updates.requestInstallPermission()).rejects.toThrow('disabled');
    expect(mockCheckApk).not.toHaveBeenCalled();
  },
);

test('the native Play channel ignores an enabled APK flag and cannot download or install APKs', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-google-play');
  const updates = create();
  const result = await updates.check();
  expect(result).toMatchObject({
    status: 'available',
    channel: 'google-play',
    id: 'google-play:20',
    latestVersion: null,
  });
  expect(mockCheckApk).not.toHaveBeenCalled();
  await expect(updates.download(apk)).rejects.toThrow('disabled');
  await expect(updates.install()).rejects.toThrow('disabled');
  await expect(updates.requestInstallPermission()).rejects.toThrow('disabled');
  if (result.status !== 'available') throw new Error('Expected store release');
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('No store handler'));
  await updates.openStore(result);
  expect(Linking.openURL).toHaveBeenNthCalledWith(1, 'market://details?id=com.example.app');
  expect(Linking.openURL).toHaveBeenNthCalledWith(
    2,
    'https://play.google.com/store/apps/details?id=com.example.app',
  );
});

test('Play check failure remains an error and a missing native module is not up-to-date', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-google-play');
  mockNative.checkPlayUpdate.mockRejectedValueOnce(new Error('Store unavailable'));
  await expect(create().check()).rejects.toThrow('Store unavailable');
  mockGetNative.mockReturnValue(null);
  await expect(create().check()).resolves.toEqual({
    status: 'unavailable',
    reason: 'nativeUnavailable',
  });
});

test('Play uses build numbers and does not infer a version name', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-google-play');
  mockNative.checkPlayUpdate.mockResolvedValue({ available: false, versionCode: 0 });
  await expect(create().check()).resolves.toEqual({ status: 'upToDate', currentVersion: '1.9.0' });
  mockNative.checkPlayUpdate.mockResolvedValue({ available: true, versionCode: 19 });
  await expect(create().check()).rejects.toThrow('Invalid Google Play update version');
});

test('iOS reads published store metadata and cannot invoke APK operations', async () => {
  mockGetStorefrontCountry.mockResolvedValue('CN');
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.replaceProperty(runningUpdate, 'channel', 'production-ios');
  mockCheckAppStore.mockResolvedValue({ status: 'upToDate', currentVersion: '1.9.0' });
  const updates = create();
  await updates.check();
  expect(mockCheckAppStore).toHaveBeenCalledWith('com.example.app', '1.9.0', 'CN', undefined);
  expect(mockCheckApk).not.toHaveBeenCalled();
  await expect(updates.download(apk)).rejects.toThrow('disabled');
});

test('development requires an explicit flag and never overrides another native channel', () => {
  jest.replaceProperty(globalThis, '__DEV__', true);
  jest.replaceProperty(runningUpdate, 'channel', null);
  expect(create().channel).toBe('apk');
  jest.replaceProperty(Constants.expoConfig!, 'extra', { isApkUpdatesEnabled: false });
  expect(create().channel).toBeNull();
});

test('native installation capability and verified readiness are required independently', async () => {
  const updates = create();
  mockNative.isApkInstallationEnabled.mockReturnValue(false);
  await expect(updates.download(apk)).rejects.toThrow('native module');
  mockNative.isApkInstallationEnabled.mockReturnValue(true);
  await expect(updates.install()).rejects.toThrow('No verified APK');
  await updates.download(apk);
  expect(mockAssertApk).toHaveBeenCalledWith(apk, '1.9.0');
  expect(mockDownload.download).toHaveBeenCalledWith(apk);
  expect(mockNative.installApk).not.toHaveBeenCalled();
  mockDownload.getDownload.mockReturnValue({ status: 'ready', release: apk });
  await expect(updates.install()).resolves.toBe('opened');
});

test('disposal joins the transfer and rejects further actions', async () => {
  const updates = create();
  await updates.dispose();
  expect(mockDownload.dispose).toHaveBeenCalledTimes(1);
  await expect(updates.download(apk)).rejects.toThrow('disabled');
  await expect(updates.check()).resolves.toMatchObject({ status: 'unavailable' });
});

test.each([
  ['missingPackage', 'verification'],
  ['incompatiblePackage', 'incompatiblePackage'],
  ['invalidPackage', 'incompatiblePackage'],
] as const)(
  'native %s rejection maps to %s, logs diagnostics, and leaves readiness',
  async (nativeResult, failureReason) => {
    mockDownload.getDownload.mockReturnValue({ status: 'ready', release: apk });
    mockNative.installApk.mockResolvedValueOnce(nativeResult);
    await expect(create().install()).resolves.toBe('invalidPackage');
    expect(mockDownload.invalidateReady).toHaveBeenCalledWith(failureReason);
    expect(mockLogger.warn).toHaveBeenCalledWith('APK installation package validation failed', {
      operation: 'apk.install',
      reasonCode: nativeResult,
    });
  },
);

test('openBrowserDownload validates the release and opens its APK URL on the APK channel', async () => {
  const updates = create();
  await updates.openBrowserDownload(apk);
  expect(mockAssertApk).toHaveBeenCalledWith(apk, '1.9.0');
  expect(Linking.openURL).toHaveBeenCalledWith(apk.downloadUrl);

  mockAssertApk.mockImplementationOnce(() => {
    throw new Error('Invalid APK release');
  });
  await expect(updates.openBrowserDownload(apk)).rejects.toThrow('Invalid APK release');
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
});

test.each(['production-google-play', 'production-domestic-stores', 'production-ios'] as const)(
  'openBrowserDownload rejects when APK updates are disabled on %s',
  async (channel) => {
    jest.replaceProperty(runningUpdate, 'channel', channel);
    const updates = create();
    await expect(updates.openBrowserDownload(apk)).rejects.toThrow('disabled');
    expect(Linking.openURL).not.toHaveBeenCalled();
  },
);

test('openBrowserDownload rejects after disposal', async () => {
  const updates = create();
  await updates.dispose();
  await expect(updates.openBrowserDownload(apk)).rejects.toThrow('disabled');
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('a cached store result can still open after backend recreation, but cannot redirect elsewhere', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-google-play');
  const result = await create().check();
  if (result.status !== 'available' || result.channel !== 'google-play')
    throw new Error('Expected Google Play release');
  const recreated = create();
  await recreated.openStore(result);
  await expect(
    recreated.openStore({ ...result, storeUrl: 'https://example.com/app.apk' }),
  ).rejects.toThrow('Invalid');
});

test.each(['honor', 'xiaomi', 'vivo'] as const)(
  '%s uses its native query rather than GitCode',
  async (store) => {
    jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
    mockNative.getDomesticStore.mockReturnValue(store);
    await expect(create().check()).resolves.toEqual({
      status: 'upToDate',
      currentVersion: '1.9.0',
    });
    expect(mockCheckNativeDomestic).toHaveBeenCalledWith(
      store,
      'com.example.app',
      '1.9.0',
      19,
      expect.any(AbortSignal),
    );
    expect(mockCheckApk).not.toHaveBeenCalled();
  },
);

test('checks and actions retain the single store resolved when the module is created', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const updates = create();
  mockNative.getDomesticStore.mockReturnValue('vivo');
  const result = await updates.check();
  expect(result).toMatchObject({ status: 'available', store: 'oppo' });
  await updates.check();
  if (result.status !== 'available') throw new Error('Expected store release');
  await updates.openStore(result);
  expect(mockNative.getDomesticStore).toHaveBeenCalledTimes(1);
  expect(mockCheckNativeDomestic).not.toHaveBeenCalled();
  expect(mockNative.openDomesticStore).toHaveBeenCalledWith('oppo');
});

test('disposing cancels an in-flight GitCode fallback query', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const updates = create();
  mockCheckApk.mockImplementationOnce(async (_baseUrl, { signal }: { signal: AbortSignal }) => {
    await updates.dispose();
    signal.throwIfAborted();
  });
  await expect(updates.check()).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockNative.openDomesticStore).not.toHaveBeenCalled();
});

test.each([
  new HttpError('Service unavailable', { kind: 'http', status: 503 }),
  new HttpError('Offline', { kind: 'network' }),
])('cools down failed APK checks and recovers when the deadline expires: %s', async (error) => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const updates = create();
  mockCheckApk.mockRejectedValueOnce(error);
  await expect(updates.check()).rejects.toBe(error);
  for (let count = 0; count < 3; count++) await expect(updates.check()).rejects.toBe(error);
  expect(mockCheckApk).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(now + 15 * 60 * 1000);
  await expect(updates.check()).resolves.toMatchObject({ status: 'available' });
  expect(mockCheckApk).toHaveBeenCalledTimes(2);
  await updates.dispose();
});

test('does not cool down a check cancelled by its caller', async () => {
  const updates = create();
  const controller = new AbortController();
  mockCheckApk.mockImplementationOnce(async () => {
    controller.abort();
    controller.signal.throwIfAborted();
  });
  await expect(updates.check(controller.signal)).rejects.toThrow();
  await expect(updates.check()).resolves.toMatchObject({ status: 'available' });
  expect(mockCheckApk).toHaveBeenCalledTimes(2);
  await updates.dispose();
});

test('applies the same release failure cooldown to OPPO GitCode checks', async () => {
  jest.replaceProperty(runningUpdate, 'channel', 'production-domestic-stores');
  const updates = create();
  const error = new HttpError('Offline', { kind: 'network' });
  mockCheckApk.mockRejectedValueOnce(error);
  await expect(updates.check()).rejects.toBe(error);
  await expect(updates.check()).rejects.toBe(error);
  expect(mockCheckApk).toHaveBeenCalledTimes(1);
  await updates.dispose();
});

test('allows manual forced checks to bypass failure cooldown and isolates cooldown per source', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  let region: NetworkRegion = 'CN';
  mockGetRegion.mockImplementation(async () => region);
  const updates = create();
  const error = new HttpError('Offline', { kind: 'network' });
  mockCheckApk.mockRejectedValueOnce(error);

  await expect(updates.check()).rejects.toBe(error);
  expect(mockCheckApk.mock.calls[0]?.[0]).toBe(gitcodeApi);

  // Passive retry for the same source stays in cooldown, while switching region tries github.
  await expect(updates.check()).rejects.toBe(error);
  expect(mockCheckApk).toHaveBeenCalledTimes(1);
  region = 'GLOBAL';
  await expect(updates.check()).resolves.toMatchObject({ status: 'available' });
  expect(mockCheckApk).toHaveBeenCalledTimes(2);
  expect(mockCheckApk.mock.calls[1]?.[0]).toBe(githubApi);

  // Switching back to CN recovers immediately when triggered manually with { force: true }.
  region = 'CN';
  await expect(updates.check()).rejects.toBe(error);
  await expect(updates.check(undefined, { force: true })).resolves.toMatchObject({
    status: 'available',
  });
  expect(mockCheckApk).toHaveBeenCalledTimes(3);
  clock.mockRestore();
  await updates.dispose();
});

test.each([
  ['delta-seconds', '120', 120_000],
  ['HTTP-date', 'Thu, 01 Jan 2026 00:30:00 GMT', 30 * 60_000],
  ['an excessive delay', '999999', 60 * 60_000],
] as const)(
  'honors Retry-After for %s even for forced checks',
  async (_format, retryAfter, delay) => {
    const now = Date.UTC(2026, 0, 1);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const updates = create();
    const error = rateLimit(retryAfter);
    mockCheckApk.mockRejectedValueOnce(error).mockRejectedValueOnce(error);

    await expect(updates.check()).rejects.toBe(error);
    clock.mockReturnValue(now + delay - 1);
    await expect(updates.check()).rejects.toBe(error);
    await expect(updates.check(undefined, { force: true })).rejects.toBe(error);
    expect(mockCheckApk).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(now + delay);
    await expect(updates.check()).resolves.toMatchObject({ status: 'available' });
    expect(mockCheckApk).toHaveBeenCalledTimes(3);
    await updates.dispose();
  },
);

test.each(['invalid', '-1', '1.5', '2099-01-01T00:00:00Z'])(
  'treats malformed Retry-After %s as local cooldown',
  async (retryAfter) => {
    const updates = create();
    const error = rateLimit(retryAfter);
    mockCheckApk.mockRejectedValueOnce(error).mockRejectedValueOnce(error);

    await expect(updates.check()).rejects.toBe(error);
    await expect(updates.check()).rejects.toBe(error);
    expect(mockCheckApk).toHaveBeenCalledTimes(2);
    await expect(updates.check(undefined, { force: true })).resolves.toMatchObject({
      status: 'available',
    });
    expect(mockCheckApk).toHaveBeenCalledTimes(3);
    await updates.dispose();
  },
);

test.each(['0', 'Wed, 31 Dec 2025 23:59:59 GMT'])(
  'retries immediately when Retry-After %s has already elapsed',
  async (retryAfter) => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
    const updates = create();
    const error = rateLimit(retryAfter);
    mockCheckApk.mockRejectedValueOnce(error).mockRejectedValueOnce(error);

    await expect(updates.check()).rejects.toMatchObject({ status: 429 });
    await expect(updates.check()).resolves.toMatchObject({ status: 'available' });
    expect(mockCheckApk).toHaveBeenCalledTimes(3);
    await updates.dispose();
  },
);

test('a concurrent check completing later cannot clear an active server deadline', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
  const updates = create();
  const error = rateLimit('120');
  let finishCheck!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishCheck = resolve;
  });
  mockCheckApk
    .mockImplementationOnce(async () => {
      await pending;
      return { data: gitcodeMetadata };
    })
    .mockRejectedValueOnce(error)
    .mockRejectedValueOnce(error);

  const first = updates.check();
  await expect(updates.check()).rejects.toBe(error);
  finishCheck();
  await expect(first).resolves.toMatchObject({ status: 'available' });

  await expect(updates.check(undefined, { force: true })).rejects.toBe(error);
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([gitcodeApi, gitcodeApi, githubApi]);
  await updates.dispose();
});

test('retries the 60-second alternate after its deadline while the primary is still rate limited', async () => {
  const now = Date.UTC(2026, 0, 1);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const primaryError = rateLimit('120');
  mockCheckApk.mockRejectedValueOnce(primaryError).mockRejectedValueOnce(rateLimit('60'));
  const updates = create();

  await expect(updates.check()).rejects.toBe(primaryError);
  clock.mockReturnValue(now + 59_000);
  await expect(updates.check(undefined, { force: true })).rejects.toBe(primaryError);
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([gitcodeApi, githubApi]);

  clock.mockReturnValue(now + 61_000);
  await expect(updates.check(undefined, { force: true })).resolves.toEqual({
    status: 'available',
    ...githubApk,
  });
  clock.mockReturnValue(now + 119_999);
  await expect(updates.check()).resolves.toEqual({ status: 'available', ...githubApk });
  clock.mockReturnValue(now + 120_000);
  await expect(updates.check()).resolves.toEqual({ status: 'available', ...apk });
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([
    gitcodeApi,
    githubApi,
    githubApi,
    githubApi,
    gitcodeApi,
  ]);
});

test('keeps the primary server deadline when the alternate fails with a 503', async () => {
  const now = Date.UTC(2026, 0, 1);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const unavailable = new HttpError('Service unavailable', { kind: 'http', status: 503 });
  mockCheckApk.mockRejectedValueOnce(rateLimit('120')).mockRejectedValueOnce(unavailable);
  const updates = create();

  await expect(updates.check()).rejects.toBe(unavailable);
  clock.mockReturnValue(now + 61_000);
  await expect(updates.check()).rejects.toBe(unavailable);
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([gitcodeApi, githubApi]);
  await expect(updates.check(undefined, { force: true })).resolves.toEqual({
    status: 'available',
    ...githubApk,
  });
  clock.mockReturnValue(now + 120_000);
  await expect(updates.check()).resolves.toEqual({ status: 'available', ...apk });
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([
    gitcodeApi,
    githubApi,
    githubApi,
    gitcodeApi,
  ]);
});

test('skips the alternate if the primary returns another 429 before the alternate deadline', async () => {
  const now = Date.UTC(2026, 0, 1);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const alternateError = rateLimit('120');
  mockCheckApk
    .mockRejectedValueOnce(rateLimit('60'))
    .mockRejectedValueOnce(alternateError)
    .mockRejectedValueOnce(rateLimit('80'));
  const updates = create();

  await expect(updates.check()).rejects.toBe(alternateError);
  clock.mockReturnValue(now + 61_000);
  await expect(updates.check(undefined, { force: true })).rejects.toMatchObject({ status: 429 });
  expect(mockCheckApk.mock.calls.map(([url]) => url)).toEqual([gitcodeApi, githubApi, gitcodeApi]);

  clock.mockReturnValue(now + 120_000);
  await expect(updates.check()).resolves.toEqual({ status: 'available', ...githubApk });
  expect(mockCheckApk.mock.calls[3]?.[0]).toBe(githubApi);
});

test('exposes installed version, in-flight check handle, and broadcasts settled non-aborted check results', async () => {
  const updates = create();
  expect(updates.getInstalledVersion()).toEqual({ version: '1.9.0', buildNumber: 19 });
  expect(updates.getDomesticStore()).toBeNull();
  expect(updates.getLatestCheck()).toBeNull();
  expect(updates.getLastCheckSnapshot()).toBeNull();
  expect(updates.getInFlightCheck()).toBeNull();

  const received: unknown[] = [];
  const unsubscribe = updates.subscribeCheck((result) => received.push(result));

  const pending = Promise.withResolvers<{ data: typeof gitcodeMetadata }>();
  mockCheckApk.mockReturnValueOnce(pending.promise);
  const request = updates.check();
  expect(updates.getInFlightCheck()).not.toBeNull();
  pending.resolve({ data: gitcodeMetadata });
  const result = await request;

  expect(updates.getInFlightCheck()).toBeNull();
  expect(updates.getLatestCheck()).toEqual(result);
  expect(updates.getLastCheckSnapshot()?.result).toEqual(result);
  expect(received).toEqual([result]);

  // Failed and aborted checks neither overwrite lastCheck nor notify listeners.
  const controller = new AbortController();
  mockCheckApk.mockImplementationOnce(async () => {
    controller.abort();
    controller.signal.throwIfAborted();
  });
  await expect(updates.check(controller.signal)).rejects.toThrow();
  expect(updates.getInFlightCheck()).toBeNull();
  expect(received).toHaveLength(1);

  unsubscribe();
  await updates.dispose();
});
