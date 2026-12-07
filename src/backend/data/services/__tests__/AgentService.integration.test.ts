import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { drizzle } from 'drizzle-orm/sqlite-proxy';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { schema } from '@/backend/data/db/schemas';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';

import { subscribeDataApiChanges } from '../../dataApiChanges';
import type { PreferenceService } from '../../PreferenceService';
import { agentGlobalSkillService } from '../AgentGlobalSkillService';
import { agentService } from '../AgentService';
import { providerRegistryService } from '../ProviderRegistryService';
import { applyMigrations } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

beforeEach(installProviderRegistryTestSnapshot);

describe('AgentService persistence', () => {
  let sqlite: DatabaseSync;
  let dbService: DbService;
  let preferenceGet: jest.Mock;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON');
    applyMigrations(sqlite);
    const database = drizzle(
      async (sql, params, method) => {
        const statement = sqlite.prepare(sql);
        if (method === 'run') {
          statement.run(...params);
          return { rows: [] };
        }
        if (method === 'get') {
          const row = statement.get(...params) as Record<string, unknown> | undefined;
          return { rows: row ? Object.values(row) : [] };
        }
        const rows = statement.all(...params) as Record<string, unknown>[];
        return { rows: rows.map((row) => Object.values(row)) };
      },
      undefined as never,
      { casing: 'snake_case', schema },
    ) as unknown as Database;
    dbService = {
      getDb: () => database,
      withReadDb: async <T>(callback: (db: Database) => Promise<T>) => callback(database),
      withWriteTx: async <T>(callback: (tx: Database) => Promise<T>) => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = await callback(database);
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    } as unknown as DbService;
    preferenceGet = jest.fn(async () => null);
    // Data services resolve `DbService` from `application`, so the fake is
    // installed as a host override instead of being passed to constructors.
    await installTestHost({
      DbService: dbService,
      PreferenceService: { get: preferenceGet } as unknown as PreferenceService,
    });
  });

  afterEach(async () => {
    await uninstallTestHost();
    jest.restoreAllMocks();
    sqlite.close();
  });

  it('seeds an organization default before the public model catalog is available', async () => {
    insertUserModel(sqlite, 'organization', 'default-model');
    preferenceGet.mockResolvedValue('organization::default-model');
    providerRegistryService.clearRemoteSnapshot();

    const initial = await agentService.createInitialAgent({ name: 'Cherry Agent' });
    expect(initial).toMatchObject({
      model: 'organization::default-model',
      modelName: 'default-model',
    });
    expect(providerRegistryService.isReady()).toBe(false);
    await expect(agentService.createInitialAgent({ name: 'Duplicate' })).resolves.toBeNull();
  });

  it('creates with definition defaults and inherits the default-model preference', async () => {
    insertUserModel(sqlite, 'openai', 'gpt-4');
    preferenceGet.mockResolvedValue('openai::gpt-4');

    const agent = await agentService.create({ name: 'Researcher' });

    expect(agent).toMatchObject({
      avatar: null,
      // Storage-neutral default: a row created without the editor has every
      // capability enabled; the create form seeds its own deny-list.
      disabledCapabilities: [],
      instructions: '',
      mode: 'standard',
      model: 'openai::gpt-4',
      name: 'Researcher',
      toolApprovalMode: 'auto',
    });
  });

  it('validates newly assigned default workspace folders and preserves other edits', async () => {
    const parent = mockRandomUUID();
    const child = mockRandomUUID();
    const missing = mockRandomUUID();
    sqlite
      .prepare(`
      INSERT INTO file_folder (id, name, name_key, parent_id, created_at, updated_at)
      VALUES (?, 'Parent', 'parent', NULL, 1, 1), (?, 'Child', 'child', ?, 1, 1)
    `)
      .run(parent, child, parent);

    const agent = await agentService.create({ name: 'Writer', defaultWorkspaceFolderId: child });
    expect(agent.defaultWorkspaceFolderId).toBe(child);
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({
      defaultWorkspaceFolderId: child,
    });
    await expect(
      agentService.create({ name: 'Missing', defaultWorkspaceFolderId: missing }),
    ).rejects.toThrow();
    await expect(
      agentService.update(agent.id, { defaultWorkspaceFolderId: 'malformed' }),
    ).rejects.toThrow();
    await expect(
      agentService.update(agent.id, { defaultWorkspaceFolderId: missing }),
    ).rejects.toThrow();

    const replaced = await agentService.update(agent.id, { defaultWorkspaceFolderId: parent });
    await expect(
      agentService.update(
        agent.id,
        { defaultWorkspaceFolderId: null },
        {
          expectedUpdatedAt: agent.updatedAt,
        },
      ),
    ).rejects.toThrow(/changed/);
    expect(replaced.defaultWorkspaceFolderId).toBe(parent);

    sqlite.prepare('UPDATE file_folder SET deleted_at = 2 WHERE id = ?').run(parent);
    await expect(
      agentService.create({ name: 'Trashed', defaultWorkspaceFolderId: parent }),
    ).rejects.toThrow();
    await expect(
      agentService.update(agent.id, { defaultWorkspaceFolderId: child }),
    ).rejects.toThrow();
    await expect(agentService.update(agent.id, { name: 'Renamed' })).resolves.toMatchObject({
      name: 'Renamed',
      defaultWorkspaceFolderId: parent,
    });
    await expect(
      agentService.update(agent.id, { defaultWorkspaceFolderId: null }),
    ).resolves.toMatchObject({
      defaultWorkspaceFolderId: null,
    });
  });

  it('rejects stale edits and only notifies caches after successful writes', async () => {
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      const created = await agentService.create({ name: 'Writer', instructions: 'Original' });
      expect(changed).toHaveBeenLastCalledWith(['/agents', `/agents/${created.id}`]);
      const updated = await agentService.update(
        created.id,
        { name: 'Renamed' },
        { expectedUpdatedAt: created.updatedAt },
      );
      expect(updated.instructions).toBe('Original');
      expect(updated.updatedAt).not.toBe(created.updatedAt);
      changed.mockClear();
      await expect(
        agentService.update(
          created.id,
          { instructions: 'Stale overwrite' },
          { expectedUpdatedAt: created.updatedAt },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(changed).not.toHaveBeenCalled();
      expect(await agentService.getById(created.id)).toMatchObject({
        name: 'Renamed',
        instructions: 'Original',
      });
    } finally {
      unsubscribe();
    }
  });

  it('updates only requested Skill bindings together with the Agent definition', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const install = (name: string) =>
      dbService.withWriteTx((tx) =>
        agentGlobalSkillService.createTx(tx, {
          name,
          description: 'Take notes',
          source: 'marketplace',
          sourceUrl: null,
          author: 'Current user',
          version: null,
          tags: [],
          contentHash: 'test-hash',
          manifest: [],
          profile: { declaredTools: [] },
          invocation: { modelInvocable: true, userInvocable: true },
        }),
      );
    const first = await install('first-notes');
    const other = await install('other-notes');
    await agentGlobalSkillService.replaceBindings(agent.id, {
      updates: [{ skillId: other.id, isEnabled: true }],
    });
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      const updated = await agentService.update(
        agent.id,
        { name: 'Notes writer' },
        {
          expectedUpdatedAt: agent.updatedAt,
          skillUpdates: [{ skillId: first.id, isEnabled: true }],
        },
      );
      expect(updated.name).toBe('Notes writer');
      expect(updated.updatedAt).not.toBe(agent.updatedAt);
      expect((await agentService.listSkillBindings(agent.id)).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ skillId: first.id, isEnabled: true }),
          expect.objectContaining({ skillId: other.id, isEnabled: true }),
        ]),
      );
      expect(changed).toHaveBeenLastCalledWith([
        '/agents',
        `/agents/${agent.id}`,
        '/skills',
        `/agents/${agent.id}/skills`,
      ]);
      await agentService.update(
        agent.id,
        {},
        {
          expectedUpdatedAt: updated.updatedAt,
          skillUpdates: [
            { skillId: first.id, isEnabled: false },
            { skillId: other.id, isEnabled: null },
          ],
        },
      );
      expect((await agentService.listSkillBindings(agent.id)).items).toEqual([
        expect.objectContaining({ skillId: first.id, isEnabled: false }),
      ]);
      await expect(
        agentService.update(
          agent.id,
          {},
          {
            expectedUpdatedAt: updated.updatedAt,
            skillUpdates: [{ skillId: first.id, isEnabled: true }],
          },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    } finally {
      unsubscribe();
    }
  });

  it('rolls back definition edits and notifications when a referenced Skill is missing', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      await expect(
        agentService.update(
          agent.id,
          { name: 'Should roll back' },
          {
            expectedUpdatedAt: agent.updatedAt,
            skillUpdates: [{ skillId: mockRandomUUID(), isEnabled: true }],
          },
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await agentService.getById(agent.id)).toEqual(agent);
      expect((await agentService.listSkillBindings(agent.id)).items).toEqual([]);
      expect(changed).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('lets the user adjust only the allowed fields of an enterprise-managed Agent', async () => {
    insertUserModel(sqlite, 'openai', 'gpt-4');
    const agent = await agentService.create({ name: 'Managed', instructions: 'Hidden' });
    sqlite.prepare("UPDATE agent SET managed_remote_id = '7' WHERE id = ?").run(agent.id);
    sqlite.exec(`
      CREATE TRIGGER preserve_organization_fields BEFORE UPDATE OF name, instructions ON agent
      WHEN OLD.managed_remote_id IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'organization fields must not be written'); END;
    `);

    // The editor resubmits unchanged locked fields alongside the allowed change.
    await expect(
      agentService.update(agent.id, {
        name: 'Managed',
        instructions: 'Hidden',
        toolApprovalMode: 'default',
      }),
    ).resolves.toMatchObject({
      isManaged: true,
      toolApprovalMode: 'default',
    });
    await expect(agentService.update(agent.id, { instructions: 'Leaked' })).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });
    await expect(agentService.delete(agent.id)).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });
  });

  it('lets the user pick a managed Agent model only from a pool of several', async () => {
    insertUserModel(sqlite, 'openai', 'gpt-4');
    insertUserModel(sqlite, 'claude', 'sonnet');
    insertUserModel(sqlite, 'gemini', 'pro');
    const agent = await agentService.create({ name: 'Managed', model: 'openai::gpt-4' });
    const setPool = (pool: string[]) =>
      sqlite
        .prepare("UPDATE agent SET managed_remote_id = '7', allowed_model_ids = ? WHERE id = ?")
        .run(JSON.stringify(pool), agent.id);

    setPool(['openai::gpt-4', 'claude::sonnet']);
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({
      allowedModelIds: ['openai::gpt-4', 'claude::sonnet'],
    });
    await expect(agentService.update(agent.id, { model: 'claude::sonnet' })).resolves.toMatchObject(
      { model: 'claude::sonnet' },
    );
    await expect(agentService.update(agent.id, { model: 'gemini::pro' })).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });

    setPool(['claude::sonnet']);
    await expect(agentService.update(agent.id, { model: 'openai::gpt-4' })).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });
  });

  it.each([false, true])(
    'checks current ownership and locked values inside the write transaction (already managed: %s)',
    async (alreadyManaged) => {
      const agent = await agentService.create({ name: 'Agent', instructions: 'Original' });
      if (alreadyManaged) {
        sqlite.prepare("UPDATE agent SET managed_remote_id = '7' WHERE id = ?").run(agent.id);
      }
      const write = dbService.withWriteTx.bind(dbService);
      jest.spyOn(dbService, 'withWriteTx').mockImplementationOnce(async (callback) => {
        // A queued enterprise projection commits after an editor's preflight read.
        sqlite
          .prepare(
            "UPDATE agent SET managed_remote_id = '7', instructions = 'Organization update', updated_at = updated_at + 1 WHERE id = ?",
          )
          .run(agent.id);
        return write(callback);
      });

      await expect(
        agentService.update(agent.id, {
          instructions: alreadyManaged ? 'Original' : 'User edit',
          toolApprovalMode: 'default',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
      expect(await agentService.getById(agent.id)).toMatchObject({
        isManaged: true,
        instructions: 'Organization update',
        toolApprovalMode: 'auto',
      });
    },
  );

  it('persists mode switches without resetting approval preferences', async () => {
    const agent = await agentService.create({
      name: 'Chat',
      mode: 'minimal',
      toolApprovalMode: 'default',
    });
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({ mode: 'minimal' });
    await agentService.update(agent.id, { name: 'Renamed' });
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({ mode: 'minimal' });
    await agentService.update(agent.id, { mode: 'standard' });
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({
      mode: 'standard',
      toolApprovalMode: 'default',
    });
  });

  it('rejects a stale avatar replacement without changing the saved Agent or notifying subscribers', async () => {
    const agent = await agentService.create({ name: 'Avatar' });
    const renamed = await agentService.update(agent.id, { name: 'Newer' });
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      await expect(
        agentService.setAvatar(agent.id, 'image-reference', { expectedUpdatedAt: agent.updatedAt }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await agentService.getById(agent.id)).toEqual(renamed);
      expect(changed).not.toHaveBeenCalled();
      await expect(
        agentService.setAvatar(agent.id, 'image-reference', {
          expectedUpdatedAt: renamed.updatedAt,
        }),
      ).resolves.toMatchObject({ avatar: 'image-reference' });
    } finally {
      unsubscribe();
    }
  });

  it('publishes committed avatar, ordering, deletion, and initial Agent changes', async () => {
    const changed = jest.fn((_paths: readonly string[]) => ({
      inTransaction: sqlite.isTransaction,
      rows: sqlite.prepare('SELECT id, avatar, deleted_at FROM agent').all(),
    }));
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      const initial = await agentService.createInitialAgent({ name: 'Cherry Agent' });
      const id = initial!.id;
      expect(changed).toHaveBeenLastCalledWith(['/agents', `/agents/${id}`]);
      await agentService.createInitialAgent({ name: 'Already seeded' });
      expect(changed).toHaveBeenCalledTimes(1);

      await agentService.setAvatar(id, '🍒');
      expect(changed.mock.results.at(-1)?.value).toMatchObject({
        inTransaction: false,
        rows: [expect.objectContaining({ id, avatar: '🍒' })],
      });
      await agentService.reorder(id, { position: 'first' });
      await agentService.reorderBatch([{ id, anchor: { position: 'last' } }]);
      await agentService.delete(id);
      expect(changed).toHaveBeenCalledTimes(5);
      expect(changed.mock.calls.every(([paths]) => paths[0] === '/agents')).toBe(true);
      expect(changed.mock.results.every(({ value }) => value.inTransaction === false)).toBe(true);
      expect(changed.mock.results.at(-1)?.value.rows).toEqual([
        expect.objectContaining({ id, deleted_at: expect.any(Number) }),
      ]);

      changed.mockClear();
      await agentService.reorderBatch([]);
      await expect(agentService.delete(id)).rejects.toBeDefined();
      await expect(agentService.setAvatar(id, 'missing')).rejects.toBeDefined();
      expect(changed).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it.each(['avatar', 'delete', 'reorder', 'reorderBatch'] as const)(
    'does not notify observers when %s rolls back',
    async (operation) => {
      const agent = await agentService.create({ name: 'Writer' });
      const write = dbService.withWriteTx.bind(dbService);
      jest.spyOn(dbService, 'withWriteTx').mockImplementationOnce((callback) =>
        write(async (tx) => {
          await callback(tx);
          throw new Error('Commit failed');
        }),
      );
      const changed = jest.fn();
      const unsubscribe = subscribeDataApiChanges(changed);
      try {
        const operations = {
          avatar: () => agentService.setAvatar(agent.id, '🍒'),
          delete: () => agentService.delete(agent.id),
          reorder: () => agentService.reorder(agent.id, { position: 'first' }),
          reorderBatch: () =>
            agentService.reorderBatch([{ id: agent.id, anchor: { position: 'first' } }]),
        };
        await expect(operations[operation]()).rejects.toThrow('Commit failed');
        expect(changed).not.toHaveBeenCalled();
        expect(await agentService.getById(agent.id)).toEqual(agent);
      } finally {
        unsubscribe();
      }
    },
  );

  it('rejects an edit committed between the read and the guarded write transaction', async () => {
    const created = await agentService.create({ name: 'Writer', instructions: 'Original' });
    const write = dbService.withWriteTx.bind(dbService);
    jest.spyOn(dbService, 'withWriteTx').mockImplementationOnce(async (callback) => {
      sqlite
        .prepare('UPDATE agent SET name = ?, updated_at = updated_at + 1 WHERE id = ?')
        .run('Manual edit', created.id);
      return write(callback);
    });
    await expect(
      agentService.update(
        created.id,
        { instructions: 'Tool edit' },
        { expectedUpdatedAt: created.updatedAt },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await agentService.getById(created.id)).toMatchObject({
      name: 'Manual edit',
      instructions: 'Original',
    });
  });

  it('creates one localized initial Agent only for a never-used Agent store', async () => {
    const initial = await agentService.createInitialAgent({ name: 'Cherry Agent' });

    expect(initial).toMatchObject({
      avatar: '🍒',
      name: 'Cherry Agent',
      toolApprovalMode: 'auto',
    });
    await expect(agentService.createInitialAgent({ name: 'Cherry 小助手' })).resolves.toBeNull();
    expect((await agentService.list()).items).toHaveLength(1);

    await agentService.update(initial!.id, { name: 'My Assistant' });
    expect(await agentService.getById(initial!.id)).toMatchObject({
      avatar: '🍒',
      name: 'My Assistant',
    });
  });

  it('persists the Cherry avatar when onboarding creates a replacement Agent', async () => {
    const agent = await agentService.create({ avatar: '🍒', name: 'Cherry 小助手' });

    expect(await agentService.getById(agent.id)).toMatchObject({
      avatar: '🍒',
      avatarUri: null,
      toolApprovalMode: 'auto',
    });
  });

  it('keeps an existing user-created Agent instead of adding the initial Agent', async () => {
    const existing = await agentService.create({ name: 'Researcher' });

    await expect(agentService.createInitialAgent({ name: 'Cherry Agent' })).resolves.toBeNull();
    expect((await agentService.list()).items).toEqual([existing]);
  });

  it('detects local Agents even after deletion and ignores managed Agents', async () => {
    await expect(agentService.hasLocalAgent()).resolves.toBe(false);
    const managed = await agentService.create({ name: 'Organization Agent' });
    sqlite.prepare('UPDATE agent SET managed_remote_id = ? WHERE id = ?').run('7', managed.id);
    await expect(agentService.hasLocalAgent()).resolves.toBe(false);

    const local = await agentService.create({ name: 'Researcher' });
    await expect(agentService.hasLocalAgent()).resolves.toBe(true);
    await agentService.delete(local.id);
    await expect(agentService.hasLocalAgent()).resolves.toBe(true);
  });

  it('adds the initial Agent beside organization-managed Agents', async () => {
    const managed = await agentService.create({ name: 'Organization Agent' });
    sqlite.prepare('UPDATE agent SET managed_remote_id = ? WHERE id = ?').run('7', managed.id);

    const initial = await agentService.createInitialAgent({ name: 'Cherry Agent' });

    expect(initial).toMatchObject({ avatar: '🍒', name: 'Cherry Agent' });
    expect((await agentService.list()).items.map((agent) => agent.id)).toEqual([
      managed.id,
      initial!.id,
    ]);
  });

  it('does not recreate the initial Agent after the user deletes it', async () => {
    const initial = await agentService.createInitialAgent({ name: 'Cherry Agent' });
    await agentService.delete(initial!.id);

    await expect(agentService.createInitialAgent({ name: 'Cherry Agent' })).resolves.toBeNull();
    expect((await agentService.list()).items).toEqual([]);
  });

  it('ignores retired capability switches without rewriting the stored row', async () => {
    const agent = await agentService.create({ name: 'Researcher' });
    expect(agent.disabledCapabilities).toEqual([]);
    const stored = JSON.stringify([
      'health',
      'reminders',
      'agents',
      'calendar',
      'fileLibrary',
      'image',
      'location',
      'web',
      'retired-group',
    ]);
    sqlite.prepare('UPDATE agent SET disabled_capabilities = ? WHERE id = ?').run(stored, agent.id);
    await expect(agentService.getById(agent.id)).resolves.toMatchObject({
      disabledCapabilities: [],
    });
    await agentService.update(agent.id, { name: 'Renamed' });
    expect(
      sqlite.prepare('SELECT disabled_capabilities FROM agent WHERE id = ?').get(agent.id),
    ).toMatchObject({ disabled_capabilities: stored });
  });

  it('persists an explicit tool approval mode and lets the user change it', async () => {
    const agent = await agentService.create({
      name: 'Researcher',
      toolApprovalMode: 'default',
    });

    expect(agent.toolApprovalMode).toBe('default');
    await expect(
      agentService.update(agent.id, { toolApprovalMode: 'auto' }),
    ).resolves.toMatchObject({ toolApprovalMode: 'auto' });
  });

  it('falls back to no model when the preferred default is not registered', async () => {
    preferenceGet.mockResolvedValue('openai::missing');

    const agent = await agentService.create({ name: 'Researcher' });

    expect(agent.model).toBeNull();
  });

  it('rejects a create or update whose model is not registered', async () => {
    await expect(
      agentService.create({ model: 'openai::unknown', name: 'Researcher' }),
    ).rejects.toBeDefined();

    const agent = await agentService.create({ name: 'Researcher' });
    await expect(agentService.update(agent.id, { model: 'openai::unknown' })).rejects.toBeDefined();
  });

  it('advances the Agent version when updates share one wall-clock millisecond', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const agent = await agentService.create({ name: 'Researcher' });

    const firstUpdate = await agentService.update(agent.id, { instructions: 'First' });
    const secondUpdate = await agentService.update(agent.id, { instructions: 'Second' });

    expect(Date.parse(firstUpdate.updatedAt)).toBeGreaterThan(Date.parse(agent.updatedAt));
    expect(Date.parse(secondUpdate.updatedAt)).toBeGreaterThan(Date.parse(firstUpdate.updatedAt));
  });

  it('filters by search and persists explicit ordering changes', async () => {
    const researcher = await agentService.create({ name: 'Primary Researcher' });
    const writer = await agentService.create({ name: 'Writer' });

    await expect(agentService.list({ search: 'primary' })).resolves.toMatchObject({
      items: [{ id: researcher.id }],
      total: 1,
    });

    await agentService.reorder(writer.id, { position: 'first' });
    expect((await agentService.list()).items.map((agent) => agent.id)).toEqual([
      writer.id,
      researcher.id,
    ]);

    await agentService.reorderBatch([{ anchor: { position: 'first' }, id: researcher.id }]);
    expect((await agentService.list()).items.map((agent) => agent.id)).toEqual([
      researcher.id,
      writer.id,
    ]);
  });

  it('soft-deletes: the row is tombstoned and leaves reads and the list', async () => {
    const agent = await agentService.create({ name: 'Researcher' });

    await expect(agentService.delete(agent.id)).resolves.toEqual({ deleted: true });

    expect(readAgentDeleteState(sqlite, agent.id)).toEqual({ deleted_at: expect.any(Number) });
    await expect(agentService.getById(agent.id)).rejects.toBeDefined();
    await expect(agentService.getById(agent.id, { includeDeleted: true })).resolves.toMatchObject({
      id: agent.id,
    });
    expect((await agentService.list()).items).toEqual([]);
    await expect(agentService.delete(agent.id)).rejects.toBeDefined();
  });
});

function insertUserModel(database: DatabaseSync, providerId: string, modelId: string) {
  database
    .prepare(
      `INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
       VALUES (?, ?, ?, 1, 1)`,
    )
    .run(providerId, providerId, providerId);
  database
    .prepare(
      `INSERT INTO user_model (
        id, provider_id, model_id, name, preset_model_id, order_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 1)`,
    )
    .run(`${providerId}::${modelId}`, providerId, modelId, modelId, modelId, modelId);
}

function readAgentDeleteState(database: DatabaseSync, id: string) {
  return database.prepare('SELECT deleted_at FROM agent WHERE id = ?').get(id) as {
    deleted_at: number | null;
  };
}
