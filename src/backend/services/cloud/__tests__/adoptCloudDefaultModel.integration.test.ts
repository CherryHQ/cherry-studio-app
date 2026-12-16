import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { eq } from 'drizzle-orm';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import {
  agentGlobalSkillTable,
  agentSessionTable,
  agentTable,
  aiUsageRecordTable,
  appStateTable,
  DEFAULT_PREFERENCE_SCOPE,
  INITIAL_AGENT_RETIRED_KEY,
  creationBoardTable,
  creationTable,
  desktopConnectionTable,
  fileEntryTable,
  mcpServerTable,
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
import { CLOUD_AUTO_MODEL_ID, CLOUD_PROVIDER_ID, type CloudModel } from '@/shared/contracts/cloud';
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
  return adoptCloudDefaultModel({ db: db.dbService, preference }, DEFAULT_MODEL_ID, () => {});
}

test('adopts into agent.default_model_id and initial agent when unset, and can adopt again after both are cleared', async () => {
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

    // Clearing both defaults again allows a subsequent sign-in to populate the Cloud default model.
    await preference.set('agent.default_model_id', null);
    await db.database
      .update(agentTable)
      .set({ model: null })
      .where(eq(agentTable.id, initialAgentId));
    await expect(runAdopt()).resolves.toBe(true);
    expect(preference.readCached('agent.default_model_id')).toBe(DEFAULT_UNIQUE_MODEL_ID);

    const [repopulatedAgent] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(repopulatedAgent?.model).toBe(DEFAULT_UNIQUE_MODEL_ID);
  } finally {
    unsubscribePref();
    unsubscribeData();
  }
});

test('still adopts on existing installations when agent.default_model_id and the initial agent model are unset', async () => {
  await preference.set('agent.session_naming.model_id', 'openai::gpt-4o');
  await preference.set('feature.translate.model_id', 'openai::gpt-4o');
  await preference.set('feature.paintings.default_model_id', 'openai::gpt-4o');

  await db.database.insert(userProviderTable).values({
    providerId: 'openai',
    name: 'OpenAI',
    presetProviderId: 'openai',
    isEnabled: true,
    apiKeys: [{ id: 'k1', key: 'sk-test', isEnabled: true }],
    orderKey: 'a1',
  });
  await db.database.insert(userProviderTable).values({
    providerId: 'custom-provider',
    name: 'Custom',
    presetProviderId: null,
    isEnabled: true,
    orderKey: 'z0',
  });
  await db.database.insert(userModelTable).values({
    id: 'openai::gpt-4o',
    providerId: 'openai',
    modelId: 'gpt-4o',
    presetModelId: 'gpt-4o',
    name: 'GPT-4o',
    isEnabled: true,
    isHidden: false,
    orderKey: 'a0',
  });

  await db.database.insert(agentSessionTable).values({
    id: mockRandomUUID(),
    agentId: initialAgentId,
    name: 'Existing chat',
  });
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
  const boardId = mockRandomUUID();
  await db.database.insert(creationBoardTable).values({ id: boardId, title: 'Board' });
  await db.database.insert(creationTable).values({
    id: mockRandomUUID(),
    boardId,
    providerId: 'openai',
    prompt: 'draw',
    orderKey: 'a0',
  });
  await db.database.insert(desktopConnectionTable).values({
    id: mockRandomUUID(),
    name: 'Desktop',
    deviceId: 'dev-1',
    desktopIdentity: 'desktop-1',
    grants: [],
  });
  await db.database.insert(mcpServerTable).values({
    id: mockRandomUUID(),
    name: 'Remote MCP',
    origin: 'remote',
    endpointUrl: 'https://mcp.example',
  });
  await db.database.insert(agentGlobalSkillTable).values({
    id: mockRandomUUID(),
    name: 'custom-skill',
    folderName: 'custom-skill',
    source: 'marketplace',
    contentHash: 'directory-sha256:abc',
    manifest: [],
    profile: { declaredTools: [] },
  });
  await db.database.insert(fileEntryTable).values({
    id: mockRandomUUID(),
    filename: 'notes.md',
    mediaType: 'text/markdown',
    size: 12,
  });

  const [initialAgentRow] = await db.database
    .select({ createdAt: agentTable.createdAt })
    .from(agentTable)
    .where(eq(agentTable.id, initialAgentId));
  await db.database
    .update(agentTable)
    .set({
      instructions: 'Always answer concisely',
      avatar: '🤖',
      mode: 'minimal',
      toolApprovalMode: 'default',
    })
    .where(eq(agentTable.id, initialAgentId));

  const secondAgentId = mockRandomUUID();
  await db.database.insert(agentTable).values({
    id: secondAgentId,
    name: 'Second Agent',
    model: null,
    createdAt: initialAgentRow!.createdAt + 1000,
    updatedAt: initialAgentRow!.createdAt + 1000,
    orderKey: 'a1',
  });

  await expect(runAdopt()).resolves.toBe(true);
  expect(preference.readCached('agent.default_model_id')).toBe(DEFAULT_UNIQUE_MODEL_ID);
  expect(preference.readCached('agent.session_naming.model_id')).toBe('openai::gpt-4o');
  expect(preference.readCached('feature.translate.model_id')).toBe('openai::gpt-4o');
  expect(preference.readCached('feature.paintings.default_model_id')).toBe('openai::gpt-4o');

  const [updatedInitial] = await db.database
    .select({ model: agentTable.model })
    .from(agentTable)
    .where(eq(agentTable.id, initialAgentId));
  expect(updatedInitial?.model).toBe(DEFAULT_UNIQUE_MODEL_ID);

  const [untouchedSecond] = await db.database
    .select({ model: agentTable.model })
    .from(agentTable)
    .where(eq(agentTable.id, secondAgentId));
  expect(untouchedSecond?.model).toBeNull();
});

