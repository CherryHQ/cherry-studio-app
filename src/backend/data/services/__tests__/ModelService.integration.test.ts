import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { createModelHandlers } from '@/backend/data/api/handlers/models';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { agentTable, userProviderTable } from '@/backend/data/db/schemas';
import { userModelTable } from '@/backend/data/db/schemas/userModel';
import {
  installProviderRegistryTestSnapshot,
  providerRegistryTestSnapshot,
} from '@/backend/data/services/providerRegistryTestSnapshot';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { ErrorCode } from '@/shared/data/api/errors';
import { createUniqueModelId, ENDPOINT_TYPE, MODEL_CAPABILITY } from '@/shared/data/types/model';

import type { PreferenceService } from '../../PreferenceService';
import { ModelService } from '../ModelService';
import { providerRegistryService } from '../ProviderRegistryService';
import { ProviderService } from '../ProviderService';
import { createTestDb } from './_testDb';

const providers = new ProviderService(async () => {});
const providerId = 'copied-302ai';
const modelId = 'served-name';
const pricing = { input: { perMillionTokens: 0.9 }, output: { perMillionTokens: 1.2 } };

function installCatalog(inputPrice = 0.9) {
  providerRegistryService.installRemoteSnapshot(
    providerRegistryService.parseRemoteSnapshot({
      models: {
        version: 'test',
        models: [
          {
            id: 'catalog-model',
            name: 'Base model',
            pricing: { input: { perMillionTokens: 0.1 }, output: { perMillionTokens: 0.2 } },
          },
        ],
      },
      providerModels: {
        version: 'test',
        overrides: [
          {
            providerId: '302ai',
            modelId: 'catalog-model',
            apiModelId: modelId,
            name: 'Provider model',
            pricing: { ...pricing, input: { perMillionTokens: inputPrice } },
            endpointTypes: ['openai-chat-completions'],
          },
        ],
      },
    }),
  );
}

