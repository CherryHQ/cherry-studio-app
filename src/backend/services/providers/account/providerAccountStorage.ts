import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as z from 'zod';

import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { profileScopedName } from '@/shared/data/activeProfile';

import { ProviderOauthApplicationSchema, ProviderOauthTokensSchema } from './providerOauth';

const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const KeySchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string().optional(),
  isEnabled: z.boolean(),
});

export const StoredProviderAccountSchema = z.object({
  definitionId: z.string().min(1),
  application: ProviderOauthApplicationSchema,
  /** Identifies the user-configured connection this grant was issued for. */
  binding: z.string().optional(),
  tokens: ProviderOauthTokensSchema,
  providerCreatedAt: z.number(),
  ownedKeys: z.array(KeySchema),
  authorized: z.boolean(),
  balance: z
    .object({ amount: z.number().finite(), currency: z.string().regex(/^[A-Z]{3}$/) })
    .nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  updatedAt: z.number().nullable(),
});
export type StoredProviderAccount = z.infer<typeof StoredProviderAccountSchema>;

const StoredPiAccountSchema = z.object({
  definitionId: z.string().min(1),
  providerCreatedAt: z.number(),
  updatedAt: z.number(),
  credential: z
    .object({
      type: z.literal('oauth'),
      access: z.string().min(1),
      refresh: z.string(),
      expires: z.number().finite(),
    })
    .passthrough(),
});
export type StoredPiAccount = z.infer<typeof StoredPiAccountSchema>;

async function accountKey(providerId: string) {
  return profileScopedName(
    `provider-account.${await digestStringAsync(CryptoDigestAlgorithm.SHA256, providerId)}`,
  );
}

async function read<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const value = await SecureStore.getItemAsync(key, OPTIONS);
    return value ? schema.parse(JSON.parse(value)) : null;
  } catch {
    throw new ProviderAccountError('storage', { detail: 'auth_storage' });
  }
}

async function write(key: string, value: unknown) {
  try {
    if (value === null) await SecureStore.deleteItemAsync(key, OPTIONS);
    else await SecureStore.setItemAsync(key, JSON.stringify(value), OPTIONS);
  } catch {
    throw new ProviderAccountError('storage', { detail: 'auth_storage' });
  }
}

export const providerAccountStorage = {
  async readPiAccount(providerId: string) {
    return read(`${await accountKey(providerId)}.pi`, StoredPiAccountSchema);
  },
  async writePiAccount(providerId: string, account: StoredPiAccount | null) {
    await write(`${await accountKey(providerId)}.pi`, account);
  },
  async readAccount(providerId: string) {
    return read(await accountKey(providerId), StoredProviderAccountSchema);
  },
  async writeAccount(providerId: string, account: StoredProviderAccount | null) {
    await write(await accountKey(providerId), account);
  },
};