describe('skips when default model, initial agent, or Cloud provider state disqualifies adoption', () => {
  test('skips when agent.default_model_id is already set in cache', async () => {
    await preference.set('agent.default_model_id', 'openai::gpt-4o');

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBe('openai::gpt-4o');

    const [agentRow] = await db.database
      .select({ model: agentTable.model })
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(agentRow?.model).toBeNull();
  });

  test('skips when agent.default_model_id is already set in DB outside cache', async () => {
    await db.database
      .insert(preferenceTable)
      .values({
        key: 'agent.default_model_id',
        scope: DEFAULT_PREFERENCE_SCOPE,
        value: 'openai::gpt-4o',
      })
      .onConflictDoUpdate({
        target: [preferenceTable.scope, preferenceTable.key],
        set: { value: 'openai::gpt-4o' },
      });

    await expect(runAdopt()).resolves.toBe(false);

    const [agentRow] = await db.database
      .select({ model: agentTable.model })
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(agentRow?.model).toBeNull();
  });

  test('skips when the initial agent already has a model set', async () => {
    await db.database
      .update(agentTable)
      .set({ model: DEFAULT_UNIQUE_MODEL_ID })
      .where(eq(agentTable.id, initialAgentId));

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when the initial agent was soft-deleted even if another unset agent exists', async () => {
    const [initialAgentRow] = await db.database
      .select({ createdAt: agentTable.createdAt })
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    await db.database
      .update(agentTable)
      .set({ model: null, deletedAt: Date.now() })
      .where(eq(agentTable.id, initialAgentId));
    await db.database.insert(agentTable).values({
      id: mockRandomUUID(),
      name: 'Second Agent',
      model: null,
      createdAt: initialAgentRow!.createdAt + 1000,
      updatedAt: initialAgentRow!.createdAt + 1000,
      orderKey: 'a1',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
  });

  test('skips when the initial agent was permanently purged from trash even if another unset agent exists', async () => {
    const [initialAgentRow] = await db.database
      .select({ createdAt: agentTable.createdAt })
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    const secondAgentId = mockRandomUUID();
    await db.database.insert(agentTable).values({
      id: secondAgentId,
      name: 'Second Agent',
      model: null,
      createdAt: initialAgentRow!.createdAt + 1000,
      updatedAt: initialAgentRow!.createdAt + 1000,
      orderKey: 'a1',
    });
    await db.database.delete(agentTable).where(eq(agentTable.id, initialAgentId));
    await db.database.insert(appStateTable).values({
      key: INITIAL_AGENT_RETIRED_KEY,
      value: true,
      createdAt: 1,
      updatedAt: 1,
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
    const [second] = await db.database
      .select({ model: agentTable.model })
      .from(agentTable)
      .where(eq(agentTable.id, secondAgentId));
    expect(second?.model).toBeNull();
  });

  test('skips when no non-enterprise agent exists', async () => {
    await db.database.delete(agentTable).where(eq(agentTable.id, initialAgentId));
    await db.database.insert(agentTable).values({
      id: mockRandomUUID(),
      name: 'Managed Enterprise Agent',
      managedRemoteId: 'remote-1',
      model: null,
      orderKey: 'a0',
    });

    await expect(runAdopt()).resolves.toBe(false);
    expect(preference.readCached('agent.default_model_id')).toBeNull();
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

test('aborts adoption when an optimistic user preference write starts mid-transaction', async () => {
  let checks = 0;
  let userWrite: Promise<void> | undefined;

  const adopted = await adoptCloudDefaultModel(
    { db: db.dbService, preference },
    DEFAULT_MODEL_ID,
    () => {
      if (++checks === 2) {
        userWrite = preference.set('agent.default_model_id', 'openai::gpt-4o');
      }
    },
  );

  expect(adopted).toBe(false);
  await userWrite;
  expect(preference.readCached('agent.default_model_id')).toBe('openai::gpt-4o');

  const [storedPref] = await db.database
    .select()
    .from(preferenceTable)
    .where(eq(preferenceTable.key, 'agent.default_model_id'));
  expect(storedPref?.value).toBe('openai::gpt-4o');

  const [agentRow] = await db.database
    .select()
    .from(agentTable)
    .where(eq(agentTable.id, initialAgentId));
  expect(agentRow?.model).toBeNull();
});

test('rolls back agent and preference writes when an optimistic user write arrives before commit', async () => {
  const dataChanges: string[][] = [];
  const unsubscribeData = subscribeDataApiChanges((paths) => dataChanges.push([...paths]));
  const realWriteInTx = preference.writeInTx.bind(preference);
  let userWrite: Promise<void> | undefined;

  jest.spyOn(preference, 'writeInTx').mockImplementationOnce(async (tx, key, value) => {
    userWrite = preference.set('agent.default_model_id', 'openai::gpt-4o');
    return realWriteInTx(tx, key, value);
  });

  try {
    const adopted = await runAdopt();

    expect(adopted).toBe(false);
    expect(dataChanges).toEqual([]);
    await userWrite;
    expect(preference.readCached('agent.default_model_id')).toBe('openai::gpt-4o');

    const [storedPref] = await db.database
      .select()
      .from(preferenceTable)
      .where(eq(preferenceTable.key, 'agent.default_model_id'));
    expect(storedPref?.value).toBe('openai::gpt-4o');

    const [agentRow] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(agentRow?.model).toBeNull();
  } finally {
    unsubscribeData();
  }
});

test('rolls back writes and skips Data API publication when assertCurrent aborts mid-tx', async () => {
  const dataChanges: string[][] = [];
  const unsubscribeData = subscribeDataApiChanges((paths) => dataChanges.push([...paths]));
  let checks = 0;

  try {
    await expect(
      adoptCloudDefaultModel({ db: db.dbService, preference }, DEFAULT_MODEL_ID, () => {
        if (++checks >= 3) throw new Error('account changed');
      }),
    ).rejects.toThrow('account changed');

    expect(preference.readCached('agent.default_model_id')).toBeNull();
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

test.each([
  {
    preferenceModel: null,
    agentModel: DEFAULT_UNIQUE_MODEL_ID,
    changePreference: true,
    changeAgent: true,
  },
  {
    preferenceModel: DEFAULT_UNIQUE_MODEL_ID,
    agentModel: null,
    changePreference: true,
    changeAgent: true,
  },
  {
    preferenceModel: 'openai::gpt-4o',
    agentModel: DEFAULT_UNIQUE_MODEL_ID,
    changePreference: false,
    changeAgent: true,
  },
  {
    preferenceModel: DEFAULT_UNIQUE_MODEL_ID,
    agentModel: 'openai::gpt-4o',
    changePreference: true,
    changeAgent: false,
  },
  {
    preferenceModel: 'openai::gpt-4o',
    agentModel: 'cherryai-subscription::another-paid',
    changePreference: false,
    changeAgent: false,
  },
] as const)(
  'activation replaces only unset or free defaults ($preferenceModel, $agentModel)',
  async ({ preferenceModel, agentModel, changePreference, changeAgent }) => {
    const paidModel = cloudSnapshot().models[0]!;
    const paidId = createUniqueModelId(CLOUD_PROVIDER_ID, paidModel.id);
    await db.dbService.withWriteTx((tx) =>
      projectCloudModels(
        tx,
        'https://cloud.example',
        [defaultCloudModel, paidModel, { ...paidModel, id: 'another-paid' }],
        () => {},
      ),
    );
    await db.database.insert(userProviderTable).values({
      providerId: 'openai',
      name: 'OpenAI',
      presetProviderId: 'openai',
      isEnabled: true,
      apiKeys: [{ id: 'k1', key: 'sk-test', isEnabled: true }],
      orderKey: 'a1',
    });
    await db.database.insert(userModelTable).values({
      id: 'openai::gpt-4o',
      providerId: 'openai',
      modelId: 'gpt-4o',
      presetModelId: 'gpt-4o',
      name: 'GPT-4o',
      isEnabled: true,
      isHidden: false,
      orderKey: 'a0',
    });
    await preference.set('agent.default_model_id', preferenceModel);
    await db.database
      .update(agentTable)
      .set({ model: agentModel })
      .where(eq(agentTable.id, initialAgentId));
    await expect(
      adoptCloudDefaultModel(
        { db: db.dbService, preference },
        paidModel.id,
        () => {},
        new Set([DEFAULT_UNIQUE_MODEL_ID]),
      ),
    ).resolves.toBe(changePreference || changeAgent);
    expect(preference.readCached('agent.default_model_id')).toBe(
      changePreference ? paidId : preferenceModel,
    );
    const [initial] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, initialAgentId));
    expect(initial?.model).toBe(changeAgent ? paidId : agentModel);
  },
);

test('adopts virtual auto model into agent.default_model_id and initial agent when projected', async () => {
  const autoUniqueId = createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID);
  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(
      tx,
      'https://cloud.example',
      [{ ...defaultCloudModel, id: CLOUD_AUTO_MODEL_ID, display_name: '默认' }],
      () => {},
    ),
  );

  await expect(
    adoptCloudDefaultModel({ db: db.dbService, preference }, CLOUD_AUTO_MODEL_ID, () => {}),
  ).resolves.toBe(true);

  expect(preference.readCached('agent.default_model_id')).toBe(autoUniqueId);
  const [agentRow] = await db.database
    .select()
    .from(agentTable)
    .where(eq(agentTable.id, initialAgentId));
  expect(agentRow?.model).toBe(autoUniqueId);
});
