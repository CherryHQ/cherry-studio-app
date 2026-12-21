import { Platform } from 'react-native';

import { canSaveBackupToDownloads, saveBackupExport } from '../saveBackupExport';

const mockPickDirectoryAsync = jest.fn();
const mockCopy = jest.fn();
const mockFile = jest.fn((_uri: string) => ({ copy: mockCopy }));
const mockSaveToDownloads = jest.fn();
const mockGetBackupStorage = jest.fn();
const permissions = { requestLegacyDownloadWriteAccess: jest.fn<Promise<boolean>, []>() };

jest.mock('expo-file-system', () => ({
  Directory: {
    pickDirectoryAsync: (...args: unknown[]) => mockPickDirectoryAsync(...args),
  },
  File: function MockFile(uri: string) {
    return mockFile(uri);
  },
}));

jest.mock('react-native', () => ({
  Platform: {
    OS: 'ios',
    Version: 18,
  },
}));

jest.mock('../../../../../modules/backup-storage', () => ({
  getBackupStorage: () => mockGetBackupStorage(),
}));

const mockPlatform = Platform as unknown as { OS: string; Version: number };

const sampleExport = {
  uri: 'file:///private/cache/backup-export/cherry-mobile-test.zip',
  filename: 'cherry-mobile-test.zip',
};

describe('saveBackupExport', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPickDirectoryAsync.mockResolvedValue({ uri: 'content://picked-dir' });
    mockCopy.mockResolvedValue(undefined);
    mockSaveToDownloads.mockResolvedValue('content://downloads/1');
    mockGetBackupStorage.mockReturnValue({ saveToDownloads: mockSaveToDownloads });
    permissions.requestLegacyDownloadWriteAccess.mockResolvedValue(true);
  });

  test('uses system folder picker on iOS and returns files', async () => {
    mockPlatform.OS = 'ios';
    mockPlatform.Version = 18;

    expect(canSaveBackupToDownloads()).toBe(false);
    await expect(saveBackupExport(sampleExport, permissions)).resolves.toBe('files');

    expect(mockSaveToDownloads).not.toHaveBeenCalled();
    expect(permissions.requestLegacyDownloadWriteAccess).not.toHaveBeenCalled();
    expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(mockFile).toHaveBeenCalledWith(sampleExport.uri);
    expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
  });

  test.each([29, 34])(
    'saves directly to Downloads on Android API %i without requesting legacy permission',
    async (version) => {
      mockPlatform.OS = 'android';
      mockPlatform.Version = version;

      expect(canSaveBackupToDownloads()).toBe(true);
      await expect(saveBackupExport(sampleExport, permissions)).resolves.toBe('downloads');

      expect(permissions.requestLegacyDownloadWriteAccess).not.toHaveBeenCalled();
      expect(mockPickDirectoryAsync).not.toHaveBeenCalled();
      expect(mockSaveToDownloads).toHaveBeenCalledWith(sampleExport.uri, sampleExport.filename);
    },
  );

  test('requests WRITE_EXTERNAL_STORAGE on Android API 28 and saves to Downloads when granted', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 28;
    await expect(saveBackupExport(sampleExport, permissions)).resolves.toBe('downloads');

    expect(permissions.requestLegacyDownloadWriteAccess).toHaveBeenCalledTimes(1);
    expect(mockSaveToDownloads).toHaveBeenCalledWith(sampleExport.uri, sampleExport.filename);
    expect(mockPickDirectoryAsync).not.toHaveBeenCalled();
  });

  test('falls back to folder picker on Android API 28 when WRITE_EXTERNAL_STORAGE is denied', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 28;
    permissions.requestLegacyDownloadWriteAccess.mockResolvedValue(false);

    await expect(saveBackupExport(sampleExport, permissions)).resolves.toBe('files');

    expect(permissions.requestLegacyDownloadWriteAccess).toHaveBeenCalledTimes(1);
    expect(mockSaveToDownloads).not.toHaveBeenCalled();
    expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
  });

  test.each([28, 34])(
    'falls back without asking on Android API %i clients missing saveToDownloads',
    async (version) => {
      mockPlatform.OS = 'android';
      mockPlatform.Version = version;
      mockGetBackupStorage.mockReturnValue({ processId: () => 'pid-1' });

      expect(canSaveBackupToDownloads()).toBe(false);
      await expect(saveBackupExport(sampleExport, permissions)).resolves.toBe('files');

      expect(permissions.requestLegacyDownloadWriteAccess).not.toHaveBeenCalled();
      expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
      expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
    },
  );
});
