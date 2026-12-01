import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { eq } from 'drizzle-orm';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/CacheService';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import {
  agentSessionTable,
  agentTable,
  aiUsageRecordTable,
  DEFAULT_PREFERENCE_SCOPE,
  desktopConnectionTable,
  paintingBoardTable,
  paintingTable,
  preferenceTable,
  userModelTable,
  userProviderTable,
} from '@/backend/data/db/schemas';
import { cloudProviderSeed } from '@/backend/data/db/seeding/seeders/cloudProviderSeed';
import { PreferenceSeeder } from '@/backend/data/db/seeding/seeders/PreferenceSeeder';
import { PresetProviderSeeder } from '@/backend/data/db/seeding/seeders/PresetProviderSeeder';
import { SeedRunner } from '@/backend/data/db/seeding/SeedRunner';
import { PreferenceService } from '@/backend/data/PreferenceService';
import { createTestDb, type TestDb } from '@/backend/data/services/__tests__/_testDb';
import { agentService } from '@/backend/data/services/AgentService';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { CLOUD_PROVIDER_ID, type CloudModel } from '@/shared/contracts/cloud';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import { createUniqueModelId } from '@/shared/data/types/model';

import { adoptCloudDefaultModel } from '../adoptCloudDefaultModel';
import { projectCloudModels } from '../projectCloudModels';
import { cloudSnapshot } from './_cloudFixtures';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const DEFAULT_MODEL_ID = 'deepseek-free';
const DEFAULT_UNIQUE_MODEL_ID = createUniqueModelId(CLOUD_PROVIDER_ID, DEFAULT_MODEL_ID);

const defaultCloudModel: CloudModel = {
  ...cloudSnapshot().models[0]!,
  id: DEFAULT_MODEL_ID,
  display_name: 'DeepSeek Free',
  requires_plan: false,
  is_free: true,
  is_default: true,
  standalone: true,
};

let db: TestDb;
let preference: PreferenceService;
let cache: CacheService;
let initialAgentId: string;

beforeEach(async () => {
  setActiveProfile(LOCAL_PROFILE);
  installProviderRegistryTestSnapshot();
  db = createTestDb(new DatabaseSync(':memory:'));
  await new SeedRunner(db.dbService).runAll([
    new PreferenceSeeder(),
    cloudProviderSeed,
    new PresetProviderSeeder(),
  ]);
  preference = new PreferenceService(db.dbService);
  await preference._doInit();
  cache = new CacheService(createInMemoryBackendCacheStorage());
  await cache._doInit();
  await installTestHost({
    DbService: db.dbService,
    PreferenceService: preference,
  });
  const initialAgent = await agentService.createInitialAgent({ name: 'Cherry Agent' });
  if (!initialAgent) throw new Error('Expected initial seeded agent');
  initialAgentId = initialAgent.id;
  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', [defaultCloudModel], () => {}),
  );
});

afterEach(async () => {
  await uninstallTestHost();
  setActiveProfile(LOCAL_PROFILE);
  jest.restoreAllMocks();
  db.sqlite.close();
});

async function runAdopt() {
  return adoptCloudDefaultModel(
    { db: db.dbService, preference, cache },
    DEFAULT_MODEL_ID,
    () => {},
  );
}

test('adopts the Cloud default model once for a brand-new installation', async () => {
  const prefListener = jest.fn();
  const dataChanges: string[][] = [];
  const unsubscribePref = preference.subscribeChange('agent.default_model_id')(prefListener);
  const unsubscribeData = subscribeDataApiChanges((paths) => dataChanges.push([...paths]));

  try {
    await expect(runAdopt()).resolves.toBe(true);

    expect(preference.readCached('agent.default_model_id')).toBe(DEFAULT_UNIQUE_MODEL_ID);
    expect(preference.readCached('feature.translate.model_id')).toBeNull();
    expect(preference.readCached('agent.session_naming.model_id')).toBeNull();
    expect(preference.readCached('feature.paintings.default_model_id')).toBeNull();
    expect(prefListener).toHaveBeenCalledTimes(1);
    expect(cache.getPersist('cloud.default_model_adopted')).toBe(true);
    expect(dataChanges).toContainEqual(['/agents', `/agents/${initialAgentId}`]);

    const [storedPref] = await db.database
      .select()
      .from(preferenceTable)
      .where(eq(preferenceTable.key, 'agent.default_model_id'));
    expect(storedPref?.value).toBe(DEFAULT_UNIQUE_MODEL_ID);

    const [agentRow] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(agentRow?.model).toBe(DEFAULT_UNIQUE_MODEL_ID);

    // Clearing defaults later does not re-adopt once the installation marker is persisted.
    await preference.set('agent.default_model_id', null);
    await db.database
      .update(agentTable)
      .set({ model: null })
      .where(eq(agentTable.id, initialAgentId));
    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  } finally {
    unsubscribePref();
    unsubscribeData();
  }
});

