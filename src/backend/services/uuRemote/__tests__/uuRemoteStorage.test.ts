import * as SecureStore from 'expo-secure-store';

import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { uuRemoteStorage, type UuRemotePending } from '../uuRemoteStorage';

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  setActiveProfile(LOCAL_PROFILE);
});

afterEach(() => {
  setActiveProfile(LOCAL_PROFILE);
});

test.each(['pip', 'fullscreen'] as const)(
  'preserves the selected %s mode and draft through stored JSON',
  async (mode) => {
    const pending: UuRemotePending = {
      kind: 'bind',
      mode,
      target: { page: 'chat', connectionId: 'desktop', draftId: 'unsent-draft' },
      nonce: 'binding-request',
      createdAt: 100,
    };
    await uuRemoteStorage.writePending(pending);
    const saved = jest.mocked(SecureStore.setItemAsync).mock.lastCall![1];
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(saved);

    expect(await uuRemoteStorage.readPending()).toEqual(pending);
  },
);

test('scopes pending and binding SecureStore keys by active profile while keeping local keys backward-compatible', async () => {
  const hash = sha256HexOfText('desktop-1');
  const pending: UuRemotePending = {
    kind: 'control',
    mode: 'pip',
    target: { page: 'device', connectionId: 'desktop-1' },
    nonce: 'nonce-1',
    createdAt: 200,
  };

  setActiveProfile(LOCAL_PROFILE);
  await uuRemoteStorage.writePending(pending);
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
    'uu-remote.pending',
    JSON.stringify(pending),
    { keychainAccessible: 'device-only' },
  );
  await uuRemoteStorage.writeBinding('desktop-1', 'dev-1');
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
    `uu-remote.binding.${hash}`,
    JSON.stringify('dev-1'),
    { keychainAccessible: 'device-only' },
  );

  setActiveProfile({
    id: 'enterprise-uu',
    identity: { deployment: 'srv-1', subject: 'user-1', authentication: 'password' },
    address: 'https://enterprise.example.com',
  });
  await uuRemoteStorage.writePending(pending);
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
    'profile.enterprise-uu.uu-remote.pending',
    JSON.stringify(pending),
    { keychainAccessible: 'device-only' },
  );
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(JSON.stringify(pending));
  expect(await uuRemoteStorage.readPending()).toEqual(pending);
  expect(SecureStore.getItemAsync).toHaveBeenLastCalledWith(
    'profile.enterprise-uu.uu-remote.pending',
    { keychainAccessible: 'device-only' },
  );

  await uuRemoteStorage.writeBinding('desktop-1', 'dev-2');
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
    `profile.enterprise-uu.uu-remote.binding.${hash}`,
    JSON.stringify('dev-2'),
    { keychainAccessible: 'device-only' },
  );
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(JSON.stringify('dev-2'));
  expect(await uuRemoteStorage.readBinding('desktop-1')).toBe('dev-2');
  expect(SecureStore.getItemAsync).toHaveBeenLastCalledWith(
    `profile.enterprise-uu.uu-remote.binding.${hash}`,
    { keychainAccessible: 'device-only' },
  );
});
