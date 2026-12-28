import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import { getLocales } from 'expo-localization';
import { Platform } from 'react-native';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { peekDatabaseDirectory } from '@/backend/data/storage/storagePaths';
import { runningUpdate } from '@/backend/services/appUpdate';

import type { DiagnosticWarning } from './types';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const DATABASE_FILE_NAMES = [
  'cherry.db',
  'cherry.db-wal',
  'pi-agent.db',
  'pi-agent.db-wal',
] as const;

type DiskSpaceBucket = '<100MB' | '100MB-500MB' | '500MB-2GB' | '2GB-10GB' | '>=10GB' | 'unknown';
type DatabaseFileSizeBucket =
  | 'missing'
  | '<1MB'
  | '1MB-10MB'
  | '10MB-50MB'
  | '50MB-200MB'
  | '>=200MB'
  | 'unknown';

function bucketDiskSpace(bytes: unknown): DiskSpaceBucket {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'unknown';
  if (bytes < 100 * MB) return '<100MB';
  if (bytes < 500 * MB) return '100MB-500MB';
  if (bytes < 2 * GB) return '500MB-2GB';
  if (bytes < 10 * GB) return '2GB-10GB';
  return '>=10GB';
}

function bucketDatabaseFileSize(bytes: unknown): DatabaseFileSizeBucket {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'unknown';
  if (bytes < MB) return '<1MB';
  if (bytes < 10 * MB) return '1MB-10MB';
  if (bytes < 50 * MB) return '10MB-50MB';
  if (bytes < 200 * MB) return '50MB-200MB';
  return '>=200MB';
}

/** Coarse disk and database size buckets without opening SQLite or exposing exact byte counts. */
export function collectDiagnosticStorageSummary() {
  let availableDiskSpaceBucket: DiskSpaceBucket = 'unknown';
  try {
    availableDiskSpaceBucket = bucketDiskSpace(Paths.availableDiskSpace);
  } catch {
    availableDiskSpaceBucket = 'unknown';
  }
  const databases: Record<(typeof DATABASE_FILE_NAMES)[number], DatabaseFileSizeBucket> = {
    'cherry.db': 'unknown',
    'cherry.db-wal': 'unknown',
    'pi-agent.db': 'unknown',
    'pi-agent.db-wal': 'unknown',
  };
  try {
    const dbDir = peekDatabaseDirectory();
    if (dbDir) {
      for (const name of DATABASE_FILE_NAMES) {
        try {
          const file = new File(dbDir, name);
          databases[name] = file.exists ? bucketDatabaseFileSize(file.size) : 'missing';
        } catch {
          databases[name] = 'unknown';
        }
      }
    }
  } catch {
    // Storage boot metadata may be unavailable during early startup failure recovery.
  }
  return {
    availableDiskSpaceBucket,
    databases,
    storageFrozen: storageMutationGate.isFrozen,
  };
}

function collectValue<T>(warnings: Set<DiagnosticWarning>, read: () => T): T | undefined {
  try {
    return read();
  } catch {
    warnings.add('system_info_unavailable');
    return undefined;
  }
}

export function collectDiagnosticSystemInfo(warnings: Set<DiagnosticWarning>) {
  return {
    application: collectValue(warnings, () => ({
      isPackaged: !__DEV__,
      name: Constants.expoConfig?.name ?? 'Cherry Studio',
      version: Application.nativeApplicationVersion ?? 'unknown',
      buildNumber: Application.nativeBuildVersion,
      profile: ['development', 'development-simulator', 'preview', 'production'].includes(
        Constants.expoConfig?.extra?.sentryEnvironment,
      )
        ? Constants.expoConfig?.extra?.sentryEnvironment
        : 'unknown',
    })),
    device: collectValue(warnings, () => ({
      model: Device.modelName,
      modelId: Device.modelId,
      isPhysicalDevice: Device.isDevice,
    })),
    operatingSystem: {
      arch: collectValue(warnings, () => Device.supportedCpuArchitectures?.join(',') ?? 'unknown'),
      locale: collectValue(warnings, () => getLocales()[0]?.languageTag ?? 'unknown'),
      platform: Platform.OS,
      release: String(Platform.Version),
      timezone: collectValue(warnings, () => Intl.DateTimeFormat().resolvedOptions().timeZone),
    },
    runtime: {
      expo: Constants.expoConfig?.sdkVersion,
      runtimeVersion: runningUpdate.runtimeVersion,
      updateId: runningUpdate.updateId,
      updateChannel: runningUpdate.channel,
      isEmbeddedLaunch: runningUpdate.isEmbeddedLaunch,
      reactNative: Platform.constants.reactNativeVersion,
      hermes: 'HermesInternal' in globalThis,
    },
  };
}
