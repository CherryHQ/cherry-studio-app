import * as SecureStore from 'expo-secure-store';

import { voiceCredentialStore } from '../voiceCredentialStore';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
}));

test('uses the device-only keychain and reads and clears a standalone credential', async () => {
  const key = 'voice-credential.volcengine';
  const protection = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const input = {
    appId: 'app',
    accessToken: 'token',
    resourceId: 'resource',
    baseUrl: 'https://openspeech.bytedance.com/',
  };
  await voiceCredentialStore.save('volcengine', input);
  const [savedKey, payload, options] = jest.mocked(SecureStore.setItemAsync).mock.calls[0]!;
  expect([savedKey, options]).toEqual([key, protection]);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(payload);
  await expect(voiceCredentialStore.read('volcengine')).resolves.toEqual({
    ...input,
    baseUrl: 'https://openspeech.bytedance.com',
  });
  await voiceCredentialStore.clear('volcengine');
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(key, protection);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null);
  await expect(voiceCredentialStore.read('volcengine')).resolves.toBeNull();
});

test('rejects missing required fields or URLs containing credentials before writing', async () => {
  jest.mocked(SecureStore.setItemAsync).mockClear();
  await expect(
    voiceCredentialStore.save('elevenlabs', { baseUrl: 'https://example.com' }),
  ).rejects.toMatchObject({ code: 'not-configured' });
  await expect(
    voiceCredentialStore.save('openai-compatible', {
      baseUrl: 'https://user:secret@example.com/v1',
    }),
  ).rejects.toMatchObject({ code: 'not-configured' });
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});
