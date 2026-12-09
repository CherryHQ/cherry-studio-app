import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';
import type { VoiceCredential, VoiceVendorId } from '@cherrystudio/voice-runtime/contracts';
import * as SecureStore from 'expo-secure-store';
import * as z from 'zod';

import { VoiceError, type VoiceStandaloneCredentialInput } from '@/shared/contracts/voice';
import { profileScopedName } from '@/shared/data/activeProfile';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const credentialSchema = z.object({
  apiKey: z.string().trim().optional(),
  baseUrl: z.string().trim().optional(),
  appId: z.string().trim().optional(),
  accessToken: z.string().trim().optional(),
  resourceId: z.string().trim().optional(),
  cluster: z.string().trim().optional(),
  region: z.enum(['cn', 'global']).optional(),
});

function storageKey(vendorId: VoiceVendorId) {
  return profileScopedName(`voice-credential.${vendorId}`);
}

function validate(vendorId: VoiceVendorId, input: unknown): VoiceCredential {
  const result = credentialSchema.safeParse(input);
  if (!result.success) throw new VoiceError('not-configured', 'The voice credential is invalid.');
  const credential = result.data;
  for (const field of getVoiceVendor(vendorId).requiredCredentialFields) {
    if (!credential[field])
      throw new VoiceError('not-configured', `The voice credential requires ${field}.`);
  }
  if (!credential.baseUrl) return { ...credential, baseUrl: undefined };
  let url: URL;
  try {
    url = new URL(credential.baseUrl);
  } catch {
    throw new VoiceError('not-configured', 'The voice endpoint is invalid.');
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new VoiceError(
      'not-configured',
      'The voice endpoint must be a valid HTTPS URL or a local HTTP URL.',
    );
  }
  return { ...credential, baseUrl: url.href.replace(/\/+$/, '') };
}

export const voiceCredentialStore = {
  async read(vendorId: VoiceVendorId): Promise<VoiceCredential | null> {
    try {
      const raw = await SecureStore.getItemAsync(storageKey(vendorId), options);
      return raw ? validate(vendorId, JSON.parse(raw)) : null;
    } catch {
      throw new VoiceError('failed', 'The voice credential could not be read.');
    }
  },
  async save(vendorId: VoiceVendorId, input: VoiceStandaloneCredentialInput): Promise<void> {
    const credential = validate(vendorId, input);
    try {
      await SecureStore.setItemAsync(storageKey(vendorId), JSON.stringify(credential), options);
    } catch {
      throw new VoiceError('failed', 'The voice credential could not be saved.');
    }
  },
  async clear(vendorId: VoiceVendorId): Promise<void> {
    try {
      await SecureStore.deleteItemAsync(storageKey(vendorId), options);
    } catch {
      throw new VoiceError('failed', 'The voice credential could not be deleted.');
    }
  },
};
