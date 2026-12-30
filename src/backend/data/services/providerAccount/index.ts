import { and, eq } from 'drizzle-orm';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import { userProviderTable } from '@/backend/data/db/schemas';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import { guardMethods, providerSettingsChecks } from '../managedResources';

/** Updates account-owned keys without overwriting concurrent edits to manual keys. */
export class ProviderAccountService {
  constructor(private readonly db: DbService) {}

  async get(providerId: string) {
    const [row] = await this.db.withReadDb((db) =>
      db
        .select()
        .from(userProviderTable)
        .where(eq(userProviderTable.providerId, providerId))
        .limit(1),
    );
    if (!row) throw new ProviderAccountError('configuration', { detail: 'provider_not_found' });
    const oidc = row.providerSettings?.oidc;
    const baseUrls: Record<string, string> = {};
    for (const [endpoint, config] of Object.entries(row.endpointConfigs ?? {})) {
      if (config?.baseUrl) baseUrls[endpoint] = config.baseUrl;
    }
    return {
      id: row.providerId,
      presetProviderId: row.presetProviderId ?? undefined,
      name: row.name,
      createdAt: row.createdAt,
      baseUrls,
      ...(oidc ? { oidc } : {}),
    };
  }

  async replaceKeys(
    providerId: string,
    createdAt: number,
    previousKeys: ApiKeyEntry[],
    nextKeys: ApiKeyEntry[],
  ) {
    const saved = await this.db.withWriteTx(async (tx) => {
      const identity = and(
        eq(userProviderTable.providerId, providerId),
        eq(userProviderTable.createdAt, createdAt),
      );
      const [row] = await tx.select().from(userProviderTable).where(identity).limit(1);
      if (!row) return false;
      const keys = (row.apiKeys ?? []).filter(
        (key) =>
          !previousKeys.some((previous) => previous.id === key.id && previous.key === key.key),
      );
      for (const key of nextKeys) {
        if (!keys.some((existing) => existing.key === key.key || existing.id === key.id))
          keys.push(key);
      }
      await tx.update(userProviderTable).set({ apiKeys: keys }).where(identity);
      return true;
    });

    // Remote revocation can outlive the editor. Publish as soon as the local keys commit.
    if (saved) {
      const detail = `/providers/${providerId}`;
      publishDataApiChanges(['/providers', '/providers/page', detail, `${detail}/api-keys`]);
    }
    return saved;
  }
}

// The organization supplies an enterprise profile's provider keys.
guardMethods(
  ProviderAccountService,
  providerSettingsChecks<ProviderAccountService>('providerAccount', ['replaceKeys']),
);