describe('ModelService copied provider metadata', () => {
  let sqlite: DatabaseSync;
  let models: ModelService;
  let getAllAsync: jest.SpyInstance;

  beforeEach(async () => {
    installProviderRegistryTestSnapshot();
    installCatalog();
    sqlite = new DatabaseSync(':memory:');
    const db = createTestDb(sqlite);
    const sqliteReader = db.dbService.getSqlite();
    getAllAsync = jest.spyOn(sqliteReader, 'getAllAsync');
    jest.spyOn(db.dbService, 'getSqlite').mockReturnValue(sqliteReader);
    await installTestHost({
      DbService: db.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    await providers.create({
      name: 'Copy',
      providerId,
      presetProviderId: '302ai',
    });
    models = new ModelService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
    installProviderRegistryTestSnapshot();
  });

  it.each(['create', 'batch', 'reconcile-workflow'] as const)(
    'inherits the copied preset through %s and every read surface',
    async (path) => {
      const input = { modelId, providerId };
      if (path === 'create') await models.createFromRegistry(input);
      else if (path === 'batch') await models.createDtos([input]);
      else await models.reconcileProviderModels(providerId, { toAdd: [input] });

      const expected = {
        id: `${providerId}::${modelId}`,
        providerId,
        modelId,
        apiModelId: modelId,
        presetModelId: 'catalog-model',
        name: 'Provider model',
        pricing,
      };
      await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject(expected);
      await expect(models.getById(expected.id)).resolves.toMatchObject(expected);
      getAllAsync.mockClear();
      await expect(models.list({ providerId })).resolves.toEqual([
        expect.objectContaining(expected),
      ]);
      expect(getAllAsync).toHaveBeenNthCalledWith(1, expect.stringContaining('FROM "user_model"'), [
        providerId,
      ]);
      expect(getAllAsync).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('FROM "user_provider"'),
        [providerId],
      );
      await expect(models.getNamesByUniqueIds([expected.id])).resolves.toEqual(
        new Map([[expected.id, 'Provider model']]),
      );
    },
  );

  it('compares edits against provider pricing and keeps explicit overrides across catalog updates', async () => {
    await models.createDtos([{ modelId, providerId }]);
    await models.update(providerId, modelId, { pricing });
    expect(sqlite.prepare('SELECT pricing FROM user_model').get()).toEqual({ pricing: null });
    installCatalog(1.5);
    await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject({
      pricing: { input: { perMillionTokens: 1.5 } },
    });
    const customPrice = { ...pricing, input: { perMillionTokens: 5 } };
    await models.bulkUpdate([{ modelId, providerId, patch: { pricing: customPrice } }]);
    installCatalog(2);
    await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject({
      pricing: customPrice,
    });
  });

  it('uses the preset identity through the model-add lookup endpoint', async () => {
    const handlers = createModelHandlers(models, {
      filter: async (candidates) => [...candidates],
      forPainting: async (candidates) => [...candidates],
    });
    const discovered = await handlers['/providers/:providerId/models:resolve'].GET({
      params: { providerId },
      query: { ids: [modelId] },
    });
    expect(discovered).toEqual([
      expect.objectContaining({
        providerId,
        apiModelId: modelId,
        presetModelId: 'catalog-model',
        name: 'Provider model',
        pricing,
      }),
    ]);
  });

  it('keeps provider-only image editing metadata on copied providers', async () => {
    installProviderRegistryTestSnapshot();
    const imageProviderId = 'copied-aihubmix';
    await providers.create({
      name: 'Images',
      providerId: imageProviderId,
      presetProviderId: 'aihubmix',
    });
    const imageModelId = 'ernie-irag-edit';
    await models.createFromRegistry({ providerId: imageProviderId, modelId: imageModelId });
    const model = await models.getByKey(imageProviderId, imageModelId);
    expect(model.imageGeneration?.modes.edit).toBeDefined();
    const handlers = createModelHandlers(models, {
      filter: async (candidates) => [...candidates],
      forPainting: async (candidates) => [...candidates],
    });
    await expect(
      handlers['/providers/:providerId/models/:modelId*/image-generation-support'].GET({
        params: { providerId: imageProviderId, modelId: imageModelId },
      }),
    ).resolves.toEqual(model.imageGeneration);
  });
});

describe('ModelService historical custom models', () => {
  const providerId = 'copied-openai-codex';
  const modelIds = ['gpt-6.2-astra', 'gpt-6.2-sol'];
  const defaultChatEndpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
  let sqlite: DatabaseSync;
  let models: ModelService;

  beforeEach(async () => {
    installProviderRegistryTestSnapshot();
    sqlite = new DatabaseSync(':memory:');
    const db = createTestDb(sqlite);
    await installTestHost({
      DbService: db.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    await providers.create({
      name: 'Codex copy',
      providerId,
      presetProviderId: 'openai-codex',
      defaultChatEndpoint,
      endpointConfigs: { [defaultChatEndpoint]: { baseUrl: 'https://example.test/v1' } },
    });
    await db.database.insert(userModelTable).values(
      modelIds.map((modelId, index) => ({
        id: createUniqueModelId(providerId, modelId),
        providerId,
        modelId,
        presetModelId: null,
        name: modelId,
        capabilities: [],
        supportsStreaming: true,
        orderKey: `a${index}`,
      })),
    );
    models = new ModelService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  it.each(modelIds)(
    'recovers capabilities for %s until the user explicitly clears them',
    async (modelId) => {
      const id = createUniqueModelId(providerId, modelId);
      await expect(models.getById(id)).resolves.toMatchObject({
        presetModelId: null,
        capabilities: expect.arrayContaining([MODEL_CAPABILITY.FUNCTION_CALL]),
      });

      await expect(models.update(providerId, modelId, { capabilities: [] })).resolves.toMatchObject(
        {
          capabilities: [],
        },
      );
      expect(
        sqlite
          .prepare('SELECT capabilities, capabilities_explicit FROM user_model WHERE id = ?')
          .get(id),
      ).toEqual({ capabilities: '[]', capabilities_explicit: 1 });
      await expect(models.getById(id)).resolves.toMatchObject({ capabilities: [] });
      await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject({
        capabilities: [],
      });
    },
  );

  it('keeps the copied provider default after clearing the model endpoint override', async () => {
    const modelId = 'gpt-6.2-astra';
    const id = createUniqueModelId(providerId, modelId);
    await models.update(providerId, modelId, { endpointTypes: [defaultChatEndpoint] });
    await expect(models.update(providerId, modelId, { endpointTypes: [] })).resolves.toMatchObject({
      endpointTypes: [],
    });
    expect(sqlite.prepare('SELECT endpoint_types FROM user_model WHERE id = ?').get(id)).toEqual({
      endpoint_types: '[]',
    });
    await expect(models.getById(id)).resolves.toMatchObject({ endpointTypes: [] });
    await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject({
      endpointTypes: [],
    });
  });
});

describe('ModelService legacy MiMo identities', () => {
  const legacyModels = [
    ['mimo-v2-5', 'mimo-v2.5'],
    ['mimo-v2-5-pro', 'mimo-v2.5-pro'],
    ['mimo-v2-5-pro-ultraspeed', 'mimo-v2.5-pro-ultraspeed'],
    ['mimo-v2-6-flash', 'mimo-v2.6-flash'],
    ['mimo-v2-6-pro', 'mimo-v2.6-pro'],
    ['mimo-v2-6-pro-ultraspeed', 'mimo-v2.6-pro-ultraspeed'],
  ] as const;
  let sqlite: DatabaseSync;
  let db: ReturnType<typeof createTestDb>;
  let models: ModelService;

  beforeEach(async () => {
    installProviderRegistryTestSnapshot();
    sqlite = new DatabaseSync(':memory:');
    db = createTestDb(sqlite);
    await installTestHost({
      DbService: db.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    models = new ModelService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
    installProviderRegistryTestSnapshot();
  });

  it.each([
    ['mimo', false],
    ['copied-mimo', false],
    ['mimo', true],
    ['copied-mimo', true],
  ] as const)(
    'corrects request IDs without rewriting %s records or Agent references (old catalog: %s)',
    async (providerId, oldCatalog) => {
      if (oldCatalog) {
        providerRegistryService.installRemoteSnapshot({
          ...providerRegistryTestSnapshot,
          providerModels: {
            ...providerRegistryTestSnapshot.providerModels,
            overrides: providerRegistryTestSnapshot.providerModels.overrides.map((override) =>
              override.providerId === 'mimo' ? { ...override, apiModelId: undefined } : override,
            ),
          },
        });
      }
      await providers.create({
        name: 'MiMo',
        providerId,
        presetProviderId: 'mimo',
      });
      await models.createDtos(
        [...legacyModels.map(([id]) => id), 'mimo-v2.6-pro'].map((modelId) => ({
          modelId,
          providerId,
          name: `My ${modelId}`,
          maxOutputTokens: 8192,
        })),
      );
      const selectedId = createUniqueModelId(providerId, 'mimo-v2-6-pro');
      await db.database
        .insert(agentTable)
        .values({ name: 'MiMo Agent', model: selectedId, orderKey: 'a0' });
      const savedRows = sqlite.prepare('SELECT * FROM user_model ORDER BY id').all();
      const listed = await models.list({ providerId });

      for (const [modelId, apiModelId] of legacyModels) {
        const expected = {
          id: createUniqueModelId(providerId, modelId),
          providerId,
          modelId,
          apiModelId,
          presetModelId: modelId,
          name: `My ${modelId}`,
          maxOutputTokens: 8192,
        };
        const saved = await models.getByKey(providerId, modelId);
        expect(saved).toMatchObject(expected);
        await expect(models.getById(expected.id)).resolves.toMatchObject(expected);
        expect(listed).toContainEqual(expect.objectContaining(expected));
      }
      await expect(models.getByKey(providerId, 'mimo-v2.6-pro')).resolves.toMatchObject({
        id: createUniqueModelId(providerId, 'mimo-v2.6-pro'),
        modelId: 'mimo-v2.6-pro',
        apiModelId: 'mimo-v2.6-pro',
      });
      expect(sqlite.prepare('SELECT * FROM user_model ORDER BY id').all()).toEqual(savedRows);
      expect(sqlite.prepare('SELECT model FROM agent').get()).toEqual({ model: selectedId });
    },
  );

  it.each([
    ['custom-mimo', undefined, 'mimo-v2-6-pro'],
    ['mimo', 'mimo', null],
    ['mimo', 'mimo', 'mimo-v2-6-flash'],
  ] as const)(
    'preserves explicit aliases for %s with preset %s and model preset %s',
    async (providerId, presetProviderId, presetModelId) => {
      await providers.create({
        name: 'Custom alias',
        providerId,
        presetProviderId,
        defaultChatEndpoint: 'openai-chat-completions',
        endpointConfigs: {
          'openai-chat-completions': { baseUrl: 'https://example.test/v1' },
        },
      });
      const modelId = 'mimo-v2-6-pro';
      await db.database.insert(userModelTable).values({
        id: createUniqueModelId(providerId, modelId),
        providerId,
        modelId,
        presetModelId,
        name: 'User alias',
        capabilities: [],
        supportsStreaming: true,
        orderKey: 'a0',
      });

      await expect(models.getByKey(providerId, modelId)).resolves.toMatchObject({
        modelId,
        apiModelId: modelId,
        name: 'User alias',
      });
    },
  );
});

describe('ModelService reordering (#1757)', () => {
  let sqlite: DatabaseSync;
  let db: ReturnType<typeof createTestDb>;
  let models: ModelService;

  beforeEach(async () => {
    installProviderRegistryTestSnapshot();
    sqlite = new DatabaseSync(':memory:');
    db = createTestDb(sqlite);
    await installTestHost({
      DbService: db.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    await providers.create({ name: 'OpenAI Copy', providerId: 'p1', presetProviderId: 'openai' });
    await providers.create({ name: 'Other Copy', providerId: 'p2', presetProviderId: 'openai' });
    models = new ModelService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
    installProviderRegistryTestSnapshot();
  });

  it('reorders within a provider, supports slash IDs and batch moves, and preserves order across reconcile refreshes', async () => {
    await models.createDtos([
      { modelId: 'gpt-4o', name: 'GPT-4o', providerId: 'p1' },
      { modelId: 'org/model-b', name: 'Org Model B', providerId: 'p1' },
      { modelId: 'gpt-4.1', name: 'GPT-4.1', providerId: 'p1' },
      { modelId: 'gpt-4o', name: 'Other GPT-4o', providerId: 'p2' },
    ]);

    const idA = createUniqueModelId('p1', 'gpt-4o');
    const idSlash = createUniqueModelId('p1', 'org/model-b');
    const idC = createUniqueModelId('p1', 'gpt-4.1');
    const idOther = createUniqueModelId('p2', 'gpt-4o');

    // Single move with slash-containing uniqueModelId.
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      await models.reorder(idSlash, { position: 'first' });
      expect(changed.mock.calls).toEqual([[['/models', `/models/${idSlash}`]]]);
    } finally {
      unsubscribe();
    }
    const afterFirstMove = await models.list({ providerId: 'p1' });
    expect(afterFirstMove.map((item) => item.id)).toEqual([idSlash, idA, idC]);

    // Batch move: [idSlash, idA, idC] -> [idC, idA, idSlash]
    await models.reorderBatch([
      { id: idC, anchor: { position: 'first' } },
      { id: idSlash, anchor: { after: idA } },
    ]);
    const reordered = await models.list({ providerId: 'p1' });
    expect(reordered.map((item) => item.id)).toEqual([idC, idA, idSlash]);

    // Simulate model-list refresh (#1757): remove idA, keep idC & idSlash, add a new model.
    // Reconcile must retain [idC, idSlash] order and append the newly discovered model.
    await models.reconcileProviderModels('p1', {
      toAdd: [{ modelId: 'o3-mini', name: 'o3-mini', providerId: 'p1' }],
      toRemove: [idA],
    });
    const refreshed = await models.list({ providerId: 'p1' });
    expect(refreshed.map((item) => item.id)).toEqual([
      idC,
      idSlash,
      createUniqueModelId('p1', 'o3-mini'),
    ]);

    // Reject cross-provider anchor and Cherry Cloud ids.
    await expect(models.reorder(idC, { after: idOther })).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    await expect(
      models.reorder(createUniqueModelId(CLOUD_PROVIDER_ID, 'gpt-4o'), { position: 'first' }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_OPERATION });
  });
});

describe('ModelService limit provenance', () => {
  let sqlite: DatabaseSync;
  let db: ReturnType<typeof createTestDb>;
  let models: ModelService;

  beforeEach(async () => {
    installProviderRegistryTestSnapshot();
    providerRegistryService.installRemoteSnapshot(
      providerRegistryService.parseRemoteSnapshot({
        models: {
          version: 'test',
          models: [
            {
              id: 'catalog-capped',
              name: 'Catalog Capped',
              contextWindow: 1_000_000,
              maxOutputTokens: 524_288,
            },
          ],
        },
        providerModels: {
          version: 'test',
          overrides: [
            {
              providerId: 'openrouter',
              modelId: 'catalog-capped',
              apiModelId: 'vendor/catalog-capped',
              endpointTypes: ['openai-chat-completions'],
            },
          ],
        },
      }),
    );
    sqlite = new DatabaseSync(':memory:');
    db = createTestDb(sqlite);
    await installTestHost({
      DbService: db.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    await providers.create({
      name: 'OpenRouter',
      providerId: 'openrouter',
      presetProviderId: 'openrouter',
    });
    await db.database.insert(userProviderTable).values({
      providerId: CLOUD_PROVIDER_ID,
      presetProviderId: CLOUD_PROVIDER_ID,
      name: 'Cherry Cloud',
      isEnabled: true,
      orderKey: 'a9',
    });
    models = new ModelService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
    installProviderRegistryTestSnapshot();
  });

  it('distinguishes catalog-inherited, user-configured, unknown, and cloud limits', async () => {
    await models.createFromRegistry({
      providerId: 'openrouter',
      modelId: 'vendor/catalog-capped',
    });
    const catalogId = createUniqueModelId('openrouter', 'vendor/catalog-capped');

    await expect(models.getResolvedById(catalogId)).resolves.toMatchObject({
      model: { contextWindow: 1_000_000, maxOutputTokens: 524_288 },
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'catalog' },
    });

    await models.update('openrouter', 'vendor/catalog-capped', { maxOutputTokens: 200_000 });
    await expect(models.getResolvedById(catalogId)).resolves.toMatchObject({
      model: { contextWindow: 1_000_000, maxOutputTokens: 200_000 },
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'configured' },
    });

    await models.update('openrouter', 'vendor/catalog-capped', { maxOutputTokens: null });
    await expect(models.getResolvedById(catalogId)).resolves.toMatchObject({
      model: { contextWindow: 1_000_000, maxOutputTokens: 524_288 },
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'catalog' },
    });

    await models.createDtos([
      {
        providerId: 'openrouter',
        modelId: 'custom-unbounded',
        name: 'Custom Unbounded',
      },
    ]);
    const customUnbounded = await models.getResolvedById(
      createUniqueModelId('openrouter', 'custom-unbounded'),
    );
    expect(customUnbounded).not.toBeNull();
    expect(customUnbounded!.model.contextWindow).toBeUndefined();
    expect(customUnbounded!.model.maxOutputTokens).toBeUndefined();
    expect(customUnbounded!.limitSources).toEqual({
      contextWindow: 'unknown',
      maxOutputTokens: 'unknown',
    });

    await db.database.insert(userModelTable).values([
      {
        id: createUniqueModelId(CLOUD_PROVIDER_ID, 'cloud-known'),
        providerId: CLOUD_PROVIDER_ID,
        modelId: 'cloud-known',
        name: 'Cloud Known',
        contextWindow: 200_000,
        maxOutputTokens: 64_000,
        capabilities: [],
        supportsStreaming: true,
        orderKey: 'a0',
      },
      {
        id: createUniqueModelId(CLOUD_PROVIDER_ID, 'cloud-unknown'),
        providerId: CLOUD_PROVIDER_ID,
        modelId: 'cloud-unknown',
        name: 'Cloud Unknown',
        contextWindow: null,
        maxOutputTokens: null,
        capabilities: [],
        supportsStreaming: true,
        orderKey: 'a1',
      },
    ]);

    await expect(
      models.getResolvedById(createUniqueModelId(CLOUD_PROVIDER_ID, 'cloud-known')),
    ).resolves.toMatchObject({
      model: { contextWindow: 200_000, maxOutputTokens: 64_000 },
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'catalog' },
    });
    const cloudUnknown = await models.getResolvedById(
      createUniqueModelId(CLOUD_PROVIDER_ID, 'cloud-unknown'),
    );
    expect(cloudUnknown).not.toBeNull();
    expect(cloudUnknown!.model.contextWindow).toBeUndefined();
    expect(cloudUnknown!.model.maxOutputTokens).toBeUndefined();
    expect(cloudUnknown!.limitSources).toEqual({
      contextWindow: 'unknown',
      maxOutputTokens: 'unknown',
    });
  });

  test('publishes /models and /agents changes when a model is renamed or deleted', async () => {
    await models.createDtos([
      {
        providerId: 'openrouter',
        modelId: 'custom-model',
        name: 'Old Name',
      },
    ]);

    const published: (readonly string[])[] = [];
    const unsubscribe = subscribeDataApiChanges((paths) => {
      published.push(paths);
    });
    try {
      await models.update('openrouter', 'custom-model', { maxOutputTokens: 4096 });
      expect(published).toEqual([['/models', '/models/openrouter::custom-model']]);

      published.length = 0;
      await models.update('openrouter', 'custom-model', { name: 'New Name' });
      expect(published).toEqual([['/models', '/models/openrouter::custom-model', '/agents']]);

      published.length = 0;
      const [agent] = await db.database
        .insert(agentTable)
        .values({
          name: 'Linked',
          model: createUniqueModelId('openrouter', 'custom-model'),
          orderKey: 'a0',
        })
        .returning({ id: agentTable.id });
      await models.deleteByKey('openrouter', 'custom-model');
      expect(published).toEqual([
        ['/models', '/models/openrouter::custom-model', '/agents', `/agents/${agent.id}`],
      ]);
      published.length = 0;
      await expect(models.deleteByKey('openrouter', 'custom-model')).rejects.toThrow();
      expect(published).toEqual([]);
    } finally {
      unsubscribe();
    }
  });
});
