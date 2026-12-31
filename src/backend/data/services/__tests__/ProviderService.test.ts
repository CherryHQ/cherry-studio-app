import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/cache';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { agentSessionTable, agentTable } from '@/backend/data/db/schemas';
import type { UserProviderRow } from '@/backend/data/db/schemas/userProvider';
import { AccountError } from '@/shared/contracts/account';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import type { ApiKeyEntry, ProviderSettings } from '@/shared/data/types/provider';

import { configureEnterpriseSessionAdmission } from '../managedResources';
import { batchUpsertProviders, ProviderService } from '../provider';
import { providerRegistryService } from '../providerRegistry';
import { insertWithOrderKey } from '../utils/orderKey';

jest.mock('uuid', () => ({
  v4: jest.fn(() => '00000000-0000-4000-8000-000000000000'),
  v7: jest.fn(() => '00000000-0000-7000-8000-000000000000'),
}));
jest.mock('../utils/orderKey', () => ({
  applyScopedMoves: jest.fn(),
  insertManyWithOrderKey: jest.fn(),
  insertWithOrderKey: jest.fn(),
}));
jest.mock('../providerRegistry', () => ({
  providerRegistryService: {
    getProviderDisplayMetadata: jest.fn(() => ({})),
    getExcludedProviderIds: jest.fn(() => []),
    isProviderExcluded: jest.fn(() => false),
  },
}));

afterEach(uninstallTestHost);

