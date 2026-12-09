import * as SecureStore from 'expo-secure-store';
import * as z from 'zod';

import {
  BackupError,
  type CloudBackupProvider,
  type CloudBackupSettingsSnapshot,
  DEFAULT_S3_BACKUP_ROOT,
  DEFAULT_WEBDAV_BACKUP_PATH,
  type S3BackupConfig,
  type S3BackupConfigSummary,
  type SaveS3BackupConfigInput,
  type SaveWebDavBackupConfigInput,
  type WebDavBackupConfig,
  type WebDavBackupConfigSummary,
} from '@/shared/contracts/backup';
import { profileScopedName } from '@/shared/data/activeProfile';

export const DEFAULT_WEBDAV_PATH = DEFAULT_WEBDAV_BACKUP_PATH;
export const DEFAULT_S3_ROOT = DEFAULT_S3_BACKUP_ROOT;

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const MOBILE_BACKUP_ARCHIVE_NAME_PATTERN = /^cherry-mobile-[A-Za-z0-9._-]+\.zip$/;

const StoredWebDavConfigSchema = z.strictObject({
  url: z.string().min(1),
  username: z.string(),
  password: z.string(),
  path: z.string().min(1),
  lastBackupAt: z.string().nullable().optional(),
});

const StoredS3ConfigSchema = z.strictObject({
  endpoint: z.string().min(1),
  region: z.string().min(1),
  bucket: z.string().min(1),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  root: z.string(),
  lastBackupAt: z.string().nullable().optional(),
});

export interface StoredWebDavBackupConfig extends WebDavBackupConfig {
  lastBackupAt: string | null;
}

export interface StoredS3BackupConfig extends S3BackupConfig {
  lastBackupAt: string | null;
}

function webdavStorageKey(): string {
  return profileScopedName('backup.cloud.webdav');
}

function s3StorageKey(): string {
  return profileScopedName('backup.cloud.s3');
}

export function isMobileBackupArchiveName(name: string): boolean {
  return MOBILE_BACKUP_ARCHIVE_NAME_PATTERN.test(name) && !name.includes('..');
}

function normalizeHttpBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new BackupError('cloud-config', 'Server URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BackupError('cloud-config', 'Server URL is invalid.');
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new BackupError('cloud-config', 'Server URL must be an HTTP or HTTPS base URL.');
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function normalizeWebDavPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return DEFAULT_WEBDAV_PATH;
  const segments = trimmed
    .replace(/\/+/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new BackupError('cloud-config', 'Invalid WebDAV directory path.');
  }
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

function normalizeS3Root(rawRoot: string): string {
  const trimmed = rawRoot.trim();
  if (!trimmed) return DEFAULT_S3_ROOT;
  const segments = trimmed
    .replace(/\/+/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new BackupError('cloud-config', 'Invalid S3 root prefix.');
  }
  return segments.join('/');
}

export function normalizeWebDavInput(
  input: SaveWebDavBackupConfigInput,
  existing?: StoredWebDavBackupConfig | null,
): StoredWebDavBackupConfig {
  const url = normalizeHttpBaseUrl(input.url);
  const path = normalizeWebDavPath(input.path);
  const username = input.username.trim();
  const password =
    input.password !== undefined && input.password.length > 0
      ? input.password
      : (existing?.password ?? '');
  const sameDestination =
    existing != null &&
    existing.url === url &&
    existing.path === path &&
    existing.username === username;
  return {
    url,
    username,
    password,
    path,
    lastBackupAt: sameDestination ? existing.lastBackupAt : null,
  };
}

export function normalizeS3Input(
  input: SaveS3BackupConfigInput,
  existing?: StoredS3BackupConfig | null,
): StoredS3BackupConfig {
  const endpoint = normalizeHttpBaseUrl(input.endpoint);
  const region = input.region.trim();
  const bucket = input.bucket.trim();
  const accessKeyId = input.accessKeyId.trim();
  const secretAccessKey =
    input.secretAccessKey !== undefined && input.secretAccessKey.length > 0
      ? input.secretAccessKey
      : (existing?.secretAccessKey ?? '');
  if (!region || !bucket || !accessKeyId || !secretAccessKey || /[\s/]/.test(bucket)) {
    throw new BackupError('cloud-config', 'Incomplete S3 configuration.');
  }
  const root = normalizeS3Root(input.root);
  const sameDestination =
    existing != null &&
    existing.endpoint === endpoint &&
    existing.region === region &&
    existing.bucket === bucket &&
    existing.root === root;
  return {
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    root,
    lastBackupAt: sameDestination ? existing.lastBackupAt : null,
  };
}

export function toWebDavSummary(config: StoredWebDavBackupConfig): WebDavBackupConfigSummary {
  return {
    url: config.url,
    username: config.username,
    hasPassword: config.password.length > 0,
    path: config.path,
    lastBackupAt: config.lastBackupAt,
  };
}

export function toS3Summary(config: StoredS3BackupConfig): S3BackupConfigSummary {
  return {
    endpoint: config.endpoint,
    region: config.region,
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    hasSecretAccessKey: config.secretAccessKey.length > 0,
    root: config.root,
    lastBackupAt: config.lastBackupAt,
  };
}

async function readSecureJson(key: string): Promise<unknown | null> {
  let raw: string | null;
  try {
    raw = await SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS);
  } catch {
    throw new BackupError('storage', 'Failed to read cloud backup configuration.');
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function writeSecureJson(key: string, value: unknown | null): Promise<void> {
  try {
    if (value === null) {
      await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
    } else {
      await SecureStore.setItemAsync(key, JSON.stringify(value), SECURE_STORE_OPTIONS);
    }
  } catch {
    throw new BackupError('storage', 'Failed to persist cloud backup configuration.');
  }
}

export async function readWebDavConfig(): Promise<StoredWebDavBackupConfig | null> {
  const parsed = StoredWebDavConfigSchema.safeParse(await readSecureJson(webdavStorageKey()));
  if (!parsed.success) return null;
  return {
    ...parsed.data,
    lastBackupAt: parsed.data.lastBackupAt ?? null,
  };
}

export async function writeWebDavConfig(config: StoredWebDavBackupConfig): Promise<void> {
  await writeSecureJson(webdavStorageKey(), config);
}

export async function deleteWebDavConfig(): Promise<void> {
  await writeSecureJson(webdavStorageKey(), null);
}

export async function readS3Config(): Promise<StoredS3BackupConfig | null> {
  const parsed = StoredS3ConfigSchema.safeParse(await readSecureJson(s3StorageKey()));
  if (!parsed.success) return null;
  return {
    ...parsed.data,
    lastBackupAt: parsed.data.lastBackupAt ?? null,
  };
}

export async function writeS3Config(config: StoredS3BackupConfig): Promise<void> {
  await writeSecureJson(s3StorageKey(), config);
}

export async function deleteS3Config(): Promise<void> {
  await writeSecureJson(s3StorageKey(), null);
}

export async function touchCloudLastBackupAt(
  provider: CloudBackupProvider,
  isoTimestamp: string,
): Promise<void> {
  if (provider === 'webdav') {
    const existing = await readWebDavConfig();
    if (!existing) return;
    await writeWebDavConfig({ ...existing, lastBackupAt: isoTimestamp });
    return;
  }
  const existing = await readS3Config();
  if (!existing) return;
  await writeS3Config({ ...existing, lastBackupAt: isoTimestamp });
}

export async function readCloudSettingsSnapshot(): Promise<CloudBackupSettingsSnapshot> {
  const [webdav, s3] = await Promise.all([readWebDavConfig(), readS3Config()]);
  return {
    webdav: webdav ? toWebDavSummary(webdav) : null,
    s3: s3 ? toS3Summary(s3) : null,
  };
}
