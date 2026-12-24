import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import type { Database } from '@/backend/data/db/DbService';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';

import { agentService } from '../agentData';

jest.mock('@/backend/data/services/utils/orderKey', () => ({
  insertWithOrderKey: async (_tx: unknown, _table: unknown, values: object) => values,
}));

afterEach(uninstallTestHost);

test.each([
  { label: 'entitled', snapshot: { phase: 'ready' }, entitled: true, inherits: true },
  { label: 'unentitled', snapshot: { phase: 'ready' }, entitled: false, inherits: false },
  {
    label: 'catalog is loading',
    snapshot: { phase: 'loading', account: null, models: [] },
    entitled: false,
    inherits: true,
  },
  {
    label: 'catalog refresh failed',
    snapshot: { phase: 'error' },
    entitled: false,
    inherits: true,
  },
  {
    label: 'reauthentication required',
    snapshot: { phase: 'error', accountIssue: 'reauth_required' },
    entitled: true,
    inherits: false,
  },
] as const)(
  'inherits the registered Cloud default as appropriate when $label',
  async ({ snapshot, entitled, inherits }) => {
    const modelId = 'paid';
    const preferred = `${CLOUD_PROVIDER_ID}::${modelId}`;
    const state: CloudState = {
      account: {
        account: { id: 'me', status: 'active' },
        device: { id: 'phone' },
        entitlements: entitled
          ? [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [modelId] }]
          : [],
        measured_at: '2026-11-19T00:00:00Z',
        quota_pools: [],
      },
      plans: null,
      isRefreshing: false,
      models: [CloudModelSchema.parse({ id: modelId, available_features: ['chat'] })],
      ...snapshot,
    };
    await installTestHost({
      CloudRuntime: { getState: () => state },
      PreferenceService: { get: async () => preferred },
    });
    // The recorded model can still exist after the account loses coverage.
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({ limit: async () => [{ providerId: CLOUD_PROVIDER_ID, modelId }] }),
        }),
      }),
    } as unknown as Database;

    await expect(agentService.createTx(tx, { name: 'Researcher' })).resolves.toMatchObject({
      model: inherits ? preferred : null,
    });
  },
);
