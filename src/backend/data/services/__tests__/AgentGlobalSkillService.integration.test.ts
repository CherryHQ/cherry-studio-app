import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import type { PreferenceService } from '@/backend/data/PreferenceService';

import { AgentGlobalSkillService, type SkillInstallRecord } from '../AgentGlobalSkillService';
import { agentService } from '../AgentService';
import { createTestDb, type TestDb } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

function record(name: string, description = 'Draft a short brief'): SkillInstallRecord {
  return {
    name,
    description,
    source: 'marketplace',
    sourceUrl: `https://github.com/x/y/blob/main/${name}/SKILL.md`,
    author: null,
    version: null,
    tags: [],
    contentHash: `directory-sha256:${name}`,
    manifest: [{ path: 'SKILL.md', size: 10, digest: 'd' }],
    profile: { declaredTools: ['Bash'] },
    invocation: { modelInvocable: true, userInvocable: true },
  };
}

describe('AgentGlobalSkillService', () => {
  it('replaces only the reviewed current content and rejects stale writes', async () => {
    const installed = await install(record('adapt-me'));
    const adapted = { ...record('adapt-me'), contentHash: 'directory-sha256:adapted' };
    await testDb.dbService.withWriteTx((tx) =>
      service.updateRevisionTx(tx, installed.id, adapted, installed.contentHash),
    );
    await expect(
      testDb.dbService.withWriteTx((tx) =>
        service.updateRevisionTx(
          tx,
          installed.id,
          { ...adapted, contentHash: 'directory-sha256:stale-write' },
          installed.contentHash,
        ),
      ),
    ).rejects.toMatchObject({ code: 'content-changed' });
    expect((await service.getById(installed.id)).contentHash).toBe(adapted.contentHash);
  });
  let service: AgentGlobalSkillService;
  let sqlite: DatabaseSync;
  let testDb: TestDb;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    testDb = createTestDb(sqlite);
    await installTestHost({
      DbService: testDb.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    service = new AgentGlobalSkillService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  async function install(input: SkillInstallRecord, agentIds: string[] = []) {
    return testDb.dbService.withWriteTx((tx) => service.createTx(tx, input, agentIds));
  }

  it('stores one installation per folder name, enabled, and searches literally', async () => {
    const first = await install(record('brief'));
    const second = await install(record('status', 'Weekly status summary'));
    expect(first).toMatchObject({ folderName: 'brief', source: 'marketplace', isEnabled: true });
    expect((await service.getById(first.id)).profile).toEqual(record('brief').profile);
    // A row written before profiles held package facts stays readable and reports none.
    sqlite.prepare('UPDATE agent_global_skill SET profile = ? WHERE id = ?').run(
      JSON.stringify({
        provenance: 'unverified',
        requirements: { platforms: null, execution: 'none', builtInTools: [], pluginTools: [] },
        workflowScope: null,
      }),
      first.id,
    );
    expect((await service.getById(first.id)).profile).toEqual({ declaredTools: [] });
    await expect(install(record('brief'))).rejects.toMatchObject({ code: 'CONFLICT' });

    const page = await service.list({ search: 'status', scope: 'library' });
    expect(page.items.map((item) => item.skill.id)).toEqual([second.id]);
    const wildcard = await service.list({ search: '%', scope: 'library' });
    expect(wildcard.items).toHaveLength(0);
  });

  it('paginates deterministically by name then id', async () => {
    for (const name of ['c-skill', 'a-skill', 'b-skill']) {
      await install(record(name));
    }
    const first = await service.list({ scope: 'library', limit: 2 });
    expect(first.items.map((item) => item.skill.name)).toEqual(['a-skill', 'b-skill']);
    expect(first.nextCursor).toBeDefined();
    const second = await service.list({ scope: 'library', limit: 2, cursor: first.nextCursor });
    expect(second.items.map((item) => item.skill.name)).toEqual(['c-skill']);
    expect(second.nextCursor).toBeUndefined();
  });

  it('counts the complete library with the same literal search as list, including disabled and unbound entries', async () => {
    expect(await service.countLibrary()).toBe(0);
    const disabled = await install(record('brief', 'Weekly notes'));
    await install(record('status', 'Weekly status with 100% coverage'));
    await install({ ...record('legacy', 'Weekly notes'), source: 'builtin', sourceUrl: null });
    sqlite.prepare('UPDATE agent_global_skill SET is_enabled = 0 WHERE id = ?').run(disabled.id);

    expect(await service.countLibrary()).toBe(2);
    expect(await service.countLibrary(' brief ')).toBe(1);
    expect(await service.countLibrary('Weekly')).toBe(2);
    expect(await service.countLibrary('%')).toBe(1);
    expect(await service.countLibrary('missing')).toBe(0);
    for (const search of ['brief', 'Weekly', '%', 'missing']) {
      const page = await service.list({ scope: 'library', search });
      expect(await service.countLibrary(search)).toBe(page.items.length);
    }
  });

  it('matches localized built-in descriptions before library pagination', async () => {
    await install(record('a-notes', '会议演示文稿'));
    await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, record('cherry-office')));
    const query = {
      scope: 'library' as const,
      search: '演示文稿',
      localizedBuiltIns: ['cherry-office' as const],
      limit: 1,
    };
    const first = await service.list(query);
    expect(first.items.map(({ skill }) => skill.name)).toEqual(['a-notes']);
    expect(first.nextCursor).toBeDefined();
    const next = await service.list({ ...query, cursor: first.nextCursor });
    expect(next.items.map(({ skill }) => skill.name)).toEqual(['cherry-office']);
    expect(next.nextCursor).toBeUndefined();
    expect((await service.list({ search: '演示文稿' })).items).toHaveLength(1);
    const agent = await agentService.create({ name: 'Writer' });
    await expect(service.list({ ...query, scope: 'agent', agentId: agent.id })).rejects.toThrow();
  });

  it('does not relabel a personal Skill with a matching built-in folder', async () => {
    await install(record('cherry-office'));
    const page = await service.list({
      scope: 'library',
      search: '演示文稿',
      localizedBuiltIns: ['cherry-office'],
    });
    expect(page.items).toEqual([]);
  });

  it.each(['cherry-office', 'cherry-html', 'cherry-footprint-report'])(
    'protects the app-owned %s and keeps bindings on upgrades',
    async (name) => {
      const agent = await agentService.create({ name: 'Writer' });
      const bundled = { ...record(name), source: 'builtin' as const, sourceUrl: null };
      await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, bundled));
      const skill = (await service.findByFolderName(name))!;
      expect(skill.source).toBe('builtin');
      expect(await service.countLibrary()).toBe(1);
      expect((await service.list({ scope: 'library' })).items[0].skill.id).toBe(skill.id);
      expect(await service.listUsableForAgent(agent.id)).toEqual([]);
      await service.replaceBindings(agent.id, {
        updates: [{ skillId: skill.id, isEnabled: true }],
      });
      const revision = { ...bundled, contentHash: 'directory-sha256:new' };
      await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, revision));
      expect(await service.listUsableForAgent(agent.id)).toMatchObject([
        { skill: { id: skill.id, contentHash: revision.contentHash } },
      ]);
      expect((await service.list({ scope: 'composer', agentId: agent.id })).items).toHaveLength(1);
      expect((await service.listBindings(agent.id)).items).toHaveLength(1);
      await expect(install(record(name))).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        testDb.dbService.withWriteTx((tx) => service.deleteTx(tx, skill.id)),
      ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
      await expect(
        testDb.dbService.withWriteTx((tx) => service.updateRevisionTx(tx, skill.id, record(name))),
      ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
      await service.replaceBindings(agent.id, {
        updates: [{ skillId: skill.id, isEnabled: false }],
      });
      await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, bundled));
      expect(await service.listUsableForAgent(agent.id)).toEqual([]);
      expect((await service.listBindings(agent.id)).items[0].isEnabled).toBe(false);
    },
  );

  it('only offers the unbound app package to a writable Agent, and flags other library choices', async () => {
    const a = await agentService.create({ name: 'A' });
    const b = await agentService.create({ name: 'B' });
    expect(await service.findBuiltInOffer(a.id, 'cherry-office')).toBeNull();
    await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, record('cherry-office')));
    expect(await service.findBuiltInOffer(a.id, 'cherry-html')).toBeNull();
    await testDb.dbService.withWriteTx((tx) => service.saveBuiltInTx(tx, record('cherry-html')));
    const html = (await service.findBuiltInOffer(a.id, 'cherry-html'))!;
    expect(html).toMatchObject({ folderName: 'cherry-html', checkLibrary: false });
    await expect(install(record('cherry-html'))).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      testDb.dbService.withWriteTx((tx) => service.deleteTx(tx, html.id)),
    ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    const offered = (await service.findBuiltInOffer(a.id, 'cherry-office'))!;
    expect(offered.id).not.toBe(html.id);
    expect(offered).toMatchObject({ folderName: 'cherry-office', checkLibrary: false });
    const personal = await install(record('quarterly-decks'), [a.id]);
    expect((await service.findBuiltInOffer(a.id, 'cherry-office'))?.checkLibrary).toBe(false);
    expect((await service.findBuiltInOffer(b.id, 'cherry-office'))?.checkLibrary).toBe(true);
    const manual = await install(
      {
        ...record('manual-reports'),
        invocation: { modelInvocable: false, userInvocable: true },
      },
      [a.id],
    );
    expect((await service.findBuiltInOffer(a.id, 'cherry-office'))?.checkLibrary).toBe(true);
    await service.replaceBindings(a.id, { updates: [{ skillId: offered.id, isEnabled: false }] });
    expect(await service.findBuiltInOffer(a.id, 'cherry-office')).toBeNull();
    expect((await service.listUsableForAgent(a.id)).map(({ skill }) => skill.id).sort()).toEqual(
      [personal.id, manual.id].sort(),
    );
    sqlite.prepare('UPDATE agent_global_skill SET is_enabled = 0 WHERE id = ?').run(offered.id);
    expect(await service.findBuiltInOffer(b.id, 'cherry-office')).toBeNull();
    sqlite.prepare('UPDATE agent_global_skill SET is_enabled = 1 WHERE id = ?').run(offered.id);
    sqlite.prepare("UPDATE agent SET managed_remote_id = '7' WHERE id = ?").run(b.id);
    expect(await service.findBuiltInOffer(b.id, 'cherry-office')).toBeNull();
  });

  it('keeps legacy built-in packages outside user library, binding, and runtime scopes', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const internal = await install(
      { ...record('daily-agenda'), source: 'builtin', sourceUrl: null },
      [agent.id],
    );
    const user = await install(record('user-notes'), [agent.id]);

    for (const scope of ['library', 'agent', 'composer'] as const) {
      const page = await service.list({ scope, agentId: agent.id, limit: 1 });
      expect(page.items.map(({ skill }) => skill.id)).toEqual([user.id]);
      expect(page.nextCursor).toBeUndefined();
    }
    expect((await service.listBindings(agent.id)).items.map(({ skillId }) => skillId)).toEqual([
      user.id,
    ]);
    expect((await service.listUsableForAgent(agent.id)).map(({ skill }) => skill.id)).toEqual([
      user.id,
    ]);
    await expect(service.getById(internal.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      service.replaceBindings(agent.id, { updates: [{ skillId: internal.id, isEnabled: true }] }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const bindings = await service.replaceBindings(agent.id, { updates: [] });
    expect(bindings.items.map(({ skillId }) => skillId)).toEqual([user.id]);
    expect(await service.listStorageReferences()).toEqual(
      expect.arrayContaining([
        { folderName: internal.folderName, contentHash: internal.contentHash },
      ]),
    );
  });

  it('lets a user package replace a legacy system copy with the same folder name', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const internal = await install(
      { ...record('structured-notes'), source: 'builtin', sourceUrl: null },
      [agent.id],
    );
    expect(await service.findByFolderName('structured-notes')).toBeNull();
    const user = await install(record('structured-notes'), [agent.id]);
    expect(user.id).not.toBe(internal.id);
    expect((await service.findByFolderName('structured-notes'))?.id).toBe(user.id);
    expect((await service.listBindings(agent.id)).items.map(({ skillId }) => skillId)).toEqual([
      user.id,
    ]);
    expect(await service.listStorageReferences()).toEqual([
      { folderName: user.folderName, contentHash: user.contentHash },
    ]);
  });

  it('scopes Agent and composer reads by binding and invocation policy', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const other = await agentService.create({ name: 'Other' });
    const bound = await install(record('bound'), [agent.id]);
    const manual = await install(
      {
        ...record('manual'),
        invocation: { modelInvocable: true, userInvocable: false },
      },
      [agent.id],
    );
    const unbound = await install(record('unbound'));
    const disabled = await install(record('disabled'), [agent.id]);
    await service.replaceBindings(agent.id, {
      updates: [{ skillId: disabled.id, isEnabled: false }],
    });

    const agentScope = await service.list({ scope: 'agent', agentId: agent.id });
    expect(
      agentScope.items.map((item) => [item.skill.id, item.binding?.isEnabled ?? null]),
    ).toEqual([
      [bound.id, true],
      [disabled.id, false],
      [manual.id, true],
      [unbound.id, null],
    ]);

    const composer = await service.list({ scope: 'composer', agentId: agent.id });
    expect(composer.items.map((item) => item.skill.id)).toEqual([bound.id]);
    expect(await service.listUsableForAgent(agent.id)).toMatchObject([
      { skill: { id: bound.id } },
      { skill: { id: manual.id } },
    ]);
    expect(await service.listUsableForAgent(other.id)).toEqual([]);
  });

  it('applies binding updates in place, rejects missing Skills, and clears bindings on uninstall', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const first = await install(record('first'), [agent.id]);
    const second = await install(record('second'));
    const result = await service.replaceBindings(agent.id, {
      updates: [{ skillId: second.id, isEnabled: true }],
    });
    expect(result.items.map((item) => item.skillId).sort()).toEqual([first.id, second.id].sort());
    await service.replaceBindings(agent.id, { updates: [{ skillId: first.id, isEnabled: null }] });
    expect((await service.listBindings(agent.id)).items.map((item) => item.skillId)).toEqual([
      second.id,
    ]);
    await expect(
      service.replaceBindings(agent.id, {
        updates: [{ skillId: '00000000-0000-4000-8000-000000000009', isEnabled: true }],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await testDb.dbService.withWriteTx((tx) => service.deleteTx(tx, second.id));
    expect((await service.listBindings(agent.id)).items).toEqual([]);
    await expect(service.getById(second.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await service.findByFolderName('second')).toBeNull();
    // The folder is free again after uninstall.
    const reinstalled = await install(record('second'));
    expect(reinstalled.id).not.toBe(second.id);
    expect(reinstalled.folderName).toBe('second');
  });

  it('switches the accepted revision without changing identity or bindings', async () => {
    const agent = await agentService.create({ name: 'Writer' });
    const skill = await install(record('first'), [agent.id]);
    const updated = await testDb.dbService.withWriteTx((tx) =>
      service.updateRevisionTx(tx, skill.id, {
        ...record('first', 'Revised'),
        contentHash: 'directory-sha256:v2',
      }),
    );
    expect(updated).toMatchObject({
      id: skill.id,
      folderName: 'first',
      description: 'Revised',
      contentHash: 'directory-sha256:v2',
    });
    expect(await service.listUsableForAgent(agent.id)).toMatchObject([{ skill: { id: skill.id } }]);
    expect(await service.listStorageReferences()).toEqual([
      { folderName: 'first', contentHash: 'directory-sha256:v2' },
    ]);
  });

  it('supports Agents with non-v4 UUIDs while still rejecting non-UUID agentId values', async () => {
    const agentId = '77ccd98a-be02-527c-9a41-866f76604a76';
    sqlite
      .prepare(
        'INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(agentId, 'UUIDv5 Agent', 'z0', 1, 1);
    const skill = await install(record('brief'));

    const beforeBind = await service.list({ scope: 'agent', agentId });
    expect(beforeBind.items).toHaveLength(1);
    expect(beforeBind.items[0]?.skill.id).toBe(skill.id);
    expect(beforeBind.items[0]?.binding).toBeNull();

    const replaced = await service.replaceBindings(agentId, {
      updates: [{ skillId: skill.id, isEnabled: true }],
    });
    expect(replaced.items).toMatchObject([{ agentId, skillId: skill.id, isEnabled: true }]);

    const listedBindings = await service.listBindings(agentId);
    expect(listedBindings.items).toMatchObject([{ agentId, skillId: skill.id, isEnabled: true }]);

    const composer = await service.list({ scope: 'composer', agentId });
    expect(composer.items.map((item) => item.skill.id)).toEqual([skill.id]);

    await expect(service.list({ scope: 'agent', agentId: 'not-a-uuid' })).rejects.toThrow();
  });
});
