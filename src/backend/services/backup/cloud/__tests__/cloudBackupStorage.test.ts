import * as SecureStore from 'expo-secure-store';

import { getActiveProfile, LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import {
  DEFAULT_S3_ROOT,
  DEFAULT_WEBDAV_PATH,
  deleteS3Config,
  deleteWebDavConfig,
  isMobileBackupArchiveName,
  normalizeS3Input,
  normalizeWebDavInput,
  readCloudSettingsSnapshot,
  readS3Config,
  readWebDavConfig,
  touchCloudLastBackupAt,
  writeS3Config,
  writeWebDavConfig,
} from '../cloudBackupStorage';

const mockSecureStore = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));

beforeEach(() => {
  mockSecureStore.clear();
  jest.clearAllMocks();
  setActiveProfile(LOCAL_PROFILE);
});

afterAll(() => {
  setActiveProfile(LOCAL_PROFILE);
});

describe('cloudBackupStorage', () => {
  test('normalizes WebDAV URLs, paths, and preserves saved password when blank', () => {
    const first = normalizeWebDavInput({
      url: ' https://dav.jianguoyun.com/dav/// ',
      username: ' user@example.com ',
      password: 'app-password',
      path: ' cherry-mobile/sub/ ',
    });

    expect(first).toEqual({
      url: 'https://dav.jianguoyun.com/dav',
      username: 'user@example.com',
      password: 'app-password',
      path: '/cherry-mobile/sub',
      lastBackupAt: null,
    });

    const updated = normalizeWebDavInput(
      {
        url: 'https://dav.jianguoyun.com/dav/',
        username: 'user@example.com',
        path: '',
      },
      { ...first, lastBackupAt: '2026-12-09T04:00:00.000Z' },
    );

    expect(updated).toEqual({
      url: 'https://dav.jianguoyun.com/dav',
      username: 'user@example.com',
      password: 'app-password',
      path: DEFAULT_WEBDAV_PATH,
      lastBackupAt: null,
    });

    const keptTimestamp = normalizeWebDavInput(
      {
        url: 'https://dav.jianguoyun.com/dav',
        username: 'user@example.com',
        path: '/cherry-mobile/sub',
      },
      { ...first, lastBackupAt: '2026-12-09T04:00:00.000Z' },
    );
    expect(keptTimestamp.lastBackupAt).toBe('2026-12-09T04:00:00.000Z');
  });

  test('rejects invalid WebDAV inputs', () => {
    expect(() =>
      normalizeWebDavInput({ url: 'ftp://example.com', username: 'u', password: 'p', path: '/' }),
    ).toThrow();
    expect(() =>
      normalizeWebDavInput({
        url: 'https://user:pass@example.com/dav',
        username: 'u',
        password: 'p',
        path: '/cherry-mobile',
      }),
    ).toThrow();
    expect(() =>
      normalizeWebDavInput({
        url: 'https://example.com/dav',
        username: 'u',
        password: 'p',
        path: '/a/../b',
      }),
    ).toThrow();
  });

  test('normalizes S3 config and preserves saved secret when omitted', () => {
    const first = normalizeS3Input({
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com/',
      region: ' cn-hangzhou ',
      bucket: ' my-bucket ',
      accessKeyId: ' ak ',
      secretAccessKey: 'sk-secret',
      root: ' /backups//mobile/ ',
    });

    expect(first).toEqual({
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      region: 'cn-hangzhou',
      bucket: 'my-bucket',
      accessKeyId: 'ak',
      secretAccessKey: 'sk-secret',
      root: 'backups/mobile',
      lastBackupAt: null,
    });

    const updated = normalizeS3Input(
      {
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        region: 'cn-hangzhou',
        bucket: 'my-bucket',
        accessKeyId: 'ak',
        root: '',
      },
      first,
    );
    expect(updated.secretAccessKey).toBe('sk-secret');
    expect(updated.root).toBe(DEFAULT_S3_ROOT);

    expect(() =>
      normalizeS3Input({
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        region: 'cn-hangzhou',
        bucket: 'bad/bucket',
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
        root: 'cherry-mobile',
      }),
    ).toThrow();
    expect(() =>
      normalizeS3Input({
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        region: 'cn-hangzhou',
        bucket: 'my-bucket',
        accessKeyId: 'ak',
        root: 'cherry-mobile',
      }),
    ).toThrow();
  });

  test('validates mobile backup filenames strictly', () => {
    expect(isMobileBackupArchiveName('cherry-mobile-2026-12-09T12-00-00-000Z-1234abcd.zip')).toBe(
      true,
    );
    expect(isMobileBackupArchiveName('cherry-studio.20261209.mac.zip')).toBe(false);
    expect(isMobileBackupArchiveName('../cherry-mobile-1.zip')).toBe(false);
    expect(isMobileBackupArchiveName('dir/cherry-mobile-1.zip')).toBe(false);
    expect(isMobileBackupArchiveName('cherry-mobile-1.txt')).toBe(false);
  });

  test('isolates SecureStore keys per active profile and redacts secrets in snapshots', async () => {
    await writeWebDavConfig(
      normalizeWebDavInput({
        url: 'https://dav.example.com/dav',
        username: 'alice',
        password: 'secret-password',
        path: '/cherry-mobile',
      }),
    );
    await writeS3Config(
      normalizeS3Input({
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'backups',
        accessKeyId: 'ak-1',
        secretAccessKey: 'sk-1',
        root: 'cherry-mobile',
      }),
    );
    await touchCloudLastBackupAt('webdav', '2026-12-09T04:10:00.000Z');

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'backup.cloud.webdav',
      expect.any(String),
      expect.anything(),
    );
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'backup.cloud.s3',
      expect.any(String),
      expect.anything(),
    );

    const snapshot = await readCloudSettingsSnapshot();
    expect(snapshot).toEqual({
      webdav: {
        url: 'https://dav.example.com/dav',
        username: 'alice',
        hasPassword: true,
        path: '/cherry-mobile',
        lastBackupAt: '2026-12-09T04:10:00.000Z',
      },
      s3: {
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'backups',
        accessKeyId: 'ak-1',
        hasSecretAccessKey: true,
        root: 'cherry-mobile',
        lastBackupAt: null,
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('secret-password');
    expect(JSON.stringify(snapshot)).not.toContain('sk-1');

    setActiveProfile({
      id: 'ent-1',
      address: 'https://ent.example.com',
      identity: {
        deployment: 'dep-1',
        subject: 'sub-1',
        authentication: 'password',
      },
    });
    expect(getActiveProfile().id).toBe('ent-1');
    expect(await readWebDavConfig()).toBeNull();
    expect(await readS3Config()).toBeNull();

    setActiveProfile(LOCAL_PROFILE);
    expect(await readWebDavConfig()).not.toBeNull();
    await deleteWebDavConfig();
    await deleteS3Config();
    expect(await readWebDavConfig()).toBeNull();
    expect(await readS3Config()).toBeNull();
  });
});
