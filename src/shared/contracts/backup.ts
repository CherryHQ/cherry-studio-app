export type BackupErrorCode =
  | 'unavailable'
  | 'busy'
  | 'cancelled'
  | 'invalid'
  | 'incompatible'
  /** An enterprise backup selected outside the identity it was exported from. */
  | 'other-account'
  | 'too-large'
  | 'disk-space'
  | 'missing-files'
  | 'storage'
  | 'restart-required'
  | 'cloud-config'
  | 'cloud-auth'
  | 'cloud-not-found'
  | 'cloud-payload-too-large'
  | 'cloud-network';

export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface BackupPreview {
  id: string;
  createdAt: string;
  appVersion: string;
  platform: string;
  sessions: number;
  messages: number;
  files: number;
  /** Size of the archive file. */
  bytes: number;
  pluginConnections: number;
}

/** A finished export waiting for the user to save or share it. */
export interface BackupExport {
  uri: string;
  filename: string;
  sessions: number;
  messages: number;
  files: number;
  /** Size of the archive file. */
  bytes: number;
}

/** How the latest restore attempt ended; reported once, on the first boot that settles it. */
export type RestoreOutcome = 'restored' | 'rolled-back';

export interface BackupState {
  phase:
    | 'idle'
    | 'capturing'
    | 'packing'
    | 'uploading'
    | 'downloading'
    | 'exported'
    | 'validating'
    | 'ready'
    | 'staging'
    | 'restart-required';
  completed: number;
  total: number;
  /** Set while `phase` is `exported`. */
  exported?: BackupExport;
  /** Set while `phase` is `ready`. */
  preview?: BackupPreview;
}

export type CloudBackupProvider = 'webdav' | 's3';

export const DEFAULT_WEBDAV_BACKUP_PATH = '/cherry-mobile';
export const DEFAULT_S3_BACKUP_ROOT = 'cherry-mobile';

export function normalizeCloudBackupServerUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl.trim());
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function normalizeS3RootInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_S3_BACKUP_ROOT;
  const segments = trimmed.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new BackupError('cloud-config', 'Invalid S3 root prefix.');
  }
  return segments.join('/');
}

export interface WebDavBackupConfig {
  url: string;
  username: string;
  password: string;
  path: string;
}

export interface S3BackupConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  root: string;
}

export type SaveWebDavBackupConfigInput = Omit<WebDavBackupConfig, 'password'> & {
  password?: string;
};

export type SaveS3BackupConfigInput = Omit<S3BackupConfig, 'secretAccessKey'> & {
  secretAccessKey?: string;
};

export interface WebDavBackupConfigSummary {
  revision: string;
  url: string;
  username: string;
  hasPassword: boolean;
  path: string;
  lastBackupAt: string | null;
}

export interface S3BackupConfigSummary {
  revision: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  hasSecretAccessKey: boolean;
  root: string;
  lastBackupAt: string | null;
}

export interface CloudBackupSettingsSnapshot {
  webdav: WebDavBackupConfigSummary | null;
  s3: S3BackupConfigSummary | null;
}

export interface CloudBackupEntry {
  name: string;
  size: number | null;
  modifiedAt: string | null;
}

export interface BackupModule {
  isAvailable(): boolean;
  getState(): BackupState;
  takeRestoreOutcome(): RestoreOutcome | undefined;
  subscribe(listener: () => void): () => void;
  createBackup(): Promise<{ uri: string; filename: string }>;
  prepareRestore(uri: string): Promise<void>;
  applyRestore(candidateId: string): Promise<void>;
  /** Aborts running work, or dismisses a finished export or restore preview. */
  cancel(): void;
  getCloudSettings(): Promise<CloudBackupSettingsSnapshot>;
  saveWebDavConfig(input: SaveWebDavBackupConfigInput): Promise<WebDavBackupConfigSummary>;
  clearWebDavConfig(): Promise<void>;
  testWebDavConnection(input: SaveWebDavBackupConfigInput, signal?: AbortSignal): Promise<void>;
  saveS3Config(input: SaveS3BackupConfigInput): Promise<S3BackupConfigSummary>;
  clearS3Config(): Promise<void>;
  testS3Connection(input: SaveS3BackupConfigInput, signal?: AbortSignal): Promise<void>;
  listCloudBackups(
    provider: CloudBackupProvider,
    signal?: AbortSignal,
    expectedRevision?: string,
  ): Promise<CloudBackupEntry[]>;
  deleteCloudBackup(
    provider: CloudBackupProvider,
    name: string,
    signal?: AbortSignal,
    expectedRevision?: string,
  ): Promise<void>;
  uploadBackupToCloud(provider: CloudBackupProvider): Promise<{ filename: string; bytes: number }>;
  prepareRestoreFromCloud(
    provider: CloudBackupProvider,
    name: string,
    expectedBytes?: number | null,
    expectedRevision?: string,
  ): Promise<void>;
}