describe('leaves existing installations untouched', () => {
  test.each([
    'agent.default_model_id',
    'agent.session_naming.model_id',
    'feature.translate.model_id',
    'feature.paintings.default_model_id',
  ] as const)('skips when preference %s is already set', async (key) => {
    await preference.set(key, 'openai::gpt-4o');

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBe(
      key === 'agent.default_model_id' ? 'openai::gpt-4o' : null,
    );
    expect(cache.getPersist('cloud.default_model_adopted')).toBe(false);
  });

  test('skips when preference DB has a configured value outside cache', async () => {
    await db.database
      .insert(preferenceTable)
      .values({
        key: 'feature.translate.model_id',
        scope: DEFAULT_PREFERENCE_SCOPE,
        value: 'openai::gpt-4o',
      })
      .onConflictDoUpdate({
        target: [preferenceTable.scope, preferenceTable.key],
        set: { value: 'openai::gpt-4o' },
      });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
    expect(cache.getPersist('cloud.default_model_adopted')).toBe(false);
  });

  test('skips when a non-Cloud model exists even if disabled and hidden', async () => {
    await db.database.insert(userModelTable).values({
      id: 'openai::gpt-4o',
      providerId: 'openai',
      modelId: 'gpt-4o',
      presetModelId: 'gpt-4o',
      name: 'GPT-4o',
      isEnabled: false,
      isHidden: true,
      orderKey: 'a0',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when any non-Cloud provider is enabled, has keys, or is custom', async () => {
    await db.database
      .update(userProviderTable)
      .set({ isEnabled: true })
      .where(eq(userProviderTable.providerId, 'openai'));
    await expect(runAdopt()).resolves.toBe(false);

    await db.database
      .update(userProviderTable)
      .set({ isEnabled: false, apiKeys: [{ id: 'k1', key: 'sk-test', isEnabled: true }] })
      .where(eq(userProviderTable.providerId, 'openai'));
    await expect(runAdopt()).resolves.toBe(false);

    await db.database
      .update(userProviderTable)
      .set({ apiKeys: [] })
      .where(eq(userProviderTable.providerId, 'openai'));
    await db.database.insert(userProviderTable).values({
      providerId: 'custom-provider',
      name: 'Custom',
      presetProviderId: null,
      isEnabled: false,
      orderKey: 'z0',
    });
    await expect(runAdopt()).resolves.toBe(false);
  });

  test('skips when the CherryAI provider is disabled or the target model is not projected', async () => {
    await db.database
      .update(userProviderTable)
      .set({ isEnabled: false })
      .where(eq(userProviderTable.providerId, CLOUD_PROVIDER_ID));
    await expect(runAdopt()).resolves.toBe(false);

    await db.database
      .update(userProviderTable)
      .set({ isEnabled: true })
      .where(eq(userProviderTable.providerId, CLOUD_PROVIDER_ID));
    await db.database
      .update(userModelTable)
      .set({ isEnabled: false, isHidden: true })
      .where(eq(userModelTable.id, DEFAULT_UNIQUE_MODEL_ID));
    await expect(runAdopt()).resolves.toBe(false);
  });

  test('skips when an agent session exists', async () => {
    await db.database.insert(agentSessionTable).values({
      id: mockRandomUUID(),
      agentId: initialAgentId,
      name: 'Existing chat',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when AI usage history exists even without sessions', async () => {
    await db.database.insert(aiUsageRecordTable).values({
      id: mockRandomUUID(),
      requestId: mockRandomUUID(),
      recordKind: 'invocation',
      requestCount: 1,
      providerId: 'openai',
      modelId: 'gpt-4o',
      modality: 'language',
      apiKeyAttribution: 'unknown',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when a painting exists', async () => {
    const boardId = mockRandomUUID();
    await db.database.insert(paintingBoardTable).values({ id: boardId, title: 'Board' });
    await db.database.insert(paintingTable).values({
      id: mockRandomUUID(),
      boardId,
      providerId: 'openai',
      prompt: 'draw',
      orderKey: 'a0',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when a desktop connection exists', async () => {
    await db.database.insert(desktopConnectionTable).values({
      id: mockRandomUUID(),
      name: 'Desktop',
      deviceId: 'dev-1',
      desktopIdentity: 'desktop-1',
      grants: [],
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when the initial agent already has a model, was soft-deleted, or has a sibling', async () => {
    await db.database
      .update(agentTable)
      .set({ model: DEFAULT_UNIQUE_MODEL_ID })
      .where(eq(agentTable.id, initialAgentId));
    await expect(runAdopt()).resolves.toBe(false);

    await db.database
      .update(agentTable)
      .set({ model: null, deletedAt: Date.now() })
      .where(eq(agentTable.id, initialAgentId));
    await expect(runAdopt()).resolves.toBe(false);

    await db.database
      .update(agentTable)
      .set({ deletedAt: null })
      .where(eq(agentTable.id, initialAgentId));
    await db.database.insert(agentTable).values({
      id: mockRandomUUID(),
      name: 'Second Agent',
      orderKey: 'a1',
    });
    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips on enterprise profiles', async () => {
    setActiveProfile({
      id: 'enterprise',
      identity: { deployment: 'server', subject: 'user', authentication: 'password' },
      address: 'https://enterprise.example',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });
});

test('rolls back writes and skips cache or Data API publication when assertCurrent aborts mid-tx', async () => {
  const dataChanges: string[][] = [];
  const unsubscribeData = subscribeDataApiChanges((paths) => dataChanges.push([...paths]));
  let checks = 0;

  try {
    await expect(
      adoptCloudDefaultModel({ db: db.dbService, preference, cache }, DEFAULT_MODEL_ID, () => {
        if (++checks >= 3) throw new Error('account changed');
      }),
    ).rejects.toThrow('account changed');

    expect(preference.readCached('agent.default_model_id')).toBeNull();
    expect(cache.getPersist('cloud.default_model_adopted')).toBe(false);
    expect(dataChanges).toEqual([]);

    const [storedPref] = await db.database
      .select()
      .from(preferenceTable)
      .where(eq(preferenceTable.key, 'agent.default_model_id'));
    expect(storedPref?.value).toBeNull();

    const [agentRow] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(agentRow?.model).toBeNull();
  } finally {
    unsubscribeData();
  }
});
