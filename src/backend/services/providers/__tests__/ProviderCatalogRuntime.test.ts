import { eq } from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { userProviderTable } from '@/backend/data/db/schemas/userProvider';
import * as seeding from '@/backend/data/db/seeding';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

import { ProviderCatalogRuntime } from '../ProviderCatalogRuntime';

let database: ReturnType<typeof createServiceTestDatabase>;
let catalog: ProviderCatalogRuntime;

beforeEach(async () => {
  database = createServiceTestDatabase();
  await installTestHost({ DbService: database.dbService }, [ProviderCatalogRuntime]);
  catalog = application.get('ProviderCatalogRuntime');
});

afterEach(async () => {
  jest.restoreAllMocks();
  await uninstallTestHost();
  database.sqlite.close();
});

test('does not pre-seed ordinary providers on a fresh database', async () => {
  await catalog.ensureReady();
  expect(await database.database.select().from(userProviderTable)).toEqual([]);
});

test('a later cold start preserves installed providers, credentials and disabled choices', async () => {
  await database.database.insert(userProviderTable).values({
    providerId: 'openai',
    name: 'My OpenAI',
    presetProviderId: 'openai',
    isEnabled: true,
    apiKeys: [{ id: 'saved', key: 'test-key', isEnabled: true }],
    orderKey: 'a0',
  });

  await catalog.ensureReady();
  const [saved] = await database.database
    .select()
    .from(userProviderTable)
    .where(eq(userProviderTable.providerId, 'openai'));
  expect(saved).toMatchObject({
    providerId: 'openai',
    name: 'My OpenAI',
    isEnabled: true,
    apiKeys: [{ id: 'saved', key: 'test-key', isEnabled: true }],
  });

  const before = await database.database.select().from(userProviderTable);
  await uninstallTestHost();
  await installTestHost({ DbService: database.dbService }, [ProviderCatalogRuntime]);
  await application.get('ProviderCatalogRuntime').ensureReady();
  expect(await database.database.select().from(userProviderTable)).toEqual(before);
});

test('an emptied provider list stays empty across restarts', async () => {
  await database.database.insert(userProviderTable).values({
    providerId: 'openai',
    name: 'OpenAI',
    presetProviderId: 'openai',
    orderKey: 'a0',
  });
  await catalog.ensureReady();
  await database.database.delete(userProviderTable);
  await uninstallTestHost();
  await installTestHost({ DbService: database.dbService }, [ProviderCatalogRuntime]);
  await application.get('ProviderCatalogRuntime').ensureReady();
  expect(await database.database.select().from(userProviderTable)).toEqual([]);
});

test('backup admission sees pending initialization and frozen storage rejects a new seed', async () => {
  const release = storageMutationGate.freeze();
  try {
    expect(() => catalog.ensureReady()).toThrow();
  } finally {
    release();
  }

  let finish!: () => void;
  let started!: () => void;
  const reachedSeed = new Promise<void>((resolve) => {
    started = resolve;
  });
  jest.spyOn(seeding, 'seedPresetProviders').mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
        started();
      }),
  );

  const initializing = catalog.ensureReady();
  expect(catalog.hasPendingStorageWork()).toBe(true);
  await reachedSeed;
  finish();
  await initializing;
  expect(catalog.hasPendingStorageWork()).toBe(false);
});
