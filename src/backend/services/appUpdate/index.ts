import { loggerService } from '@logger';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Linking, Platform } from 'react-native';

import { Emitter } from '@/backend/core/lifecycle/event';
import { isHttpError } from '@/backend/services/http';
import type { NetworkRegion } from '@/backend/services/region';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import {
  type AppUpdateModule,
  type AppUpdateResult,
  type DomesticAppStore,
} from '@/shared/contracts/appUpdate';
import { tryParseReleaseVersion } from '@/shared/utils/releaseVersion';

import { getNativeAppStoreUpdate, getNativeAppUpdate } from '../../../../modules/app-update';
import {
  type ApkReleaseSource,
  apkRetryAfterDeadline,
  assertApkRelease,
  checkApkReleaseWithSource,
} from './apkRelease';
import { checkAppStoreRelease } from './appStoreRelease';
import { resolveAppUpdateChannel } from './appUpdateChannel';
import { createApkDownload } from './createApkDownload';
import { createMinimumVersionPolicy } from './minimumSupportedVersion';
import { checkNativeDomesticStoreRelease } from './nativeDomesticStoreRelease';
import { readReleaseNotes } from './releaseNotes';
import { parseReleaseVersion } from './releaseVersion';
import { runningUpdate } from './runningUpdate';

const CHECK_FAILURE_COOLDOWN_MS = 15 * 60 * 1000;
const logger = loggerService.withContext('AppUpdate');

function apkCheckCooldown(error: unknown, now: number) {
  const retryAfterUntil = apkRetryAfterDeadline(error, now);
  return {
    error,
    retryAt: retryAfterUntil ?? now + CHECK_FAILURE_COOLDOWN_MS,
    hasServerDeadline: retryAfterUntil !== undefined,
  };
}

export type AppUpdateCheckSnapshot = Readonly<{
  result: AppUpdateResult;
  checkedAt: number;
}>;

export type AppUpdateBackendService = AppUpdateModule & {
  dispose(): Promise<void>;
  getDomesticStore(): DomesticAppStore | null;
  getInstalledVersion(): { version: string | null; buildNumber: number | null };
  getLastCheckSnapshot(): AppUpdateCheckSnapshot | null;
  getInFlightCheck(): Promise<AppUpdateResult> | null;
};

