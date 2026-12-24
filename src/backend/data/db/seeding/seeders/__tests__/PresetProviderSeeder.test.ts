import type { DbService } from '@/backend/data/db/DbService';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { batchUpsertProviders } from '@/backend/data/services/ProviderService';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { PresetProviderSeeder } from '../PresetProviderSeeder';

jest.mock('@/backend/data/services/presetProviders', () => ({
  createPresetProviderInput: jest.fn((provider: { id: string; name: string }) => ({
    name: provider.name,
    providerId: provider.id,
  })),
}));
jest.mock('@/backend/data/services/ProviderRegistryService', () => ({
  providerRegistryService: {
    getProvidersVersion: jest.fn(() => 'test-version'),
    loadProviders: jest.fn(() => [
      { id: 'recommended', name: 'Recommended' },
      { id: 'optional', name: 'Optional' },
      { id: 'plan', name: 'Plan', presetProviderId: 'recommended' },
    ]),
  },
}));
jest.mock('@/backend/data/services/ProviderService', () => ({
  batchUpsertProviders: jest.fn(async () => undefined),
}));

describe('PresetProviderSeeder', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('does not pre-seed ordinary providers on a fresh database', async () => {
    const database = createDbService({
      existingProviders: [{ providerId: CLOUD_PROVIDER_ID, presetProviderId: null }],
    });
    await new PresetProviderSeeder().run(database);

    expect(batchUpsertProviders).toHaveBeenCalledWith(expect.anything(), []);
    const [transaction] = jest.mocked(batchUpsertProviders).mock.calls[0]!;
    expect(transaction.select).toHaveBeenCalledTimes(1);
  });

  test('preserves an empty provider list', async () => {
    await new PresetProviderSeeder().run(createDbService());

    expect(batchUpsertProviders).toHaveBeenCalledWith(expect.anything(), []);
  });

  test('refreshes only providers that remain installed', async () => {
    await new PresetProviderSeeder().run(
      createDbService({
        existingProviders: [{ providerId: 'optional', presetProviderId: 'optional' }],
      }),
    );

    expect(batchUpsertProviders).toHaveBeenCalledWith(expect.anything(), [
      { name: 'Optional', providerId: 'optional' },
    ]);
    expect(providerRegistryService.loadProviders).toHaveBeenCalledTimes(1);
  });

  test('refreshes copied presets without installing their originals or touching custom providers', async () => {
    await new PresetProviderSeeder().run(
      createDbService({
        existingProviders: [
          { providerId: 'optional-copy', presetProviderId: 'optional' },
          { providerId: 'plan', presetProviderId: 'recommended' },
          { providerId: 'recommended', presetProviderId: null },
          { providerId: 'custom', presetProviderId: null },
          { providerId: 'removed-copy', presetProviderId: 'removed' },
        ],
      }),
    );

    expect(batchUpsertProviders).toHaveBeenCalledWith(expect.anything(), [
      { name: 'Optional', providerId: 'optional-copy' },
      { name: 'Plan', providerId: 'plan' },
    ]);
  });
});

function createDbService({
  existingProviders = [],
}: {
  existingProviders?: { providerId: string; presetProviderId: string | null }[];
} = {}): DbService {
  const db = {
    select: jest.fn(() => ({
      from: () => Promise.resolve(existingProviders),
    })),
  };

  return {
    withWriteTx: (callback: (tx: unknown) => Promise<void>) => callback(db),
  } as unknown as DbService;
}
