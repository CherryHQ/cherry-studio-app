import { z } from 'zod';

import type { Provider } from '@/shared/data/types/provider';

import type { ProviderAccountsModule } from '../providerAccounts';

export type ProviderCatalogEntry = {
  description?: string;
  id: string;
  isEnabled: boolean;
  isInstalled: boolean;
  isRecommended: boolean;
  name: string;
  presetProviderId?: string;
};

export type ProviderRegistryUpdateEvent = {
  revision: number;
  source: 'cache' | 'gitcode' | 'github';
};

export type ProviderRegistryUpdateResult = { status: 'current' | 'updated' };

export const ProviderConfigurationIssueSchema = z.enum([
  'missing-oauth',
  'missing-api-key',
  'disabled-api-keys',
  'invalid-service-account',
  'invalid-endpoint',
  'unsupported-auth',
]);
export type ProviderConfigurationIssue = z.infer<typeof ProviderConfigurationIssueSchema>;

export type ProviderSetupStatus = {
  provider: Provider;
  issue: ProviderConfigurationIssue | null;
  hasModels: boolean;
};

export class ProviderSetupError extends Error {
  constructor(public readonly reason: ProviderConfigurationIssue | 'no-models') {
    super(`Provider setup requires attention: ${reason}`);
    this.name = 'ProviderSetupError';
  }
}

export interface ProvidersModule {
  readonly accounts: ProviderAccountsModule;
  ensureRegistryReady(options?: { force?: boolean }): Promise<void>;
  getSetupStatus(providerId: string): Promise<ProviderSetupStatus>;
  enable(providerId: string): Promise<Provider>;
  applyRegistryUpdate(): Promise<ProviderRegistryUpdateResult>;
  getPresetPreview(providerId: string): Provider | null;
  importPreset(providerId: string): Promise<Provider>;
  listCatalog(): Promise<ProviderCatalogEntry[]>;
  persistAvatar(id: string, sourceUri: string): Promise<string>;
  removeAvatar(id: string): void;
  resolveAvatar(id: string): string | undefined;
  subscribeRegistryUpdates(listener: (event: ProviderRegistryUpdateEvent) => void): () => void;
}
