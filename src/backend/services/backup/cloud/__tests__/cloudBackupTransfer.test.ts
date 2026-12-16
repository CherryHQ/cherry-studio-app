import { File, Paths } from 'expo-file-system';

import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { BackupError } from '@/shared/contracts/backup';

import { downloadBackupArchive, uploadBackupArchive } from '../cloudBackupTransfer';

jest.mock('@/backend/services/download', () => {
  const actual = jest.requireActual('@/backend/services/download');
  return {
    ...actual,
    downloadFile: jest.fn(),
  };
});

describe('cloudBackupTransfer', () => {
  const mockedDownloadFile = jest.mocked(downloadFile);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes BigInt and edge-case upload progress byte counts to finite numbers', async () => {
    const events: { bytesSent: number; totalBytes: number }[] = [];
    const mockFile = {
      createUploadTask: jest.fn((_url: string, options: { onProgress?: (p: unknown) => void }) => ({
        uploadAsync: async () => {
          options.onProgress?.({
            bytesSent: 1024n as unknown as number,
            totalBytes: 4096n as unknown as number,
          });
          options.onProgress?.({
            bytesSent: -5 as unknown as number,
            totalBytes: Number.NaN,
          });
          options.onProgress?.({
            bytesSent: 4096n as unknown as number,
            totalBytes: 4096n as unknown as number,
          });
          return { status: 201 };
        },
        release: jest.fn(),
      })),
    } as unknown as File;

    await uploadBackupArchive({
      url: 'https://example.com/dav/cherry-mobile/backup.zip',
      file: mockFile,
      headers: { authorization: 'Basic test' },
      signal: new AbortController().signal,
      onProgress: (bytesSent, totalBytes) => {
        const clamped = Math.min(Math.max(0, bytesSent), totalBytes > 0 ? totalBytes : bytesSent);
        events.push({ bytesSent: clamped, totalBytes });
      },
    });

    expect(events).toEqual([
      { bytesSent: 1024, totalBytes: 4096 },
      { bytesSent: 0, totalBytes: 0 },
      { bytesSent: 4096, totalBytes: 4096 },
    ]);
    expect(
      events.every((e) => typeof e.bytesSent === 'number' && typeof e.totalBytes === 'number'),
    ).toBe(true);
  });

  it('normalizes BigInt and nullish download progress byte counts', async () => {
    const events: { receivedBytes: number; totalBytes: number }[] = [];
    mockedDownloadFile.mockImplementationOnce(async (options) => {
      options.onProgress?.({
        status: 'downloading',
        receivedBytes: 2048n as unknown as number,
        totalBytes: 8192n as unknown as number,
      });
      options.onProgress?.({
        status: 'downloading',
        receivedBytes: 4096,
        totalBytes: null,
      });
      return options.destination;
    });

    await downloadBackupArchive({
      url: 'https://example.com/s3/backup.zip',
      destination: new File(Paths.cache, 'download-test.zip'),
      headers: { authorization: 'AWS4-HMAC-SHA256 ...' },
      signal: new AbortController().signal,
      onProgress: (receivedBytes, totalBytes) => {
        events.push({ receivedBytes, totalBytes });
      },
    });

    expect(events).toEqual([
      { receivedBytes: 2048, totalBytes: 8192 },
      { receivedBytes: 4096, totalBytes: 0 },
    ]);
  });

  it('preserves oversized FileDownloadError reasons during download', async () => {
    mockedDownloadFile.mockRejectedValueOnce(
      new FileDownloadError('download', undefined, 'oversized'),
    );

    await expect(
      downloadBackupArchive({
        url: 'https://example.com/s3/backup.zip',
        destination: new File(Paths.cache, 'oversized.zip'),
        headers: {},
        signal: new AbortController().signal,
        onProgress: jest.fn(),
      }),
    ).rejects.toMatchObject({ reason: 'oversized' });

    mockedDownloadFile.mockRejectedValueOnce(new BackupError('cancelled'));
    await expect(
      downloadBackupArchive({
        url: 'https://example.com/s3/backup.zip',
        destination: new File(Paths.cache, 'cancelled.zip'),
        headers: {},
        signal: new AbortController().signal,
        onProgress: jest.fn(),
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
  });
});
