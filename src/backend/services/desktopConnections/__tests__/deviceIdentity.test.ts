import * as SecureStore from 'expo-secure-store';

import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import { loadDeviceIdentity } from '../deviceIdentity';

const mockCreateDeviceIdentity = jest.fn<Promise<Uint8Array>, []>();
const mockDeviceIdentityId = jest.fn<string, [Uint8Array]>();
const transport = {
  createDeviceIdentity: () => mockCreateDeviceIdentity(),
  deviceIdentityId: (bytes: Uint8Array) => mockDeviceIdentityId(bytes),
};

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

const EXPECTED_OPTIONS = { keychainAccessible: 'device-only' };

describe('loadDeviceIdentity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setActiveProfile(LOCAL_PROFILE);
  });

  afterEach(() => {
    setActiveProfile(LOCAL_PROFILE);
  });

  test('passes STORE_OPTIONS to both getItemAsync and setItemAsync when creating a new identity', async () => {
    const generated = new Uint8Array([0x0a, 0xbc, 0x10, 0xff]);
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null);
    mockCreateDeviceIdentity.mockResolvedValueOnce(generated);

    const identity = await loadDeviceIdentity(transport);

    expect(identity).toEqual(generated);
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith(
      'remote-device-identity',
      EXPECTED_OPTIONS,
    );
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'remote-device-identity',
      '0abc10ff',
      EXPECTED_OPTIONS,
    );
  });

  test('passes STORE_OPTIONS and respects profile-scoped key when reading an existing identity', async () => {
    setActiveProfile({
      id: 'org-42',
      identity: { deployment: 'srv-1', subject: 'user-1', authentication: 'password' },
      address: 'https://org.example.com',
    });
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('01020304');
    mockDeviceIdentityId.mockReturnValueOnce('device-id');

    const identity = await loadDeviceIdentity(transport);

    expect(identity).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith(
      'profile.org-42.remote-device-identity',
      EXPECTED_OPTIONS,
    );
    expect(mockDeviceIdentityId).toHaveBeenCalledWith(new Uint8Array([1, 2, 3, 4]));
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
