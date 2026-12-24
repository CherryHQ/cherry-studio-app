import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { userModelTable } from '@/backend/data/db/schemas/userModel';
import { userProviderTable } from '@/backend/data/db/schemas/userProvider';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

import { modelService } from '../modelData';
import { providerService } from '../providerData';

let store: ReturnType<typeof createServiceTestDatabase>;

beforeEach(async () => {
  store = createServiceTestDatabase();
  await store.database.insert(userProviderTable).values({
    providerId: 'custom',
    name: 'Custom',
    orderKey: 'a0',
  });
});

afterEach(async () => {
  await uninstallTestHost();
  store.sqlite.close();
  providerRegistryService.clearRemoteSnapshot();
});

test('both list entry points await the current host catalog before reading providers', async () => {
  const first = jest.fn(async () => {});
  await installTestHost({
    DbService: store.dbService,
    ProviderCatalogRuntime: { ensureReady: first },
  });
  await providerService.list();
  await uninstallTestHost();

  const ready = Promise.withResolvers<void>();
  const read = jest.spyOn(store.dbService, 'withRead');
  const ensureReady = jest.fn(() => ready.promise);
  await installTestHost({ DbService: store.dbService, ProviderCatalogRuntime: { ensureReady } });
  const providers = providerService.list();
  const page = providerService.listPage();
  expect(first).toHaveBeenCalledTimes(1);
  expect(ensureReady).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  ready.resolve();
  await expect(providers).resolves.toMatchObject([{ id: 'custom' }]);
  await expect(page).resolves.toMatchObject({ items: [{ id: 'custom' }] });
});

test('previews use stored labels while execution requests a live registry from the host', async () => {
  const id = 'custom::local';
  await store.database.insert(userModelTable).values({
    id,
    providerId: 'custom',
    modelId: 'local',
    name: 'Local',
    capabilities: [],
    supportsStreaming: true,
    orderKey: 'a0',
  });
  providerRegistryService.clearRemoteSnapshot();
  const ensureReady = jest.fn(async () => installProviderRegistryTestSnapshot());
  await installTestHost({
    DbService: store.dbService,
    ProviderRegistryUpdaterService: { ensureReady },
  });
  await expect(modelService.list()).resolves.toMatchObject([{ name: 'Local' }]);
  expect(ensureReady).not.toHaveBeenCalled();
  await expect(modelService.getResolvedById(id)).resolves.toMatchObject({
    model: { name: 'Local' },
  });
  expect(ensureReady).toHaveBeenCalledTimes(1);
});
