import { type File, UploadType } from 'expo-file-system';

import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { isHttpError } from '@/backend/services/http';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { BackupError } from '@/shared/contracts/backup';

import { BACKUP_LIMITS } from '../backupFormat';

export const CLOUD_TRANSFER_TIMEOUT_MS = 10 * 60_000;

function normalizeTransferByteCount(value: number | bigint | null | undefined): number {
  if (typeof value === 'bigint') {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  }
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function mapStatusToBackupError(status: number): BackupError {
  if (status === 401 || status === 403) return new BackupError('cloud-auth');
  if (status === 404) return new BackupError('cloud-not-found');
  if (status === 413) return new BackupError('cloud-payload-too-large');
  return new BackupError('cloud-network');
}

export function mapHttpErrorToBackupError(error: unknown): BackupError {
  if (error instanceof BackupError) return error;
  if (isHttpError(error)) {
    if (error.kind === 'cancelled') return new BackupError('cancelled');
    if (error.status !== undefined) return mapStatusToBackupError(error.status);
    return new BackupError('cloud-network');
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new BackupError('cancelled');
  }
  return new BackupError('cloud-network');
}

export async function uploadBackupArchive(options: {
  url: string;
  file: File;
  headers: Record<string, string>;
  signal: AbortSignal;
  onProgress: (bytesSent: number, totalBytes: number) => void;
}): Promise<void> {
  const { url, file, headers, signal, onProgress } = options;
  signal.throwIfAborted();

  const timeoutController = new AbortController();
  const linked = linkAbortSignals([signal, timeoutController.signal]);
  const timer = setTimeout(
    () => timeoutController.abort(new BackupError('cloud-network')),
    CLOUD_TRANSFER_TIMEOUT_MS,
  );
  const task = file.createUploadTask(url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers,
    sessionType: 'foreground',
    signal: linked.signal,
    onProgress: ({ bytesSent, totalBytes }) => {
      if (!linked.signal.aborted) {
        onProgress(normalizeTransferByteCount(bytesSent), normalizeTransferByteCount(totalBytes));
      }
    },
  });

  try {
    const result = await task.uploadAsync();
    signal.throwIfAborted();
    if (result.status < 200 || result.status >= 300) {
      throw mapStatusToBackupError(result.status);
    }
  } catch (error) {
    if (signal.aborted) throw new BackupError('cancelled');
    if (error instanceof BackupError) throw error;
    throw new BackupError('cloud-network');
  } finally {
    clearTimeout(timer);
    task.release();
    linked.dispose();
  }
}

export async function downloadBackupArchive(options: {
  url: string;
  destination: File;
  headers: Record<string, string>;
  maxBytes?: number;
  signal: AbortSignal;
  onProgress: (receivedBytes: number, totalBytes: number) => void;
}): Promise<void> {
  const {
    url,
    destination,
    headers,
    maxBytes = BACKUP_LIMITS.archiveBytes,
    signal,
    onProgress,
  } = options;
  signal.throwIfAborted();

  try {
    await downloadFile({
      url,
      destination: destination.uri,
      headers,
      allowHttp: url.startsWith('http://'),
      validation: 'caller',
      maxBytes,
      timeoutMs: CLOUD_TRANSFER_TIMEOUT_MS,
      signal,
      reuseCached: false,
      onProgress: (progress) => {
        if (progress.status === 'downloading') {
          onProgress(
            normalizeTransferByteCount(progress.receivedBytes),
            normalizeTransferByteCount(progress.totalBytes),
          );
        }
      },
    });
  } catch (error) {
    if (signal.aborted) throw new BackupError('cancelled');
    if (error instanceof BackupError) throw error;
    if (error instanceof FileDownloadError) {
      if (error.reason !== undefined) throw error;
      if (error.statusCode !== undefined) {
        throw mapStatusToBackupError(error.statusCode);
      }
      throw new BackupError('cloud-network');
    }
    throw new BackupError('cloud-network');
  }
}
