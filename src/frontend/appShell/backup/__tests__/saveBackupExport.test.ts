import { Platform } from 'react-native';

import { canSaveBackupToDownloads, saveBackupExport } from '../saveBackupExport';

const mockPickDirectoryAsync = jest.fn();
const mockCopy = jest.fn();
const mockFile = jest.fn((_uri: string) => ({ copy: mockCopy }));
const mockSaveToDownloads = jest.fn();
const mockGetBackupStorage = jest.fn();
const mockRequestPermission = jest.fn();

jest.mock('expo-file-system', () => ({
  Directory: {
    pickDirectoryAsync: (...args: unknown[]) => mockPickDirectoryAsync(...args),
  },
  File: function MockFile(uri: string) {
    return mockFile(uri);
  },
}));

jest.mock('react-native', () => ({
  PermissionsAndroid: {
    PERMISSIONS: { WRITE_EXTERNAL_STORAGE: 'android.permission.WRITE_EXTERNAL_STORAGE' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied' },
    request: (...args: unknown[]) => mockRequestPermission(...args),
  },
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
    mockRequestPermission.mockResolvedValue('granted');
  });

  test('uses system folder picker on iOS and returns files', async () => {
    mockPlatform.OS = 'ios';
    mockPlatform.Version = 18;

    expect(canSaveBackupToDownloads()).toBe(false);
    await expect(saveBackupExport(sampleExport)).resolves.toBe('files');

    expect(mockSaveToDownloads).not.toHaveBeenCalled();
    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(mockFile).toHaveBeenCalledWith(sampleExport.uri);
    expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
  });

  test('saves directly to Downloads on Android API 29+ without requesting legacy permission', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 34;

    expect(canSaveBackupToDownloads()).toBe(true);
    await expect(saveBackupExport(sampleExport)).resolves.toBe('downloads');

    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(mockPickDirectoryAsync).not.toHaveBeenCalled();
    expect(mockSaveToDownloads).toHaveBeenCalledWith(sampleExport.uri, sampleExport.filename);
  });

  test('requests WRITE_EXTERNAL_STORAGE on Android API 28 and saves to Downloads when granted', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 28;
    mockRequestPermission.mockResolvedValue('granted');

    await expect(saveBackupExport(sampleExport)).resolves.toBe('downloads');

    expect(mockRequestPermission).toHaveBeenCalledWith('android.permission.WRITE_EXTERNAL_STORAGE');
    expect(mockSaveToDownloads).toHaveBeenCalledWith(sampleExport.uri, sampleExport.filename);
    expect(mockPickDirectoryAsync).not.toHaveBeenCalled();
  });

  test('falls back to folder picker on Android API 28 when WRITE_EXTERNAL_STORAGE is denied', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 28;
    mockRequestPermission.mockResolvedValue('denied');

    await expect(saveBackupExport(sampleExport)).resolves.toBe('files');

    expect(mockRequestPermission).toHaveBeenCalledWith('android.permission.WRITE_EXTERNAL_STORAGE');
    expect(mockSaveToDownloads).not.toHaveBeenCalled();
    expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
  });

  test('falls back to folder picker on older native Android clients missing saveToDownloads', async () => {
    mockPlatform.OS = 'android';
    mockPlatform.Version = 34;
    mockGetBackupStorage.mockReturnValue({ processId: () => 'pid-1' });

    expect(canSaveBackupToDownloads()).toBe(false);
    await expect(saveBackupExport(sampleExport)).resolves.toBe('files');

    expect(mockPickDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(mockCopy).toHaveBeenCalledWith({ uri: 'content://picked-dir' });
  });
});
