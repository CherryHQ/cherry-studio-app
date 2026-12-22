import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import type { DbService } from '@/backend/data/db/DbService';
import { agentSessionTable, agentTable, userProviderTable } from '@/backend/data/db/schemas';
import { userModelTable, type UserModelRow } from '@/backend/data/db/schemas/userModel';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { ENDPOINT_TYPE, MODEL_CAPABILITY, REASONING_EFFORT } from '@/shared/data/types/model';

import type { PreferenceService } from '../../PreferenceService';
import { ModelService } from '../ModelService';
import { providerRegistryService } from '../ProviderRegistryService';
import { insertManyWithOrderKey } from '../utils/orderKey';
import { createTestDb } from './_testDb';

jest.mock('../utils/orderKey', () => ({
  applyScopedMoves: jest.fn(),
  insertManyWithOrderKey: jest.fn(async (_tx, _table, values) =>
    values.map((value: Record<string, unknown>, index: number) => ({
      ...value,
      orderKey: `a${index}`,
    })),
  ),
  insertWithOrderKey: jest.fn(),
}));

afterEach(uninstallTestHost);

beforeEach(installProviderRegistryTestSnapshot);

describe('ModelService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('prevents deleting the configured session naming model', async () => {
    const writes = jest.fn();
    const service = await createService(
      { withWriteTx: writes } as unknown as DbService,
      {
        get: jest.fn(async (key: string) =>
          key === 'agent.session_naming.model_id' ? 'openai::naming' : null,
        ),
      } as unknown as PreferenceService,
    );

    await expect(service.deleteByKey('openai', 'naming')).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });
    await expect(
      service.bulkDelete([{ providerId: 'openai', modelId: 'naming' }]),
    ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    expect(writes).not.toHaveBeenCalled();
  });

  test('rejects model writes before download instead of committing rows and then failing to read them', async () => {
    const writes = jest.fn();
    const service = await createService({ withWriteTx: writes } as unknown as DbService);
    providerRegistryService.clearRemoteSnapshot();
    const input = { providerId: 'custom', modelId: 'mine' };
    await expect(service.create(input)).rejects.toThrow('not been downloaded');
    await expect(service.batchCreate([input])).rejects.toThrow('not been downloaded');
    await expect(service.update('custom', 'mine', { name: 'Edited' })).rejects.toThrow(
      'not been downloaded',
    );
    await expect(service.bulkUpdate([{ ...input, patch: { name: 'Edited' } }])).rejects.toThrow(
      'not been downloaded',
    );
    expect(writes).not.toHaveBeenCalled();
  });

  test.each([null, 'relay'])(
    'resolves saved image metadata and persists opt-out across catalog changes (preset %s)',
    async (presetModelId) => {
      const { database, dbService, sqlite } = createTestDb(new DatabaseSync(':memory:'));
      try {
        const service = await createService(dbService);
        const providerId = 'openai';
        const modelId = 'relay';
        const id = 'openai::relay';
        const install = (vision: boolean) => {
          const version = vision ? '2' : '1';
          providerRegistryService.installRemoteSnapshot(
            providerRegistryService.parseRemoteSnapshot({
              models: {
                version,
                models: [
                  {
                    id: modelId,
                    name: 'Relay',
                    capabilities: vision
                      ? ['function-call', 'image-recognition']
                      : ['function-call'],
                    inputModalities: vision ? ['text', 'image'] : ['text'],
                  },
                ],
              },
              providerModels: { version, overrides: [] },
            }),
          );
        };
        install(false);
        await database
          .insert(userProviderTable)
          .values({ providerId, name: 'OpenAI', orderKey: 'a0' });
        await database.insert(userModelTable).values({
          id,
          modelId,
          providerId,
          presetModelId,
          name: 'Relay',
          supportsStreaming: true,
          orderKey: 'a0',
          capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
          capabilitiesExplicit: true,
          inputModalities: ['text', 'image'],
          inputModalitiesExplicit: true,
        });

        const enabled = {
          capabilities: ['function-call', 'image-recognition'],
          inputModalities: ['text', 'image'],
        };
        await expect(service.getById(id)).resolves.toMatchObject(enabled);
        await expect(service.list({ id })).resolves.toMatchObject([enabled]);

        const disabled = {
          capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
          inputModalities: ['text' as const],
        };
        await expect(service.update(providerId, modelId, disabled)).resolves.toMatchObject(
          disabled,
        );
        expect(await database.select().from(userModelTable)).toMatchObject([
          {
            ...disabled,
            capabilitiesExplicit: true,
            inputModalitiesExplicit: true,
          },
        ]);
        install(true);
        const restarted = new ModelService();
        await expect(restarted.getById(id)).resolves.toMatchObject(disabled);
        await expect(restarted.list({ id })).resolves.toMatchObject([disabled]);

        // Explicit text input wins even if a stale recognition flag survives in storage.
        await database.update(userModelTable).set({
          capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.IMAGE_RECOGNITION],
        });
        await expect(restarted.getById(id)).resolves.toMatchObject(disabled);

        // Earlier versions could collapse the text-only delta but retain both explicit flags.
        await database
          .update(userModelTable)
          .set({ capabilities: disabled.capabilities, inputModalities: null });
        await expect(restarted.getById(id)).resolves.toMatchObject(disabled);
        await restarted.update(providerId, modelId, {
          capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.IMAGE_RECOGNITION],
          inputModalities: ['text', 'image'],
        });
        await expect(restarted.getById(id)).resolves.toMatchObject(enabled);
      } finally {
        sqlite.close();
      }
    },
  );

  test('keeps user overrides and custom models while inherited fields follow catalog updates', async () => {
    const row: UserModelRow = {
      createdAt: 0,
      updatedAt: 0,
      orderKey: 'a0',
      inputModalitiesExplicit: false,
      id: 'openai::test-model',
      providerId: 'openai',
      modelId: 'test-model',
      presetModelId: 'test-model',
      name: 'My name',
      maxOutputTokens: 8192,
      contextWindow: null,
      maxInputTokens: null,
      capabilities: null,
      capabilitiesExplicit: false,
      description: null,
      endpointTypes: null,
      group: null,
      inputModalities: null,
      outputModalities: null,
      parameters: null,
      pricing: null,
      reasoning: null,
      supportsStreaming: null,
      notes: null,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
    };
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) }),
    };
    const writes = jest.fn();
    const service = await createService({
      withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
      withWriteTx: writes,
    } as unknown as DbService);
    const install = (contextWindow: number, maxOutputTokens: number) => {
      providerRegistryService.installRemoteSnapshot(
        providerRegistryService.parseRemoteSnapshot({
          models: {
            version: String(contextWindow),
            models: [{ id: 'test-model', name: 'Official', contextWindow, maxOutputTokens }],
          },
          providerModels: { version: String(contextWindow), overrides: [] },
        }),
      );
    };
    install(64000, 16384);
    await expect(service.getById(row.id)).resolves.toMatchObject({
      name: 'My name',
      maxOutputTokens: 8192,
      contextWindow: 64000,
    });
    install(128000, 32768);
    await expect(service.getById(row.id)).resolves.toMatchObject({
      name: 'My name',
      maxOutputTokens: 8192,
      contextWindow: 128000,
    });
    expect(writes).not.toHaveBeenCalled();

    // Clearing the stored override restores the current remote default.
    row.maxOutputTokens = null;
    await expect(service.getById(row.id)).resolves.toMatchObject({ maxOutputTokens: 32768 });

    row.presetModelId = null;
    row.capabilities = [];
    row.supportsStreaming = true;
    row.maxOutputTokens = 4096;
    install(256000, 65536);
    await expect(service.getById(row.id)).resolves.toMatchObject({
      name: 'My name',
      maxOutputTokens: 4096,
      presetModelId: null,
    });
  });

  describe.each(['gpt-6.2-astra', 'gpt-6.2-sol'])('custom %s rows', (modelId) => {
    const registryCapabilities = expect.arrayContaining([
      MODEL_CAPABILITY.FUNCTION_CALL,
      MODEL_CAPABILITY.IMAGE_RECOGNITION,
    ]);
    test.each([
      {
        behavior: 'backfills historical empty capabilities without adding an endpoint',
        stored: {},
        capabilities: registryCapabilities,
        endpointTypes: undefined,
      },
      {
        behavior: 'preserves explicitly cleared capabilities',
        stored: { capabilitiesExplicit: true },
        capabilities: [],
        endpointTypes: undefined,
      },
      {
        behavior: 'preserves stored non-empty capabilities without a provenance flag',
        stored: { capabilities: [MODEL_CAPABILITY.REASONING] },
        capabilities: [MODEL_CAPABILITY.REASONING],
        endpointTypes: undefined,
      },
      {
        behavior: 'preserves an empty endpoint list to use the provider default',
        stored: { endpointTypes: [] },
        capabilities: registryCapabilities,
        endpointTypes: [],
      },
      {
        behavior: 'preserves an explicitly selected endpoint',
        stored: { endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS] },
        capabilities: registryCapabilities,
        endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      },
    ])(
      '$behavior when the installed catalog matches',
      async ({ stored, capabilities, endpointTypes }) => {
        const row: UserModelRow = {
          createdAt: 0,
          updatedAt: 0,
          orderKey: 'a0',
          inputModalitiesExplicit: false,
          id: `openai-codex::${modelId}`,
          providerId: 'openai-codex',
          modelId,
          presetModelId: null,
          name: modelId,
          maxOutputTokens: null,
          contextWindow: null,
          maxInputTokens: null,
          capabilities: [],
          capabilitiesExplicit: false,
          description: null,
          endpointTypes: null,
          group: null,
          inputModalities: null,
          outputModalities: null,
          parameters: null,
          pricing: null,
          reasoning: null,
          supportsStreaming: true,
          notes: null,
          isDeprecated: false,
          isEnabled: true,
          isHidden: false,
          ...stored,
        };
        const db = {
          select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) }),
        };
        const service = await createService({
          withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
        } as unknown as DbService);

        const model = await service.getById(row.id);
        expect(model).toMatchObject({ presetModelId: null, capabilities });
        expect(model?.endpointTypes).toEqual(endpointTypes);
      },
    );
  });

  test('preserves persisted reasoning when enriching a model from the registry', async () => {
    const row = {
      capabilities: [],
      contextWindow: null,
      customEndpointUrl: null,
      description: null,
      endpointTypes: null,
      group: null,
      id: 'openai::gpt-5',
      inputModalities: null,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
      maxInputTokens: null,
      maxOutputTokens: null,
      modelId: 'gpt-5',
      name: 'GPT-5',
      outputModalities: null,
      ownedBy: null,
      parameters: null,
      presetModelId: 'gpt-5',
      pricing: null,
      providerId: 'openai',
      reasoning: {
        supportedEfforts: [REASONING_EFFORT.LOW],
      },
      supportsStreaming: true,
      userOverrides: null,
    };
    const db = {
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(() => ({
            limit: jest.fn(async () => [row]),
          })),
        })),
      })),
    };
    const dbService = {
      withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
    } as unknown as DbService;
    const service = await createService(dbService);

    await expect(service.getById('openai::gpt-5')).resolves.toMatchObject({
      reasoning: {
        supportedEfforts: [REASONING_EFFORT.LOW],
      },
    });
  });

  test('reconciles provider models in one write transaction', async () => {
    const deletedWhereClauses: unknown[] = [];
    const tx = {
      delete: jest.fn(() => ({
        where: jest.fn((whereClause) => {
          deletedWhereClauses.push(whereClause);
          return {
            returning: jest.fn(async () => [
              { id: 'openai::old-model', presetModelId: 'old-model' },
            ]),
          };
        }),
      })),
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(async () => [{ id: 'openai::old-model', presetModelId: 'old-model' }]),
        })),
      })),
      update: createUpdateMock(),
    };
    const dbService = {
      withWriteTx: jest.fn(async (callback) => callback(tx)),
    } as unknown as DbService;
    const service = await createService(dbService);

    const result = await service.reconcileProviderModels('openai', {
      toAdd: [{ modelId: 'gpt-4o', name: 'GPT-4o', providerId: 'ignored-provider' }],
      toRemove: ['openai::old-model', 'openai::old-model'],
    });

    expect(dbService.withWriteTx).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls).toEqual([[agentSessionTable], [agentTable]]);
    expect(tx.delete).toHaveBeenCalledWith(userModelTable);
    expect(tx.update.mock.invocationCallOrder[1]).toBeLessThan(
      tx.delete.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(deletedWhereClauses).toHaveLength(1);
    expect(result.added).toEqual([
      expect.objectContaining({
        id: 'openai::gpt-4o',
        modelId: 'gpt-4o',
        name: 'GPT-4o',
        providerId: 'openai',
      }),
    ]);
    expect(result.removedIds).toEqual(['openai::old-model']);
  });

  test('protects custom and default models while replacing eligible models atomically', async () => {
    const removedRows = [
      { id: 'openai::replace', presetModelId: 'replace' },
      { id: 'openai::stale', presetModelId: 'stale' },
    ];
    const tx = {
      delete: jest.fn(() => ({
        where: jest.fn(() => ({ returning: jest.fn(async () => removedRows) })),
      })),
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(async () => [
            { id: 'openai::custom', presetModelId: null },
            { id: 'openai::custom-empty', presetModelId: '' },
            { id: 'openai::default', presetModelId: 'default' },
            { id: 'openai::painting', presetModelId: 'painting' },
            ...removedRows,
          ]),
        })),
      })),
      update: createUpdateMock(),
    };
    const dbService = {
      withWriteTx: jest.fn(async (callback) => callback(tx)),
    } as unknown as DbService;
    const preferenceService = {
      get: jest.fn(async (key: string) => {
        if (key === 'agent.default_model_id') {
          return 'openai::default';
        }
        if (key === 'feature.paintings.default_model_id') {
          return 'openai::painting';
        }
        return null;
      }),
    } as unknown as PreferenceService;
    const service = await createService(dbService, preferenceService);

    const result = await service.reconcileProviderModels('openai', {
      toAdd: [{ modelId: 'replace', providerId: 'openai' }],
      toRemove: [
        'openai::custom',
        'openai::custom-empty',
        'openai::default',
        'openai::painting',
        'openai::replace',
        'openai::stale',
      ],
    });

    expect(result.removedIds).toEqual(['openai::replace', 'openai::stale']);
    expect(tx.update.mock.calls).toEqual([[agentSessionTable], [agentTable]]);
    expect(tx.delete.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(insertManyWithOrderKey).mock.invocationCallOrder.at(-1) ??
        Number.POSITIVE_INFINITY,
    );
  });

  test('chunks large reconcile reads, deletes, and inserts for SQLite limits', async () => {
    const removalRows = Array.from({ length: 1001 }, (_, index) => ({
      id: `openai::old-${index}`,
      presetModelId: `old-${index}`,
    }));
    const readChunks = [
      removalRows.slice(0, 500),
      removalRows.slice(500, 1000),
      removalRows.slice(1000),
    ];
    const deleteChunks = [...readChunks];
    const selectWhere = jest.fn(async () => readChunks.shift() ?? []);
    const returning = jest.fn(async () => deleteChunks.shift() ?? []);
    const tx = {
      delete: jest.fn(() => ({
        where: jest.fn(() => ({ returning })),
      })),
      select: jest.fn(() => ({
        from: jest.fn(() => ({ where: selectWhere })),
      })),
      update: createUpdateMock(),
    };
    const service = await createService({
      withWriteTx: jest.fn(async (callback) => callback(tx)),
    } as unknown as DbService);

    const result = await service.reconcileProviderModels('openai', {
      toAdd: Array.from({ length: 1001 }, (_, index) => ({
        modelId: `new-${index}`,
        providerId: 'openai',
      })),
      toRemove: removalRows.map((row) => row.id),
    });

    expect(selectWhere).toHaveBeenCalledTimes(3);
    expect(tx.update.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [[agentSessionTable], [agentTable]]).flat(),
    );
    for (const [index, deleteOrder] of tx.delete.mock.invocationCallOrder.entries()) {
      expect(tx.update.mock.invocationCallOrder[index * 2 + 1]).toBeLessThan(deleteOrder);
    }
    expect(returning).toHaveBeenCalledTimes(3);
    const insertCalls = jest.mocked(insertManyWithOrderKey).mock.calls;
    expect(insertCalls.length).toBeGreaterThan(3);
    for (const [, , insertedValues] of insertCalls) {
      const variablesPerRow = Object.keys(insertedValues[0] ?? {}).length + 3;
      expect(insertedValues.length * variablesPerRow).toBeLessThanOrEqual(999);
    }
    expect(result.added).toHaveLength(1001);
    expect(result.removedIds).toHaveLength(1001);
  });

  test('derives remote ownedBy without persisting it during reconcile', async () => {
    const dbService = {
      withWriteTx: jest.fn(async (callback) => callback({})),
    } as unknown as DbService;
    const service = await createService(dbService);

    const result = await service.reconcileProviderModels('cherryin', {
      toAdd: [
        {
          modelId: 'anthropic/claude-sonnet-4-5',
          name: 'Claude Sonnet 4.5',
          ownedBy: 'custom',
          providerId: 'ignored-provider',
        },
      ],
    });

    expect(result.added[0]).toMatchObject({
      apiModelId: 'anthropic/claude-sonnet-4-5',
      id: 'cherryin::anthropic/claude-sonnet-4-5',
      modelId: 'anthropic/claude-sonnet-4-5',
      providerId: 'cherryin',
    });
    expect(result.added[0]).toHaveProperty('ownedBy', 'anthropic');
    const insertedValues = jest.mocked(insertManyWithOrderKey).mock.calls.at(-1)?.[2];
    expect(insertedValues?.[0]).not.toHaveProperty('ownedBy');
  });

  test('creates standalone registry override models through synthesized presets', async () => {
    providerRegistryService.installRemoteSnapshot(
      providerRegistryService.parseRemoteSnapshot({
        models: { version: 'standalone', models: [] },
        providerModels: {
          version: 'standalone',
          overrides: [
            {
              providerId: '302ai',
              modelId: 'chatgpt-4o-latest',
              apiModelId: 'chatgpt-4o-latest',
              name: 'chatgpt-4o-latest',
            },
          ],
        },
      }),
    );
    const dbService = {
      withWriteTx: jest.fn(async (callback) => callback({})),
    } as unknown as DbService;
    const service = await createService(dbService);
    const registryData = providerRegistryService.lookupModel('302ai', 'chatgpt-4o-latest');

    const result = await service.reconcileProviderModels('302ai', {
      toAdd: [
        {
          modelId: 'chatgpt-4o-latest',
          providerId: 'ignored-provider',
          registryData,
        },
      ],
    });

    expect(result.added).toEqual([
      expect.objectContaining({
        id: '302ai::chatgpt-4o-latest',
        modelId: 'chatgpt-4o-latest',
        name: 'chatgpt-4o-latest',
        presetModelId: 'chatgpt-4o-latest',
        providerId: '302ai',
      }),
    ]);
  });

  test('skips transaction for empty reconcile input', async () => {
    const dbService = {
      withWriteTx: jest.fn(),
    } as unknown as DbService;
    const service = await createService(dbService);

    await expect(service.reconcileProviderModels('openai', {})).resolves.toEqual({
      added: [],
      removedIds: [],
    });
    expect(dbService.withWriteTx).not.toHaveBeenCalled();
  });

  // Unlike reconcile, an explicit delete reaches a hand-added model: the user is
  // pointing at the row rather than the remote list failing to mention it.
  test('deletes a model without a preset', async () => {
    const tx = {
      delete: jest.fn(() => ({
        where: jest.fn(() => ({ returning: jest.fn(async () => [{ id: 'openai::custom' }]) })),
      })),
      update: createUpdateMock(),
    };
    const service = await createService({
      withWriteTx: jest.fn(async (callback) => callback(tx)),
    } as unknown as DbService);

    await expect(service.delete('openai::custom')).resolves.toBe(true);
    expect(tx.update.mock.calls).toEqual([[agentSessionTable], [agentTable]]);
    expect(tx.update.mock.invocationCallOrder[1]).toBeLessThan(
      tx.delete.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  test('refuses to delete the chat default and never opens a transaction for it', async () => {
    const dbService = { withWriteTx: jest.fn() } as unknown as DbService;
    const service = await createService(dbService, {
      get: jest.fn(async () => 'openai::default'),
    } as unknown as PreferenceService);

    await expect(service.delete('openai::default')).resolves.toBe(false);
    expect(dbService.withWriteTx).not.toHaveBeenCalled();
  });

  test('reports no deletion when the model was already gone', async () => {
    const tx = {
      delete: jest.fn(() => ({
        where: jest.fn(() => ({ returning: jest.fn(async () => []) })),
      })),
      update: createUpdateMock(),
    };
    const service = await createService({
      withWriteTx: jest.fn(async (callback) => callback(tx)),
    } as unknown as DbService);

    await expect(service.delete('openai::missing')).resolves.toBe(false);
  });

  test('materializes stored model rows on read before the remote registry installs and supports id filtering', async () => {
    const row: UserModelRow = {
      createdAt: 0,
      updatedAt: 0,
      orderKey: 'a0',
      inputModalitiesExplicit: true,
      id: 'openai::gpt-4o',
      providerId: 'openai',
      modelId: 'gpt-4o',
      presetModelId: 'gpt-4o',
      name: 'GPT-4o',
      maxOutputTokens: 16384,
      contextWindow: 128000,
      maxInputTokens: null,
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      capabilitiesExplicit: true,
      description: null,
      endpointTypes: null,
      group: null,
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      parameters: null,
      pricing: null,
      reasoning: null,
      supportsStreaming: true,
      notes: null,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
    };
    const whereCalls: unknown[] = [];
    const db = {
      select: () => ({
        from: () => ({
          where: (condition: unknown) => {
            whereCalls.push(condition);
            return {
              limit: async () => [row],
            };
          },
        }),
      }),
    };
    const getAllAsync = jest.fn(async () => [
      {
        ...row,
        capabilities: JSON.stringify(row.capabilities),
        capabilitiesExplicit: 1,
        inputModalities: JSON.stringify(row.inputModalities),
        outputModalities: JSON.stringify(row.outputModalities),
        inputModalitiesExplicit: 1,
        supportsStreaming: 1,
        isDeprecated: 0,
        isEnabled: 1,
        isHidden: 0,
      },
    ]);
    const sqliteReader = { getAllAsync };
    const service = await createService({
      getSqlite: () => sqliteReader,
      withRead: async <T>(callback: (reader: typeof sqliteReader) => Promise<T>) =>
        callback(sqliteReader),
      withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
      withWriteTx: jest.fn(),
    } as unknown as DbService);
    providerRegistryService.clearRemoteSnapshot();

    await expect(service.list({ id: 'openai::gpt-4o', enabled: true })).resolves.toEqual([
      expect.objectContaining({
        id: 'openai::gpt-4o',
        modelId: 'gpt-4o',
        name: 'GPT-4o',
        providerId: 'openai',
        capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.IMAGE_RECOGNITION],
        contextWindow: 128000,
        maxOutputTokens: 16384,
        supportsStreaming: true,
      }),
    ]);
    await expect(service.getById('openai::gpt-4o')).rejects.toThrow(
      'Model registry has not been downloaded yet',
    );
    await expect(service.getByKey('openai', 'gpt-4o')).rejects.toThrow(
      'Model registry has not been downloaded yet',
    );
    expect(whereCalls).toHaveLength(2);
    expect(getAllAsync).toHaveBeenCalledWith(expect.stringContaining('FROM "user_model"'), [
      'openai::gpt-4o',
      1,
    ]);
  });

  test('waits for registry preparation on getById so execution reads receive preset capabilities', async () => {
    const row: UserModelRow = {
      createdAt: 0,
      updatedAt: 0,
      orderKey: 'a0',
      inputModalitiesExplicit: false,
      id: 'openai::gpt-4o',
      providerId: 'openai',
      modelId: 'gpt-4o',
      presetModelId: 'gpt-4o',
      name: null,
      maxOutputTokens: null,
      contextWindow: null,
      maxInputTokens: null,
      capabilities: null,
      capabilitiesExplicit: false,
      description: null,
      endpointTypes: null,
      group: null,
      inputModalities: null,
      outputModalities: null,
      parameters: null,
      pricing: null,
      reasoning: null,
      supportsStreaming: null,
      notes: null,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
    };
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [row],
            orderBy: async () => [row],
          }),
        }),
      }),
    };
    const ensureReady = jest.fn(async () => {
      installProviderRegistryTestSnapshot();
    });
    await installTestHost({
      DbService: {
        withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
        withWriteTx: jest.fn(),
      } as unknown as DbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    const service = new ModelService(ensureReady);
    providerRegistryService.clearRemoteSnapshot();

    const model = await service.getById('openai::gpt-4o');
    expect(ensureReady).toHaveBeenCalledTimes(1);
    expect(model?.capabilities).toContain(MODEL_CAPABILITY.FUNCTION_CALL);
  });

  test('heals stale 0.10.2 none reasoning on unlinked gpt-6.3-astra rows without disturbing explicit rows', async () => {
    const staleReasoning: NonNullable<UserModelRow['reasoning']> = {
      controls: [
        {
          default: REASONING_EFFORT.NONE,
          kind: 'effort',
          values: [
            REASONING_EFFORT.NONE,
            REASONING_EFFORT.LOW,
            REASONING_EFFORT.MEDIUM,
            REASONING_EFFORT.HIGH,
            REASONING_EFFORT.XHIGH,
            REASONING_EFFORT.MAX,
          ],
        },
      ],
      defaultEffort: REASONING_EFFORT.NONE,
      selectableEfforts: [
        REASONING_EFFORT.NONE,
        REASONING_EFFORT.LOW,
        REASONING_EFFORT.MEDIUM,
        REASONING_EFFORT.HIGH,
        REASONING_EFFORT.XHIGH,
        REASONING_EFFORT.MAX,
      ],
      supportedEfforts: [
        REASONING_EFFORT.NONE,
        REASONING_EFFORT.LOW,
        REASONING_EFFORT.MEDIUM,
        REASONING_EFFORT.HIGH,
        REASONING_EFFORT.XHIGH,
        REASONING_EFFORT.MAX,
      ],
    };
    const baseRow: UserModelRow = {
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.REASONING],
      capabilitiesExplicit: true,
      contextWindow: null,
      createdAt: 0,
      description: null,
      endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES],
      group: null,
      id: 'cherryin::openai/gpt-6.3-astra',
      inputModalities: null,
      inputModalitiesExplicit: false,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
      maxInputTokens: null,
      maxOutputTokens: null,
      modelId: 'openai/gpt-6.3-astra',
      name: 'openai/gpt-6.3-astra',
      notes: null,
      orderKey: 'a0',
      outputModalities: null,
      parameters: null,
      presetModelId: null,
      pricing: null,
      providerId: 'cherryin',
      reasoning: staleReasoning,
      supportsStreaming: true,
      updatedAt: 0,
    };
    let activeRow: UserModelRow = baseRow;
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [activeRow],
          }),
        }),
      }),
    };
    const service = await createService({
      withRead: async () => [],
      withReadDb: async <T>(fn: (database: typeof db) => Promise<T>) => fn(db),
      withWriteTx: jest.fn(),
    } as unknown as DbService);

    const healedCherryin = await service.getById('cherryin::openai/gpt-6.3-astra');
    expect(healedCherryin?.reasoning?.selectableEfforts).toEqual([
      REASONING_EFFORT.LOW,
      REASONING_EFFORT.MEDIUM,
      REASONING_EFFORT.HIGH,
      REASONING_EFFORT.XHIGH,
      REASONING_EFFORT.MAX,
    ]);

    // Explicitly configured defaultEffort supported by the catalog survives stale 'none' healing.
    activeRow = {
      ...baseRow,
      reasoning: {
        ...staleReasoning,
        defaultEffort: REASONING_EFFORT.HIGH,
      },
    };
    const healedWithExplicitDefault = await service.getById('cherryin::openai/gpt-6.3-astra');
    expect(healedWithExplicitDefault?.reasoning?.defaultEffort).toBe(REASONING_EFFORT.HIGH);
    expect(healedWithExplicitDefault?.reasoning?.selectableEfforts).not.toContain(
      REASONING_EFFORT.NONE,
    );

    activeRow = {
      ...baseRow,
      endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      id: 'custom::gpt-6.3-astra',
      modelId: 'gpt-6.3-astra',
      name: 'gpt-6.3-astra',
      providerId: 'custom',
    };
    const healedCustom = await service.getById('custom::gpt-6.3-astra');
    expect(healedCustom?.reasoning?.selectableEfforts).toEqual([
      REASONING_EFFORT.LOW,
      REASONING_EFFORT.MEDIUM,
      REASONING_EFFORT.HIGH,
      REASONING_EFFORT.XHIGH,
      REASONING_EFFORT.MAX,
    ]);

    // Explicitly narrowed or customized reasoning rows stay intact.
    activeRow = {
      ...baseRow,
      id: 'custom::gpt-6.3-astra-narrow',
      modelId: 'gpt-6.3-astra',
      providerId: 'custom',
      reasoning: {
        ...staleReasoning,
        selectableEfforts: [REASONING_EFFORT.NONE, REASONING_EFFORT.HIGH],
        supportedEfforts: [REASONING_EFFORT.NONE, REASONING_EFFORT.HIGH],
      },
    };
    const narrowedCustom = await service.getById('custom::gpt-6.3-astra-narrow');
    expect(narrowedCustom?.reasoning?.selectableEfforts).toEqual([
      REASONING_EFFORT.NONE,
      REASONING_EFFORT.HIGH,
    ]);

    // OpenRouter descending catalog efforts also heal stale 0.10.2 ascending rows.
    activeRow = {
      ...baseRow,
      endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES],
      id: 'openrouter::openai/gpt-6.3-astra',
      modelId: 'openai/gpt-6.3-astra',
      name: 'openai/gpt-6.3-astra',
      providerId: 'openrouter',
    };
    const healedOpenrouter = await service.getById('openrouter::openai/gpt-6.3-astra');
    expect(healedOpenrouter?.reasoning?.selectableEfforts).not.toContain(REASONING_EFFORT.NONE);
    expect(healedOpenrouter?.reasoning?.selectableEfforts).toEqual(
      expect.arrayContaining([
        REASONING_EFFORT.LOW,
        REASONING_EFFORT.MEDIUM,
        REASONING_EFFORT.HIGH,
        REASONING_EFFORT.XHIGH,
        REASONING_EFFORT.MAX,
      ]),
    );

    // Enterprise gateway suffixed IDs heal even when the catalog lacks a gpt-6-3-astra preset.
    providerRegistryService.installRemoteSnapshot(
      providerRegistryService.parseRemoteSnapshot({
        models: { version: 'empty-enterprise-astra', models: [] },
        providerModels: { version: 'empty-enterprise-astra', overrides: [] },
      }),
    );
    activeRow = {
      ...baseRow,
      endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      id: 'enterprise::gpt-6.3-astra@openai',
      modelId: 'gpt-6.3-astra@openai',
      name: 'gpt-6.3-astra@openai',
      providerId: 'enterprise',
    };
    const healedEnterprise = await service.getById('enterprise::gpt-6.3-astra@openai');
    expect(healedEnterprise?.reasoning?.selectableEfforts).toEqual([
      REASONING_EFFORT.LOW,
      REASONING_EFFORT.MEDIUM,
      REASONING_EFFORT.HIGH,
      REASONING_EFFORT.XHIGH,
      REASONING_EFFORT.MAX,
    ]);

    // Non-Astra models (e.g., grok-4.3 on older catalogs) must retain persisted reasoning intact.
    activeRow = {
      ...baseRow,
      endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      id: 'custom::grok-4.3',
      modelId: 'grok-4.3',
      name: 'grok-4.3',
      providerId: 'custom',
      reasoning: {
        controls: [
          {
            kind: 'effort',
            values: [
              REASONING_EFFORT.NONE,
              REASONING_EFFORT.LOW,
              REASONING_EFFORT.MEDIUM,
              REASONING_EFFORT.HIGH,
            ],
          },
        ],
        selectableEfforts: [
          REASONING_EFFORT.NONE,
          REASONING_EFFORT.LOW,
          REASONING_EFFORT.MEDIUM,
          REASONING_EFFORT.HIGH,
        ],
        supportedEfforts: [
          REASONING_EFFORT.NONE,
          REASONING_EFFORT.LOW,
          REASONING_EFFORT.MEDIUM,
          REASONING_EFFORT.HIGH,
        ],
      },
    };
    const preservedGrok = await service.getById('custom::grok-4.3');
    expect(preservedGrok?.reasoning?.selectableEfforts).toEqual([
      REASONING_EFFORT.NONE,
      REASONING_EFFORT.LOW,
      REASONING_EFFORT.MEDIUM,
      REASONING_EFFORT.HIGH,
    ]);
  });
});

// `ModelService` resolves `DbService` and `PreferenceService` per call, so the
// fakes are installed as host overrides instead of handed to a constructor.
async function createService(
  dbService: DbService,
  preferenceService = { get: jest.fn(async () => null) } as unknown as PreferenceService,
): Promise<ModelService> {
  await installTestHost({ DbService: dbService, PreferenceService: preferenceService });
  return new ModelService();
}

function createUpdateMock() {
  return jest.fn((_table: typeof agentSessionTable | typeof agentTable) => ({
    set: jest.fn(() => ({ where: jest.fn(async () => undefined) })),
  }));
}