export function createAppUpdateModule(dependencies: {
  getRegion(): Promise<NetworkRegion | null>;
  requestInstallPermission: () => Promise<boolean>;
}): AppUpdateBackendService {
  const channel = resolveAppUpdateChannel(
    Platform.OS,
    runningUpdate.channel,
    __DEV__ && Constants.expoConfig?.extra?.isApkUpdatesEnabled === true,
  );
  const download = createApkDownload();
  const lifetime = new AbortController();
  const checkResults = new Emitter<AppUpdateResult>();
  let lastCheck: AppUpdateCheckSnapshot | null = null;
  let inFlightCheck: Promise<AppUpdateResult> | null = null;
  let store: DomesticAppStore | null = null;
  if (channel === 'domestic-stores') {
    try {
      store = getNativeAppUpdate()?.getDomesticStore() ?? null;
    } catch (error) {
      logger.warn('Domestic store resolution is unavailable', error as Error);
    }
  }
  let installation: ReturnType<AppUpdateModule['install']> | undefined;
  const failedChecks = new Map<ApkReleaseSource, ReturnType<typeof apkCheckCooldown>>();

  function requireApk() {
    if (lifetime.signal.aborted || channel !== 'apk')
      throw new Error('APK updates are disabled for this distribution');
    const native = getNativeAppUpdate();
    if (!native?.isApkInstallationEnabled())
      throw new Error('APK installation native module is unavailable');
    return native;
  }

  async function checkApk(
    currentVersion: string,
    source: ApkReleaseSource,
    signal?: AbortSignal,
    force = false,
  ) {
    return checkApkReleaseWithSource(
      currentVersion,
      source,
      signal,
      async (mirror, fetchRelease) => {
        const failedCheck = failedChecks.get(mirror);
        if (
          failedCheck &&
          (!force || failedCheck.hasServerDeadline) &&
          Date.now() < failedCheck.retryAt
        ) {
          throw failedCheck.error;
        }
        try {
          const release = await fetchRelease();
          signal?.throwIfAborted();
          if (failedChecks.get(mirror) === failedCheck) failedChecks.delete(mirror);
          return release;
        } catch (error) {
          if (
            !signal?.aborted &&
            !lifetime.signal.aborted &&
            !(isHttpError(error) && error.kind === 'cancelled')
          ) {
            const now = Date.now();
            const cooldown = apkCheckCooldown(error, now);
            const latestFailure = failedChecks.get(mirror);
            if (
              !latestFailure?.hasServerDeadline ||
              latestFailure.retryAt <= now ||
              (cooldown.hasServerDeadline && cooldown.retryAt > latestFailure.retryAt)
            ) {
              failedChecks.set(mirror, cooldown);
            }
          }
          throw error;
        }
      },
    );
  }

  async function runCheck(
    signal?: AbortSignal,
    options?: { force?: boolean },
  ): Promise<AppUpdateResult> {
    signal?.throwIfAborted();
    if (lifetime.signal.aborted || !channel)
      return { status: 'unavailable', reason: 'unsupported' };
    const currentVersion = Application.nativeApplicationVersion?.trim();
    if (!currentVersion) return { status: 'unavailable', reason: 'unknownVersion' };
    parseReleaseVersion(currentVersion);
    if (channel === 'apk') {
      if (!getNativeAppUpdate()?.isApkInstallationEnabled()) {
        return { status: 'unavailable', reason: 'nativeUnavailable' };
      }
      const region = await dependencies.getRegion();
      signal?.throwIfAborted();
      if (lifetime.signal.aborted) return { status: 'unavailable', reason: 'unsupported' };
      const { result } = await checkApk(
        currentVersion,
        region === 'GLOBAL' ? 'github' : 'gitcode',
        signal,
        options?.force,
      );
      signal?.throwIfAborted();
      download.clearObsoleteFailure(result.status === 'available' ? result.id : null);
      return result;
    }
    if (!Application.applicationId) return { status: 'unavailable', reason: 'unknownVersion' };
    if (channel === 'domestic-stores') {
      if (!store) return { status: 'unavailable', reason: 'nativeUnavailable' };
      const linked = linkAbortSignals(signal ? [lifetime.signal, signal] : [lifetime.signal]);
      try {
        let result: AppUpdateResult;
        if (store === 'oppo') {
          const { source, result: release } = await checkApk(
            currentVersion,
            'gitcode',
            linked.signal,
            options?.force,
          );
          result =
            release.status === 'available'
              ? {
                  status: 'available',
                  channel,
                  store,
                  id: `domestic-stores:${store}:${release.id}`,
                  currentVersion,
                  latestVersion: release.latestVersion,
                  notes: release.notes,
                  notesSource: source,
                }
              : release;
        } else {
          const currentBuild = Number(Application.nativeBuildVersion);
          if (!Number.isSafeInteger(currentBuild) || currentBuild <= 0)
            return { status: 'unavailable', reason: 'unknownVersion' };
          result = await checkNativeDomesticStoreRelease(
            store,
            Application.applicationId,
            currentVersion,
            currentBuild,
            linked.signal,
          );
        }
        linked.signal.throwIfAborted();
        return result;
      } finally {
        linked.dispose();
      }
    }
    if (channel === 'google-play') {
      const native = getNativeAppUpdate();
      if (!native) return { status: 'unavailable', reason: 'nativeUnavailable' };
      const update = await native.checkPlayUpdate();
      signal?.throwIfAborted();
      if (!update.available) return { status: 'upToDate', currentVersion };
      const currentBuild = Number(Application.nativeBuildVersion);
      if (!Number.isSafeInteger(currentBuild) || currentBuild <= 0) {
        return { status: 'unavailable', reason: 'unknownVersion' };
      }
      if (!Number.isSafeInteger(update.versionCode) || update.versionCode <= currentBuild) {
        throw new Error('Invalid Google Play update version');
      }
      return {
        status: 'available',
        channel,
        id: `google-play:${update.versionCode}`,
        currentVersion,
        latestVersion: null,
        notes: null,
        storeUrl: `https://play.google.com/store/apps/details?id=${Application.applicationId}`,
      };
    }
    const storeUpdate = getNativeAppStoreUpdate();
    if (!storeUpdate) return { status: 'unavailable', reason: 'nativeUnavailable' };
    const country = await storeUpdate.getStorefrontCountry();
    signal?.throwIfAborted();
    if (lifetime.signal.aborted) return { status: 'unavailable', reason: 'unsupported' };
    if (!country) return { status: 'unavailable', reason: 'storefrontUnavailable' };
    return checkAppStoreRelease(Application.applicationId, currentVersion, country, signal);
  }

  return {
    ...createMinimumVersionPolicy(Application.nativeApplicationVersion, lifetime.signal),
    channel,
    isEnabled: channel !== null,
    async check(signal, options): Promise<AppUpdateResult> {
      const work = runCheck(signal, options).then((result) => {
        if (!lifetime.signal.aborted && !signal?.aborted) {
          lastCheck = { result, checkedAt: Date.now() };
          checkResults.fire(result);
        }
        return result;
      });
      inFlightCheck = work;
      try {
        return await work;
      } finally {
        if (inFlightCheck === work) inFlightCheck = null;
      }
    },
    getDomesticStore: () => store,
    getInstalledVersion() {
      const rawBuild = Number(Application.nativeBuildVersion);
      return {
        version: tryParseReleaseVersion(Application.nativeApplicationVersion),
        buildNumber: Number.isSafeInteger(rawBuild) && rawBuild > 0 ? rawBuild : null,
      };
    },
    getLatestCheck: () => lastCheck?.result ?? null,
    getLastCheckSnapshot: () => lastCheck,
    getInFlightCheck: () => inFlightCheck,
    subscribeCheck(listener) {
      const subscription = checkResults.event(listener);
      return () => subscription.dispose();
    },
    async openStore(release) {
      if (lifetime.signal.aborted || release.channel === 'apk' || release.channel !== channel) {
        throw new Error('Invalid store update action');
      }
      if (release.channel === 'domestic-stores') {
        const native = getNativeAppUpdate();
        if (!native || release.store !== store) {
          throw new Error('The requested domestic store is unavailable');
        }
        await native.openDomesticStore(release.store);
        return;
      }
      if (channel === 'google-play') {
        if (
          !Application.applicationId ||
          release.storeUrl !==
            `https://play.google.com/store/apps/details?id=${Application.applicationId}`
        ) {
          throw new Error('Invalid Google Play URL');
        }
        try {
          await Linking.openURL(`market://details?id=${Application.applicationId}`);
          return;
        } catch {
          /* Fall back to the official web listing when no market handler is available. */
        }
      } else {
        const match = /^app-store:(\d+):/.exec(release.id);
        if (
          !match ||
          !/^https:\/\/apps\.apple\.com\/[a-z]{2}\/app\/id\d+$/.test(release.storeUrl) ||
          !release.storeUrl.endsWith(`/id${match[1]}`)
        )
          throw new Error('Invalid App Store URL');
      }
      await Linking.openURL(release.storeUrl);
    },
    async openBrowserDownload(release) {
      requireApk();
      assertApkRelease(release, Application.nativeApplicationVersion?.trim() ?? '');
      await Linking.openURL(release.downloadUrl);
    },
    async download(release) {
      requireApk();
      assertApkRelease(release, Application.nativeApplicationVersion?.trim() ?? '');
      await download.download(release);
    },
    releaseNotes: (...args) => readReleaseNotes(...args),
    cancelDownload: download.cancelDownload,
    getDownload: download.getDownload,
    subscribeDownload: download.subscribeDownload,
    async install() {
      const native = requireApk();
      if (installation) return installation;
      const currentDownload = download.getDownload();
      if (currentDownload.status !== 'ready') throw new Error('No verified APK is ready');
      installation = native
        .installApk()
        .then((result) => {
          if (result === 'opened' || result === 'permissionRequired') return result;
          logger.warn('APK installation package validation failed', {
            operation: 'apk.install',
            reasonCode: result,
          });
          download.invalidateReady(
            result === 'missingPackage' ? 'verification' : 'incompatiblePackage',
          );
          return 'invalidPackage' as const;
        })
        .finally(() => {
          installation = undefined;
        });
      return installation;
    },
    async requestInstallPermission() {
      requireApk();
      return dependencies.requestInstallPermission();
    },
    async dispose() {
      lifetime.abort();
      checkResults.dispose();
      await download.dispose();
      await installation?.catch(() => {});
    },
  };
}

export { createAppUpdateNotificationSource } from './notificationSource';
export { runningUpdate } from './runningUpdate';
