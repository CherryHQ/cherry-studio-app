import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { eq } from 'drizzle-orm';

import {
  agentGlobalSkillTable,
  agentSessionTable,
  agentSkillTable,
  agentTable,
  agentToolBindingTable,
  mcpServerTable,
  userModelTable,
  userProviderTable,
} from '@/backend/data/db/schemas';
import { createTestDb, type TestDb } from '@/backend/data/services/__tests__/_testDb';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import type { UniqueModelId } from '@/shared/data/types/model';

import { type AgentSetup, type ManagedAgent, parseConfiguration } from '../enterpriseConfiguration';
import {
  type PublishedSkill,
  projectConfiguration,
  projectPublishedSkills,
} from '../projectConfiguration';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const raw = {
  serverUniqueId: 'server-1',
  apiKey: 'gateway-key',
  agents: [{ id: 1 }],
  providers: [
    { provider_id: 'openai', type: 'openai', name: 'OpenAI', apiHost: 'https://gw.example.com' },
    { provider_id: 'claude', type: 'anthropic', name: 'Claude', apiHost: 'https://gw.example.com' },
  ],
  models: [
    { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai' },
    { id: 'sonnet', name: 'Sonnet', provider: 'claude' },
  ],
  mcpServers: [
    { id: 'search', name: 'Search', type: 'streamableHttp', baseUrl: 'https://mcp.example.com' },
  ],
};

const GPT = 'openai::gpt-4o@openai' as UniqueModelId;
const SONNET = 'claude::sonnet@claude' as UniqueModelId;

const agent = (
  remoteId: string,
  models: UniqueModelId[] = [GPT],
): AgentSetup & { agent: ManagedAgent } => ({
  remoteId,
  skillRemoteIds: [],
  mcpServerRemoteIds: ['search'],
  agent: {
    name: `Agent ${remoteId}`,
    instructions: 'Hidden prompt',
    avatar: null,
    defaultModelId: models[0]!,
    allowedModelIds: [...models].sort(),
    toolApprovalMode: 'default',
  },
  skills: [],
  mcpServers: [],
});

const researchSkill: PublishedSkill = {
  remoteId: '7',
  name: 'research',
  description: null,
  folderName: 'research',
  source: 'marketplace',
  sourceUrl: null,
  author: null,
  version: null,
  tags: [],
  contentHash: 'directory-sha256:abc',
  manifest: [],
  profile: { declaredTools: [] },
  invocation: { modelInvocable: true, userInvocable: true },
};

describe('projectConfiguration', () => {
  let db: TestDb;

  beforeEach(() => {
    installProviderRegistryTestSnapshot();
    db = createTestDb(new DatabaseSync(':memory:'));
  });

  afterEach(() => db.sqlite.close());

  const project = (
    input: unknown,
    agents: AgentSetup[],
    publishedSkills: PublishedSkill[] = [],
    unreadAgentIds: string[] = [],
  ) =>
    db.dbService.withWriteTx((tx) =>
      projectConfiguration(tx, {
        configuration: parseConfiguration(input, []),
        agents,
        unreadAgentIds,
        publishedSkills,
      }),
    );

  it('writes the gateway key into every provider and binds Agents to managed servers', async () => {
    await project(raw, [agent('1')]);
    const providers = await db.database.select().from(userProviderTable);
    expect(providers.map((provider) => provider.apiKeys?.[0]?.key)).toEqual([
      'gateway-key',
      'gateway-key',
    ]);
    const [server] = await db.database.select().from(mcpServerTable);
    expect(server).toMatchObject({
      managedRemoteId: 'search',
      endpointUrl: 'https://mcp.example.com/',
    });
    const bindings = await db.database.select().from(agentToolBindingTable);
    expect(bindings).toEqual([expect.objectContaining({ mcpServerId: server!.id })]);
  });

  it('batches managed resources by scope and skips unchanged provider, model, and MCP rows', async () => {
    const snapshot = {
      ...raw,
      agents: [{ id: 1 }, { id: 2 }],
      models: [
        ...raw.models,
        ...Array.from({ length: 31 }, (_, index) => ({
          id: index === 0 ? 'o3' : `openai-${index}`,
          name: `OpenAI ${index}`,
          provider: 'openai',
        })),
        { id: 'haiku', name: 'Haiku', provider: 'claude' },
      ],
      mcpServers: [
        ...raw.mcpServers,
        { id: 'docs', name: 'Docs', type: 'streamableHttp', baseUrl: 'https://docs.example.com' },
      ],
    };
    const agents = [agent('1', [GPT]), { ...agent('2', [SONNET]), mcpServerRemoteIds: ['docs'] }];
    const insert = jest.spyOn(db.database, 'insert');
    const update = jest.spyOn(db.database, 'update');
    await project(snapshot, agents);
    expect(insert.mock.calls.filter(([table]) => table === userProviderTable)).toHaveLength(1);
    expect(insert.mock.calls.filter(([table]) => table === userModelTable)).toHaveLength(3);
    expect(insert.mock.calls.filter(([table]) => table === mcpServerTable)).toHaveLength(1);
    expect(insert.mock.calls.filter(([table]) => table === agentTable)).toHaveLength(1);
    expect(
      await db.database
        .select()
        .from(userModelTable)
        .where(eq(userModelTable.providerId, 'openai')),
    ).toHaveLength(32);
    expect(
      await db.database
        .select()
        .from(userModelTable)
        .where(eq(userModelTable.providerId, 'claude')),
    ).toHaveLength(2);
    expect(await db.database.select().from(agentToolBindingTable)).toHaveLength(2);
    insert.mockClear();
    update.mockClear();

    await expect(project(snapshot, agents)).resolves.toMatchObject({ changedServers: [] });
    const resourceTables = new Set<object>([userProviderTable, userModelTable, mcpServerTable]);
    expect(update.mock.calls.filter(([table]) => resourceTables.has(table))).toEqual([]);
    expect(
      insert.mock.calls.filter(([table]) => table === agentTable || resourceTables.has(table)),
    ).toEqual([]);

    const changed = {
      ...snapshot,
      providers: snapshot.providers.map((provider) =>
        provider.provider_id === 'openai' ? { ...provider, name: 'OpenAI updated' } : provider,
      ),
      models: snapshot.models.map((model) =>
        model.id === 'haiku' ? { ...model, name: 'Haiku updated' } : model,
      ),
      mcpServers: snapshot.mcpServers.map((server) =>
        server.id === 'docs' ? { ...server, name: 'Docs updated' } : server,
      ),
    };
    update.mockClear();
    const result = await project(changed, agents);
    expect(update.mock.calls.filter(([table]) => resourceTables.has(table))).toEqual([
      [userProviderTable],
      [userModelTable],
      [mcpServerTable],
    ]);
    const [docs] = await db.database
      .select()
      .from(mcpServerTable)
      .where(eq(mcpServerTable.managedRemoteId, 'docs'));
    expect(docs).toMatchObject({ name: 'Docs updated' });
    expect(result.changedServers).toEqual([docs!.id]);
  });

  it('skips the Agent query when no supported Agent binds a published Skill', async () => {
    const unrelated = { ...agent('1'), skillRemoteIds: ['99'] };
    await project(raw, [unrelated]);
    const prepare = jest.spyOn(db.sqlite, 'prepare');
    const paths = await db.dbService.withWriteTx((tx) =>
      projectPublishedSkills(tx, { agents: [unrelated], publishedSkills: [researchSkill] }),
    );
    expect(prepare.mock.calls.map(([sql]) => sql)).not.toContainEqual(
      expect.stringContaining('from "agent"'),
    );
    expect(paths).toEqual(['/skills']);
  });

  it('only queries and binds supported Agents that use published Skills', async () => {
    const supported = { ...agent('1'), skillRemoteIds: ['7'] };
    const unsupported = { ...agent('2'), skillRemoteIds: ['7'] };
    await project({ ...raw, agents: [{ id: 1 }, { id: 2 }] }, [supported, unsupported]);
    await db.database
      .update(agentTable)
      .set({ toolApprovalMode: 'auto' })
      .where(eq(agentTable.managedRemoteId, '1'));
    const before = await db.database.select().from(agentTable);
    const prepare = jest.spyOn(db.sqlite, 'prepare');
    const paths = await db.dbService.withWriteTx((tx) =>
      projectPublishedSkills(tx, {
        agents: [supported, { ...unsupported, agent: null }],
        publishedSkills: [researchSkill],
      }),
    );
    expect(
      prepare.mock.calls.map(([sql]) => sql).filter((sql) => sql.includes('from "agent"')),
    ).toEqual([expect.stringMatching(/where "agent"\."managed_remote_id" in \(\?\)$/)]);
    const [skill] = await db.database.select().from(agentGlobalSkillTable);
    const first = before.find(({ managedRemoteId }) => managedRemoteId === '1');
    expect(await db.database.select().from(agentSkillTable)).toEqual([
      expect.objectContaining({ agentId: first!.id, skillId: skill!.id, isEnabled: true }),
    ]);
    const after = await db.database.select().from(agentTable);
    expect(after.map(({ updatedAt: _updatedAt, ...row }) => row)).toEqual(
      before.map(({ updatedAt: _updatedAt, ...row }) => row),
    );
    expect(paths).toEqual([
      '/skills',
      '/agents',
      `/agents/${first!.id}`,
      `/agents/${first!.id}/skills`,
    ]);

    await db.database.update(agentGlobalSkillTable).set({ isEnabled: false });
    await db.dbService.withWriteTx((tx) =>
      projectPublishedSkills(tx, {
        agents: [supported],
        publishedSkills: [{ ...researchSkill, contentHash: 'directory-sha256:def' }],
      }),
    );
    const [updated] = await db.database.select().from(agentGlobalSkillTable);
    expect(updated).toMatchObject({
      id: skill!.id,
      isEnabled: false,
      contentHash: 'directory-sha256:def',
    });
    expect(await db.database.select().from(agentSkillTable)).toHaveLength(1);
  });

  it('keeps the user’s choices on a managed Agent across syncs', async () => {
    await project(raw, [agent('1', [GPT, SONNET])]);
    await db.database
      .update(agentTable)
      .set({ model: SONNET, toolApprovalMode: 'auto' })
      .where(eq(agentTable.managedRemoteId, '1'));
    const renamed = agent('1', [GPT, SONNET]);
    await project(raw, [{ ...renamed, agent: { ...renamed.agent, name: 'Renamed' } }]);
    const [row] = await db.database.select().from(agentTable);
    expect(row).toMatchObject({
      name: 'Renamed',
      model: SONNET,
      defaultModelId: GPT,
      allowedModelIds: [SONNET, GPT],
      toolApprovalMode: 'auto',
    });
  });

  it('moves a managed Agent to the server default as the desktop does', async () => {
    const modelOf = async () => (await db.database.select().from(agentTable))[0]!.model;
    await project(raw, [agent('1', [GPT, SONNET])]);
    expect(await modelOf()).toBe(GPT);

    // A previous default left in place follows the new default.
    await project(raw, [agent('1', [SONNET, GPT])]);
    expect(await modelOf()).toBe(SONNET);

    // A pick withdrawn from the pool falls back to the default.
    await db.database.update(agentTable).set({ model: GPT });
    const [row] = await db.database.select({ id: agentTable.id }).from(agentTable);
    await db.database
      .insert(agentSessionTable)
      .values({ id: 'session', agentId: row!.id, model: GPT });
    const result = await project(raw, [agent('1', [SONNET])]);
    expect(await modelOf()).toBe(SONNET);
    expect(
      await db.database.select({ model: agentSessionTable.model }).from(agentSessionTable),
    ).toEqual([{ model: null }]);
    expect(result.changedPaths).toContain('/agent-sessions/session');
  });

  it('deletes removed resources and detaches a removed Agent into a user Agent', async () => {
    await project(raw, [agent('1')]);
    await project(
      {
        ...raw,
        agents: [],
        providers: [raw.providers[0]],
        models: [raw.models[0]],
        mcpServers: [],
      },
      [],
    );
    expect(
      await db.database.select({ id: userProviderTable.providerId }).from(userProviderTable),
    ).toEqual([{ id: 'openai' }]);
    expect(await db.database.select({ id: userModelTable.id }).from(userModelTable)).toEqual([
      { id: 'openai::gpt-4o@openai' },
    ]);
    expect(await db.database.select().from(mcpServerTable)).toEqual([]);
    const [detached] = await db.database.select().from(agentTable);
    expect(detached).toMatchObject({ name: 'Agent 1', managedRemoteId: null, instructions: '' });
    expect(await db.database.select().from(agentToolBindingTable)).toEqual([]);
  });
  it('keeps an Agent whose setup could not be read, with its bindings and what only it binds', async () => {
    const initial = agent('1');
    initial.skillRemoteIds.push('7');
    initial.mcpServerRemoteIds.push('docs');
    initial.mcpServers.push({
      remoteId: 'docs',
      name: 'Docs',
      endpointUrl: 'https://docs.example.com/',
      headers: {},
      disabledTools: [],
      isEnabled: true,
    });
    const other = { id: 'other', name: 'Other', type: 'http', baseUrl: 'https://o.example.com' };
    await project({ ...raw, mcpServers: [...raw.mcpServers, other] }, [initial], [researchSkill]);
    const agents = await db.database.select().from(agentTable);
    const skillBindings = await db.database.select().from(agentSkillTable);
    const toolBindings = await db.database.select().from(agentToolBindingTable);

    const result = await project({ ...raw, mcpServers: [] }, [], [], ['1']);
    expect(await db.database.select().from(agentTable)).toEqual(agents);
    expect(await db.database.select().from(agentSkillTable)).toEqual(skillBindings);
    expect(await db.database.select().from(agentToolBindingTable)).toEqual(toolBindings);
    const servers = await db.database
      .select({ remoteId: mcpServerTable.managedRemoteId })
      .from(mcpServerTable);
    expect(servers.map(({ remoteId }) => remoteId).sort()).toEqual(['docs', 'search']);
    expect(result.skillRemoteIds).toEqual(['7']);
  });

  it('preserves unsupported identities and conversations while removing truly withdrawn resources', async () => {
    const initial = agent('1');
    initial.skillRemoteIds.push('7');
    await project(raw, [initial], [researchSkill]);
    const [original] = await db.database.select().from(agentTable);
    await db.database
      .insert(agentSessionTable)
      .values({ agentId: original!.id, name: 'Existing history' });
    const [originalServer] = await db.database.select().from(mcpServerTable);
    const [originalSkill] = await db.database.select().from(agentGlobalSkillTable);

    const unsupported = {
      ...raw,
      providers: [{ ...raw.providers[0], type: 'desktop-only' }],
      models: [raw.models[0]],
      mcpServers: [{ ...raw.mcpServers[0], type: 'stdio' }],
    };
    await project(unsupported, [{ ...initial, agent: null, skills: [], mcpServers: [] }]);
    expect(await db.database.select().from(agentTable)).toEqual([original]);
    expect(await db.database.select().from(mcpServerTable)).toEqual([originalServer]);
    expect(await db.database.select().from(agentGlobalSkillTable)).toEqual([originalSkill]);
    expect(await db.database.select().from(agentSkillTable)).toEqual([
      expect.objectContaining({ agentId: original!.id, skillId: originalSkill!.id }),
    ]);
    expect(await db.database.select().from(agentToolBindingTable)).toEqual([
      expect.objectContaining({ agentId: original!.id, mcpServerId: originalServer!.id }),
    ]);
    expect(
      await db.database.select({ id: userProviderTable.providerId }).from(userProviderTable),
    ).toEqual([{ id: 'openai' }]);
    expect(await db.database.select({ id: userModelTable.id }).from(userModelTable)).toEqual([
      { id: 'openai::gpt-4o@openai' },
    ]);

    await project(raw, [initial]);
    expect(await db.database.select().from(agentTable)).toEqual([
      expect.objectContaining({
        id: original!.id,
        managedRemoteId: '1',
        instructions: 'Hidden prompt',
      }),
    ]);
    expect(await db.database.select().from(agentSessionTable)).toEqual([
      expect.objectContaining({ agentId: original!.id, name: 'Existing history' }),
    ]);

    // Revoking only one Agent's access must not be hidden by its unsupported model.
    const other = agent('2');
    other.skillRemoteIds.push('7');
    const shared = { ...raw, agents: [{ id: 1 }, { id: 2 }] };
    await project(shared, [initial, other]);
    const [beforeWithdrawal] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, original!.id));
    const [otherRow] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.managedRemoteId, '2'));
    const result = await project(shared, [
      { ...initial, agent: null, skillRemoteIds: [], mcpServerRemoteIds: [] },
      other,
    ]);
    const [afterWithdrawal] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, original!.id));
    expect(afterWithdrawal).toEqual({ ...beforeWithdrawal, updatedAt: expect.any(Number) });
    expect(afterWithdrawal!.updatedAt).toBeGreaterThan(beforeWithdrawal!.updatedAt);
    expect(result.changedPaths).toContain(`/agents/${original!.id}`);
    expect(await db.database.select().from(mcpServerTable)).toEqual([originalServer]);
    expect(await db.database.select().from(agentGlobalSkillTable)).toEqual([originalSkill]);
    expect(await db.database.select().from(agentToolBindingTable)).toEqual([
      expect.objectContaining({ agentId: otherRow!.id, mcpServerId: originalServer!.id }),
    ]);
    expect(await db.database.select().from(agentSkillTable)).toEqual([
      expect.objectContaining({ agentId: otherRow!.id, skillId: originalSkill!.id }),
    ]);
    expect(await db.database.select().from(agentSessionTable)).toEqual([
      expect.objectContaining({ agentId: original!.id, name: 'Existing history' }),
    ]);

    // Detaching an Agent revokes its organization bindings even while others keep using them.
    await project(shared, [initial, other]);
    const remaining = { ...raw, agents: [{ id: 2 }] };
    await project(remaining, [other]);
    expect(await db.database.select().from(agentSkillTable)).toEqual([
      expect.objectContaining({ agentId: otherRow!.id, skillId: originalSkill!.id }),
    ]);
    expect(await db.database.select().from(agentToolBindingTable)).toEqual([
      expect.objectContaining({ agentId: otherRow!.id, mcpServerId: originalServer!.id }),
    ]);
    expect(await db.database.select().from(agentGlobalSkillTable)).toEqual([originalSkill]);
    expect(await db.database.select().from(mcpServerTable)).toEqual([originalServer]);

    // A global withdrawal also advances the version before the FK cascade can hide the binding.
    const [beforeGlobalWithdrawal] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, otherRow!.id));
    await project({ ...remaining, mcpServers: [] }, [
      { ...other, agent: null, skillRemoteIds: [], mcpServerRemoteIds: [] },
    ]);
    const [afterGlobalWithdrawal] = await db.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, otherRow!.id));
    expect(afterGlobalWithdrawal!.updatedAt).toBeGreaterThan(beforeGlobalWithdrawal!.updatedAt);

    await project({ ...raw, agents: [], mcpServers: [] }, []);
    expect(await db.database.select().from(agentGlobalSkillTable)).toEqual([]);
    expect(await db.database.select().from(mcpServerTable)).toEqual([]);
    expect(
      await db.database.select().from(agentTable).where(eq(agentTable.id, original!.id)),
    ).toEqual([
      expect.objectContaining({ id: original!.id, managedRemoteId: null, instructions: '' }),
    ]);
  });

  it('advances Agent and MCP row versions even within one wall-clock millisecond', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      await project(raw, [agent('1')]);
      const [beforeAgent] = await db.database.select().from(agentTable);
      const [beforeServer] = await db.database.select().from(mcpServerTable);
      await project({ ...raw, mcpServers: [{ ...raw.mcpServers[0], name: 'Changed' }] }, [
        agent('1'),
      ]);
      const [afterAgent] = await db.database.select().from(agentTable);
      const [afterServer] = await db.database.select().from(mcpServerTable);
      expect(afterAgent!.updatedAt).toBeGreaterThan(beforeAgent!.updatedAt);
      expect(afterServer!.updatedAt).toBeGreaterThan(beforeServer!.updatedAt);
    } finally {
      clock.mockRestore();
    }
  });
});
