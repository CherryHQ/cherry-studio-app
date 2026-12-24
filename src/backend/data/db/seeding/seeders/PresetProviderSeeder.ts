import { createPresetProviderInput } from '@/backend/data/services/presetProviders';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { batchUpsertProviders } from '@/backend/data/services/ProviderService';

import { userProviderTable } from '../../schemas/userProvider';
import type { DatabaseSeeder } from '../types';

export class PresetProviderSeeder implements DatabaseSeeder {
  readonly name = 'preset-provider';
  readonly description = 'Refresh installed preset providers';

  get version() {
    return `${providerRegistryService.getProvidersVersion()}+installed-presets.3`;
  }

  async run(dbService: Parameters<DatabaseSeeder['run']>[0]) {
    const catalogById = new Map(
      providerRegistryService.loadProviders().map((provider) => [provider.id, provider]),
    );
    await dbService.withWriteTx(async (tx) => {
      const existingRows = await tx
        .select({
          providerId: userProviderTable.providerId,
          presetProviderId: userProviderTable.presetProviderId,
        })
        .from(userProviderTable);
      const rows = existingRows.flatMap(({ providerId, presetProviderId }) => {
        if (!presetProviderId) return [];
        const preset = catalogById.get(providerId) ?? catalogById.get(presetProviderId);
        return preset ? [{ ...createPresetProviderInput(preset), providerId }] : [];
      });

      await batchUpsertProviders(tx, rows);
    });
  }
}