describe('ProviderService', () => {
  test('refreshes presets inside the given transaction without an installed application host', async () => {
    const row = createProviderRow({}, { presetProviderId: 'openai', providerId: 'openai' });
    let written: Partial<UserProviderRow> | undefined;
    const tx = {
      select: () => ({ from: () => ({ where: async () => [row] }) }),
      update: () => ({
        set: (values: Partial<UserProviderRow>) => ({
          where: async () => {
            written = values;
          },
        }),
      }),
    } as unknown as Database;

    await batchUpsertProviders(tx, [
      { apiFeatures: { reportsActualCost: true }, name: 'OpenAI', providerId: 'openai' },
    ]);

    expect(written?.apiFeatures).toEqual({ reportsActualCost: true });
  });

  test('projects unsupported preset providers out while retaining custom providers', async () => {
    const rows = [
      createProviderRow(
        {},
        { name: 'OpenRouter', presetProviderId: 'openrouter', providerId: 'openrouter' },
      ),
      createProviderRow(
        {},
        { name: 'OpenAI Codex', presetProviderId: 'openai-codex', providerId: 'openai-codex' },
      ),
      createProviderRow(
        {},
        { name: 'Grok CLI', presetProviderId: 'grok-cli', providerId: 'grok-cli' },
      ),
      createProviderRow({}, { name: 'Gemini', presetProviderId: 'gemini', providerId: 'gemini' }),
      createProviderRow({}, { name: 'Custom provider', providerId: 'custom-provider' }),
    ];
    jest
      .mocked(providerRegistryService.isProviderExcluded)
      .mockImplementation((providerId) => ['grok-cli', 'openai-codex'].includes(providerId));
    const service = await createReadService(
      {},
      jest.fn(async () =>
        rows.map((row) => ({
          ...sqliteProviderRow(row),
          ...(row.presetProviderId &&
          providerRegistryService.isProviderExcluded(row.presetProviderId)
            ? { providerSettings: 'invalid JSON' }
            : {}),
        })),
      ),
    );

    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({ id: 'openrouter' }),
      expect.objectContaining({ id: 'gemini' }),
      expect.objectContaining({ id: 'custom-provider' }),
    ]);
    expect(rows.map((row) => row.providerId)).toEqual([
      'openrouter',
      'openai-codex',
      'grok-cli',
      'gemini',
      'custom-provider',
    ]);
  });

  test('does not decode the extra row used to determine whether there is another page', async () => {
    const service = await createReadService({}, async () => [
      sqliteProviderRow(createProviderRow({})),
      {
        ...sqliteProviderRow(createProviderRow({}, { providerId: 'next', orderKey: 'a1' })),
        providerSettings: 'invalid JSON',
      },
    ]);

    await expect(service.listPage({ limit: 1 })).resolves.toMatchObject({
      items: [{ id: 'custom-provider', isEnabled: true }],
      nextCursor: expect.any(String),
    });
  });

  test('blocks direct access to a retained unsupported preset provider row', async () => {
    const row = createProviderRow(
      {},
      { name: 'OpenAI Codex', presetProviderId: 'openai-codex', providerId: 'openai-codex' },
    );
    jest.mocked(providerRegistryService.isProviderExcluded).mockReturnValue(true);
    const service = await createReadService({
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [row] }) }),
      }),
    });

    await expect(service.getByProviderId(row.providerId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.getRowByProviderId(row.providerId)).resolves.toBe(row);
  });

  test('includes registry API feature baselines in runtime providers', async () => {
    jest.mocked(providerRegistryService.getProviderDisplayMetadata).mockReturnValueOnce({
      apiFeatures: {
        arrayContent: true,
        reportsActualCost: true,
        serviceTier: false,
        streamOptions: true,
        verbosity: false,
      },
    });
    const row = createProviderRow({});
    const service = await createReadService({
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [row] }) }),
      }),
    });

    await expect(service.getByProviderId(row.providerId)).resolves.toMatchObject({
      apiFeatures: { reportsActualCost: true },
    });
  });

  test.each([
    { required: false, catalogOptional: undefined, expected: true },
    { required: true, catalogOptional: true, expected: false },
    { required: undefined, catalogOptional: true, expected: true },
  ])('projects saved key requirements into authOptional: %j', async (testCase) => {
    jest.mocked(providerRegistryService.isProviderExcluded).mockReturnValue(false);
    jest.mocked(providerRegistryService.getProviderDisplayMetadata).mockReturnValueOnce({
      authOptional: testCase.catalogOptional,
    });
    const row = createProviderRow(
      {},
      {
        authConfig: { required: testCase.required, type: 'api-key' },
      },
    );
    const service = await createReadService({
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [row] }) }),
      }),
    });

    await expect(service.getByProviderId(row.providerId)).resolves.toMatchObject({
      apiKeys: [],
      authOptional: testCase.expected,
    });
  });

  test('drops removed API features from legacy provider rows', async () => {
    const row = createProviderRow(
      {},
      {
        apiFeatures: {
          developerRole: true,
          reportsActualCost: true,
        } as unknown as UserProviderRow['apiFeatures'],
      },
    );
    const service = await createReadService({
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [row] }) }),
      }),
    });

    const provider = await service.getByProviderId(row.providerId);

    expect(provider.apiFeatures.reportsActualCost).toBe(true);
    expect('developerRole' in provider.apiFeatures).toBe(false);
  });

  test('preserves unknown stored provider settings when applying a patch', async () => {
    const storedSettings = {
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
    } as unknown as ProviderSettings;
    const row = createProviderRow(storedSettings);
    let writtenSettings: UserProviderRow['providerSettings'] = null;

    const tx = {
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(() => ({
            limit: jest.fn(async () => [{ providerSettings: storedSettings }]),
          })),
        })),
      })),
      update: jest.fn(() => ({
        set: jest.fn((updates: Partial<UserProviderRow>) => {
          writtenSettings = updates.providerSettings ?? null;
          return {
            where: jest.fn(() => ({
              returning: jest.fn(async () => [{ ...row, ...updates }]),
            })),
          };
        }),
      })),
    };
    const service = await createService(tx);

    const provider = await service.update(row.providerId, {
      providerSettings: { serviceTier: null, timeout: 30_000, verbosity: null },
    });

    expect(writtenSettings).toEqual({
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
      serviceTier: null,
      timeout: 30_000,
      verbosity: null,
    });
    expect(provider.settings).toMatchObject({
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
      serviceTier: null,
      timeout: 30_000,
      verbosity: null,
    });
  });

  test('validates, normalizes, and cleans up extraHeaders on create', async () => {
    const mockInsertWithOrderKey = jest.mocked(insertWithOrderKey);
    mockInsertWithOrderKey.mockClear();
    mockInsertWithOrderKey.mockImplementation(async (_tx, _table, values) =>
      createProviderRow(
        (values as { providerSettings: ProviderSettings | null }).providerSettings ?? {},
        {
          providerId: (values as { providerId: string }).providerId,
          name: (values as { name: string }).name,
        },
      ),
    );
    const service = await createService({});

    await service.create({
      defaultChatEndpoint: 'openai-chat-completions',
      endpointConfigs: {
        'openai-chat-completions': { baseUrl: 'https://example.com/v1' },
      },
      name: 'Command Code',
      providerId: 'cmd-code-1',
      providerSettings: {
        extraHeaders: { ' CommandCode-Session-Id ': ' uuid-123 ' },
      },
    });
    expect(mockInsertWithOrderKey.mock.calls[0]?.[2]).toMatchObject({
      providerSettings: { extraHeaders: { 'CommandCode-Session-Id': 'uuid-123' } },
    });

    mockInsertWithOrderKey.mockClear();
    await service.create({
      defaultChatEndpoint: 'openai-chat-completions',
      endpointConfigs: {
        'openai-chat-completions': { baseUrl: 'https://example.com/v1' },
      },
      name: 'Empty Headers',
      providerId: 'cmd-code-2',
      providerSettings: { extraHeaders: {} },
    });
    expect(mockInsertWithOrderKey.mock.calls[0]?.[2]).toMatchObject({
      providerSettings: null,
    });

    await expect(
      service.create({
        defaultChatEndpoint: 'openai-chat-completions',
        endpointConfigs: {
          'openai-chat-completions': { baseUrl: 'https://example.com/v1' },
        },
        name: 'Bad Header Name',
        providerId: 'cmd-code-3',
        providerSettings: { extraHeaders: { 'Bad Name': 'value' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(
      service.create({
        defaultChatEndpoint: 'openai-chat-completions',
        endpointConfigs: {
          'openai-chat-completions': { baseUrl: 'https://example.com/v1' },
        },
        name: 'CRLF Header Value',
        providerId: 'cmd-code-4',
        providerSettings: { extraHeaders: { 'X-Test': 'line1\r\nline2' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  test('updates, removes, clears, and validates extraHeaders without losing other provider settings', async () => {
    const storedSettings = {
      extraHeaders: { 'CommandCode-Session-Id': 'uuid-1', 'X-Trace': 't1' },
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
    } as unknown as ProviderSettings;
    const row = createProviderRow(storedSettings);
    let writtenSettings: UserProviderRow['providerSettings'] | undefined;
    const tx = {
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(() => ({
            limit: jest.fn(async () => [
              {
                presetProviderId: 'openai',
                providerSettings: storedSettings,
              },
            ]),
          })),
        })),
      })),
      update: jest.fn(() => ({
        set: jest.fn((updates: Partial<UserProviderRow>) => {
          writtenSettings = updates.providerSettings;
          return {
            where: jest.fn(() => ({
              returning: jest.fn(async () => [{ ...row, ...updates }]),
            })),
          };
        }),
      })),
    };
    const service = await createService(tx);

    // Update / keep single header
    await service.update(row.providerId, {
      providerSettings: {
        extraHeaders: { ' CommandCode-Session-Id ': ' uuid-2 ' },
      },
    });
    expect(writtenSettings).toEqual({
      extraHeaders: { 'CommandCode-Session-Id': 'uuid-2' },
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
    });

    // Clear last header while preserving unrelated settings
    const cleared = await service.update(row.providerId, {
      providerSettings: { extraHeaders: {} },
    });
    expect(writtenSettings).toEqual({
      futureDesktopSetting: { enabled: true },
      notes: 'keep me',
    });
    expect('extraHeaders' in (writtenSettings as Record<string, unknown>)).toBe(false);
    expect(cleared.settings.extraHeaders).toBeUndefined();

    // Clearing last header when no other settings exist writes null
    const emptyRow = createProviderRow({ extraHeaders: { 'X-Only': '1' } });
    const emptyTx = {
      select: jest.fn(() => ({
        from: jest.fn(() => ({
          where: jest.fn(() => ({
            limit: jest.fn(async () => [
              { presetProviderId: 'openai', providerSettings: emptyRow.providerSettings },
            ]),
          })),
        })),
      })),
      update: jest.fn(() => ({
        set: jest.fn((updates: Partial<UserProviderRow>) => {
          writtenSettings = updates.providerSettings;
          return {
            where: jest.fn(() => ({
              returning: jest.fn(async () => [{ ...emptyRow, ...updates }]),
            })),
          };
        }),
      })),
    };
    const emptyService = await createService(emptyTx);
    await emptyService.update(emptyRow.providerId, {
      providerSettings: { extraHeaders: {} },
    });
    expect(writtenSettings).toBeNull();

    // Rejects invalid name, CRLF value, and case-insensitive duplicates
    await expect(
      service.update(row.providerId, {
        providerSettings: { extraHeaders: { 'Bad:Name': 'ok' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      service.update(row.providerId, {
        providerSettings: { extraHeaders: { 'X-Test': 'bad\nvalue' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      service.update(row.providerId, {
        providerSettings: { extraHeaders: { 'X-Dup': '1', 'x-dup': '2' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  test('deletes a custom provider', async () => {
    const tx = createDeleteTransaction({
      providerId: 'custom-provider',
    });
    const service = await createService(tx);

    await service.delete('custom-provider');

    expect(tx.update.mock.calls).toEqual([[agentSessionTable], [agentTable]]);
    expect(tx.delete).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.invocationCallOrder[1]).toBeLessThan(
      tx.delete.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  test('allows deleting a user clone of a registry provider', async () => {
    const tx = createDeleteTransaction({
      providerId: 'openai-clone',
    });
    const service = await createService(tx);

    await expect(service.delete('openai-clone')).resolves.toBeUndefined();
    expect(tx.delete).toHaveBeenCalledTimes(1);
  });

  test('session affinity survives other calls and reordering, but never uses a disabled key', async () => {
    const keys = [apiKey('a', 'key-a'), apiKey('b', 'key-b'), apiKey('c', 'key-c')];
    const service = await createRotationService(keys);
    const select = async () =>
      (await service.resolveApiKey('custom-provider', undefined, { affinityKey: 'session' })).value;
    const initial = await select();
    expect(await select()).toBe(initial);
    await expect(service.getRotatedApiKey('custom-provider')).resolves.toBe('key-a');
    keys.reverse();
    expect(await select()).toBe(initial);
    keys.find((key) => key.key === initial)!.isEnabled = false;
    const next = await select();
    expect(next).not.toBe(initial);
    expect(await select()).toBe(next);
  });

  test('rotates enabled API keys round-robin', async () => {
    const service = await createRotationService([
      apiKey('a', 'key-a'),
      apiKey('b', 'key-b', false),
      apiKey('c', 'key-c'),
    ]);

    await expect(service.getRotatedApiKey('custom-provider')).resolves.toBe('key-a');
    await expect(service.getRotatedApiKey('custom-provider')).resolves.toBe('key-c');
    await expect(service.getRotatedApiKey('custom-provider')).resolves.toBe('key-a');
  });

  test('withholds enterprise keys while the organization session is refused', async () => {
    const service = await createRotationService([apiKey('gateway', 'gateway-key')]);
    configureEnterpriseSessionAdmission(async () => {
      throw new AccountError('rejected');
    });
    try {
      // Local data never asks the account.
      await expect(service.getRotatedApiKey('custom-provider')).resolves.toBe('gateway-key');
      setActiveProfile({
        id: 'profile-1',
        identity: { authentication: 'password', deployment: 'server-1', subject: 'user-1' },
        address: 'https://private.example.com',
      });
      await expect(service.resolveApiKey('custom-provider')).rejects.toMatchObject({
        code: 'rejected',
      });
    } finally {
      setActiveProfile(LOCAL_PROFILE);
      configureEnterpriseSessionAdmission(async () => {});
    }
  });

  test('returns the selected key with a non-secret identity receipt', async () => {
    const service = await createRotationService([
      {
        id: 'primary',
        isEnabled: true,
        key: 'sk-abcdefghijklmnopqrstuvwxyz-123456',
        label: 'Main',
      },
    ]);

    const resolved = await service.resolveApiKey('custom-provider');

    expect(resolved.value).toBe('sk-abcdefghijklmnopqrstuvwxyz-123456');
    expect(resolved.apiKeySelection).toEqual({
      attribution: 'explicit',
      id: 'primary',
      label: 'Main',
      masked: 'sk-abcde****z-123456',
    });
    expect(JSON.stringify(resolved.apiKeySelection)).not.toContain(resolved.value);
  });

  test('matches overrides against every stored key without advancing rotation', async () => {
    const cacheService = createCacheService();
    const service = await createRotationService(
      [apiKey('enabled', 'enabled-key'), apiKey('disabled', 'disabled-key', false)],
      undefined,
      cacheService,
    );

    await expect(service.resolveApiKey('custom-provider', 'disabled-key')).resolves.toEqual({
      value: 'disabled-key',
      apiKeySelection: {
        attribution: 'matched',
        id: 'disabled',
        masked: 'di****ey',
      },
    });
    expect(cacheService.get('settings.provider.custom-provider.last_used_key_id')).toBeUndefined();
  });

  test('keeps unmatched overrides usable without persisting their identity', async () => {
    const service = await createRotationService([apiKey('primary', 'stored-key')]);

    const resolved = await service.resolveApiKey('custom-provider', 'caller-secret');

    expect(resolved).toEqual({
      value: 'caller-secret',
      apiKeySelection: { attribution: 'unknown' },
    });
    expect(JSON.stringify(resolved.apiKeySelection)).not.toContain('caller-secret');
  });

  test('never snapshots a raw short key and reports missing keys as unknown', async () => {
    await expect(
      (await createRotationService([apiKey('short', 'tiny')])).resolveApiKey('custom-provider'),
    ).resolves.toEqual({
      value: 'tiny',
      apiKeySelection: { attribution: 'explicit', id: 'short', masked: '****' },
    });
    await expect(
      (await createRotationService([])).resolveApiKey('custom-provider'),
    ).resolves.toEqual({
      value: '',
      apiKeySelection: { attribution: 'unknown' },
    });
  });

  test('short-circuits rotation for zero or one enabled key', async () => {
    await expect(
      (await createRotationService([apiKey('a', 'key-a', false)])).getRotatedApiKey(
        'custom-provider',
      ),
    ).resolves.toBe('');
    await expect(
      (await createRotationService([apiKey('a', 'key-a')])).getRotatedApiKey('custom-provider'),
    ).resolves.toBe('key-a');
  });

  test('rotation state is scoped per provider', async () => {
    const first = await createRotationService([apiKey('a', 'key-a'), apiKey('b', 'key-b')]);

    await expect(first.getRotatedApiKey('provider-one')).resolves.toBe('key-a');
    await expect(first.getRotatedApiKey('provider-two')).resolves.toBe('key-a');
    await expect(first.getRotatedApiKey('provider-one')).resolves.toBe('key-b');
  });

  test('shares rotation state through the backend cache', async () => {
    const cache = createCacheService();
    const keys = [apiKey('a', 'key-a'), apiKey('b', 'key-b')];

    await expect(
      (await createRotationService(keys, undefined, cache)).getRotatedApiKey('provider'),
    ).resolves.toBe('key-a');
    await expect(
      (await createRotationService(keys, undefined, cache)).getRotatedApiKey('provider'),
    ).resolves.toBe('key-b');
  });

  test('deleting a provider resets its rotation state', async () => {
    const tx = createDeleteTransaction({
      providerId: 'custom-provider',
    });
    const rotation = await createRotationService([apiKey('a', 'key-a'), apiKey('b', 'key-b')], tx);

    await expect(rotation.getRotatedApiKey('custom-provider')).resolves.toBe('key-a');
    await rotation.delete('custom-provider');

    await expect(rotation.getRotatedApiKey('custom-provider')).resolves.toBe('key-a');
  });

  test('deletes registry and canonical preset providers', async () => {
    const registryTx = createDeleteTransaction({
      providerId: 'openai',
    });
    await expect((await createService(registryTx)).delete('openai')).resolves.toBeUndefined();
    expect(registryTx.delete).toHaveBeenCalledTimes(1);

    const canonicalTx = createDeleteTransaction({
      providerId: 'canonical',
    });
    await expect((await createService(canonicalTx)).delete('canonical')).resolves.toBeUndefined();
    expect(canonicalTx.delete).toHaveBeenCalledTimes(1);
  });

  test('maps, normalizes, and validates provider logoKey', async () => {
    const existingRow = createProviderRow(
      {},
      { logoKey: 'icon:openai', name: 'Custom provider', providerId: 'custom-provider' },
    );
    const readService = await createReadService(
      {},
      jest.fn(async () => [sqliteProviderRow(existingRow)]),
    );
    await expect(readService.list()).resolves.toEqual([
      expect.objectContaining({ id: 'custom-provider', logoKey: 'icon:openai' }),
    ]);

    let updatedValues: Partial<UserProviderRow> | undefined;
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [existingRow],
          }),
        }),
      }),
      update: () => ({
        set: (values: Partial<UserProviderRow>) => {
          updatedValues = values;
          return {
            where: () => ({
              returning: async () => [{ ...existingRow, ...values }],
            }),
          };
        },
      }),
    };

    const writeService = await createService(tx);
    const updated = await writeService.update('custom-provider', { logoKey: ' icon:anthropic ' });
    expect(updatedValues?.logoKey).toBe('icon:anthropic');
    expect(updated.logoKey).toBe('icon:anthropic');

    await expect(
      writeService.update('custom-provider', { logoKey: 'invalid-logo' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

/**
 * Service whose db serves `db` to the read paths; writes are not wired.
 *
 * These helpers exercise the ordinary per-call host resolution, including cache
 * access, rather than the explicit database binding used during seeding.
 */
async function createReadService(
  db: object,
  getAllAsync?: () => Promise<Record<string, unknown>[]>,
): Promise<ProviderService> {
  const sqliteReader = { getAllAsync };
  await installTestHost({
    CacheService: createCacheService(),
    DbService: {
      getSqlite: () => sqliteReader,
      withRead: async <T>(callback: (reader: typeof sqliteReader) => Promise<T>) =>
        callback(sqliteReader),
      withReadDb: async <T>(callback: (database: object) => Promise<T>) => callback(db),
    } as unknown as DbService,
  });
  return new ProviderService(async () => {});
}

async function createService(tx: object): Promise<ProviderService> {
  await installTestHost({
    CacheService: createCacheService(),
    DbService: {
      withReadDb: async <T>(callback: (database: object) => Promise<T>) => callback({}),
      withWriteTx: async (callback: (transaction: object) => Promise<unknown>) => callback(tx),
    } as unknown as DbService,
  });
  return new ProviderService(async () => {});
}

function apiKey(id: string, key: string, isEnabled = true): ApiKeyEntry {
  return { id, isEnabled, key };
}

/** Service whose db always resolves one provider row with the given API keys. */
async function createRotationService(
  apiKeys: ApiKeyEntry[],
  writeTransaction?: object,
  cacheService = createCacheService(),
): Promise<ProviderService> {
  const db = {
    select: jest.fn(() => ({
      from: jest.fn(() => ({
        where: jest.fn(() => ({
          limit: jest.fn(async () => [{ apiKeys }]),
        })),
      })),
    })),
  };

  await installTestHost({
    CacheService: cacheService,
    DbService: {
      withReadDb: async <T>(callback: (database: typeof db) => Promise<T>) => callback(db),
      withWriteTx: async (callback: (transaction: object) => Promise<unknown>) =>
        callback(writeTransaction ?? {}),
    } as unknown as DbService,
  });
  return new ProviderService(async () => {});
}

function createCacheService(): CacheService {
  const service = new CacheService(createInMemoryBackendCacheStorage());
  // Host overrides receive no lifecycle callbacks, so the cache is initialized
  // here. `CacheService.onInit` is synchronous, so it is usable as soon as
  // `_doInit()` has been called — which keeps this a plain function, usable as a
  // default parameter value. If that hook ever turns async, these tests fail
  // loudly on `CacheService is not initialized` rather than passing with a
  // half-built cache.
  void service._doInit();
  return service;
}

function createDeleteTransaction(input: { providerId: string }) {
  return {
    delete: jest.fn(() => ({
      where: jest.fn(() => ({
        returning: jest.fn(async () => [{ providerId: input.providerId }]),
      })),
    })),
    select: jest.fn(() => ({
      from: jest.fn(() => ({
        where: jest.fn(() => ({})),
      })),
    })),
    update: jest.fn((_table: typeof agentSessionTable | typeof agentTable) => ({
      set: jest.fn(() => ({ where: jest.fn(() => ({ returning: async () => [] })) })),
    })),
  };
}

function createProviderRow(
  providerSettings: ProviderSettings,
  overrides: Partial<UserProviderRow> = {},
): UserProviderRow {
  return {
    apiFeatures: null,
    apiKeys: [],
    authConfig: null,
    createdAt: 1_767_225_600_000,
    defaultChatEndpoint: null,
    endpointConfigs: null,
    isEnabled: true,
    logoKey: null,
    name: 'Custom provider',
    orderKey: 'a0',
    presetProviderId: null,
    providerId: 'custom-provider',
    providerSettings,
    updatedAt: 1_767_225_600_000,
    ...overrides,
  };
}

function sqliteProviderRow(row: UserProviderRow) {
  return {
    ...row,
    isEnabled: row.isEnabled ? 1 : 0,
    apiKeys: JSON.stringify(row.apiKeys),
    providerSettings: JSON.stringify(row.providerSettings),
  };
}
