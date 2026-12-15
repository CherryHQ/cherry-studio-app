import type { File } from 'expo-file-system';

import type {
  CloudBackupEntry,
  S3BackupConfig,
  WebDavBackupConfig,
} from '@/shared/contracts/backup';

import { createS3BackupTransport } from './s3Client';
import { createWebDavBackupTransport } from './webdavClient';

export interface RemoteBackupTransport {
  testConnection(signal?: AbortSignal): Promise<void>;
  listBackups(signal?: AbortSignal): Promise<CloudBackupEntry[]>;
  uploadBackup(
    filename: string,
    file: File,
    signal: AbortSignal,
    onProgress: (bytesSent: number, totalBytes: number) => void,
  ): Promise<void>;
  downloadBackup(
    filename: string,
    destination: File,
    signal: AbortSignal,
    onProgress: (receivedBytes: number, totalBytes: number) => void,
    maxBytes?: number,
  ): Promise<void>;
  deleteBackup(filename: string, signal?: AbortSignal): Promise<void>;
}

export type RemoteBackupTransportConfig =
  | { provider: 'webdav'; config: WebDavBackupConfig }
  | { provider: 's3'; config: S3BackupConfig };

export function createRemoteBackupTransport(
  target: RemoteBackupTransportConfig,
): RemoteBackupTransport {
  if (target.provider === 'webdav') {
    return createWebDavBackupTransport(target.config);
  }
  return createS3BackupTransport(target.config);
}
