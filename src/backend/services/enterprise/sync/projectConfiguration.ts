import { and, eq, inArray, isNotNull, notInArray, or } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';

import type { Database } from '@/backend/data/db/DbService';
import {
  agentGlobalSkillTable,
  agentSessionTable,
  agentSkillTable,
  agentTable,
  agentToolBindingTable,
  mcpServerTable,
  monotonicUpdateTimestamp,
  userModelTable,
  userProviderTable,
  type InsertAgentRow,
  type InsertMcpServerRow,
  type InsertUserModelRow,
  type InsertUserProviderRow,
} from '@/backend/data/db/schemas';
import type { InsertAgentGlobalSkillRow } from '@/backend/data/db/schemas/agentGlobalSkill';
import { inferCustomModelReasoning } from '@/backend/data/services/ProviderRegistryService';
import { insertManyWithOrderKey } from '@/backend/data/services/utils/orderKey';
import {
  hasProjectionChanges,
  projectionInsertBatches,
} from '@/backend/data/services/utils/projectionRows';
import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';
import { MODEL_CAPABILITY, type UniqueModelId } from '@/shared/data/types/model';

import type {
  AgentSetup,
  EnterpriseConfiguration,
  ManagedMcpServer,
} from './enterpriseConfiguration';

/** A Skill package already published to storage, ready for its library row. */
export type PublishedSkill = Readonly<
  { remoteId: string } & Omit<InsertAgentGlobalSkillRow, 'id' | 'managedRemoteId' | 'isEnabled'>
>;

type ProjectionInput = Readonly<{
  configuration: EnterpriseConfiguration;
  agents: readonly AgentSetup[];
  /** Listed Agents whose setup could not be read: they and what they bind stay as installed. */
  unreadAgentIds: readonly string[];
  /** Skills whose package changed; unchanged managed Skills keep their rows. */
  publishedSkills: readonly PublishedSkill[];
}>;

/**
 * Writes one accepted configuration into the profile database. Removed providers, models, MCP
 * servers and Skills are deleted; a removed Agent is detached and becomes the user's own.
 * Returns the local ids of MCP servers whose connection must be rebuilt and the remote ids of the
 * managed Skills installed afterwards.
 */
export async function projectConfiguration(tx: Database, input: ProjectionInput) {
  const { configuration, agents } = input;
  const unread = await boundByUnreadAgents(tx, input.unreadAgentIds);
  const agentsWithRemovedBindings: { id: string }[] = [];
  const apiKeys = configuration.apiKey
    ? [{ id: 'enterprise-gateway', key: configuration.apiKey, isEnabled: true }]
    : [];

  // Providers and models: every provider in an enterprise profile belongs to the server.
  const providerIds = configuration.providerIds;
  const removedModels = or(
    notInArray(userModelTable.id, configuration.modelIds),
    notInArray(userModelTable.providerId, providerIds),
  );
  const sessionsWithRemovedModels = await tx
    .update(agentSessionTable)
    .set({ model: null, updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
    .where(
      inArray(
        agentSessionTable.model,
        tx.select({ id: userModelTable.id }).from(userModelTable).where(removedModels),
      ),
    )
    .returning({ id: agentSessionTable.id });
  const changedSessionIds = new Set(sessionsWithRemovedModels.map(({ id }) => id));
  const agentsWithRemovedModels = await tx
    .update(agentTable)
    .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
    .where(
      inArray(
        agentTable.model,
        tx.select({ id: userModelTable.id }).from(userModelTable).where(removedModels),
      ),
    )
    .returning({ id: agentTable.id });
  await tx.delete(userModelTable).where(removedModels);
  await tx.delete(userProviderTable).where(notInArray(userProviderTable.providerId, providerIds));
  const existingProviders = new Map(
    (await tx.select().from(userProviderTable)).map((row) => [row.providerId, row]),
  );
  const existingModels = new Map(
    (await tx.select().from(userModelTable)).map((row) => [row.id, row]),
  );
  const newProviders: Omit<InsertUserProviderRow, 'orderKey'>[] = [];
  for (const provider of configuration.providers) {
    const values = {
      presetProviderId: provider.presetProviderId,
      name: provider.name,
      logoKey:
        provider.providerId === provider.presetProviderId
          ? null
          : `icon:${provider.presetProviderId}`,
      endpointConfigs: provider.endpointConfigs,
      defaultChatEndpoint: provider.defaultChatEndpoint,
      apiKeys,
      authConfig: { type: 'api-key' as const },
      apiFeatures: null,
      providerSettings: null,
      isEnabled: true,
    };
    const existing = existingProviders.get(provider.providerId);
    if (!existing) {
      newProviders.push({ ...values, providerId: provider.providerId });
    } else if (hasProjectionChanges(existing, values)) {
      await tx
        .update(userProviderTable)
        .set(values)
        .where(eq(userProviderTable.providerId, provider.providerId));
    }
  }
  for (const batch of projectionInsertBatches(newProviders)) {
    await insertManyWithOrderKey(tx, userProviderTable, batch, {
      pkColumn: userProviderTable.providerId,
    });
  }
  for (const provider of configuration.providers) {
    const newModels: Omit<InsertUserModelRow, 'orderKey'>[] = [];
    for (const model of provider.models) {
      const values = {
        providerId: provider.providerId,
        modelId: model.modelId,
        presetModelId: null,
        name: model.name,
        capabilities: model.capabilities,
        capabilitiesExplicit: true,
        endpointTypes: model.endpointTypes,
        supportsStreaming: true,
        reasoning:
          inferCustomModelReasoning(model.modelId, undefined, {
            declaredReasoning: model.capabilities.includes(MODEL_CAPABILITY.REASONING),
          }) ?? null,
        pricing: model.pricing,
        isEnabled: true,
        isHidden: false,
      };
      const existing = existingModels.get(model.id);
      if (!existing) {
        newModels.push({ ...values, id: model.id });
      } else if (hasProjectionChanges(existing, values)) {
        await tx.update(userModelTable).set(values).where(eq(userModelTable.id, model.id));
      }
    }
    for (const batch of projectionInsertBatches(newModels)) {
      await insertManyWithOrderKey(tx, userModelTable, batch, {
        pkColumn: userModelTable.id,
        scope: eq(userModelTable.providerId, provider.providerId),
      });
    }
  }

  // MCP servers: global ones plus every Agent's own servers.
  const servers = new Map<string, ManagedMcpServer>();
  for (const server of [
    ...configuration.mcpServers,
    ...agents.flatMap((setup) => setup.mcpServers),
  ])
    if (!servers.has(server.remoteId)) servers.set(server.remoteId, server);
  const serverRemoteIds = new Set([
    ...configuration.mcpServerRemoteIds,
    ...agents.flatMap((setup) => setup.mcpServerRemoteIds),
    ...unread.serverRemoteIds,
  ]);
  const removedServers = await tx
    .select({ id: mcpServerTable.id })
    .from(mcpServerTable)
    .where(
      and(
        isNotNull(mcpServerTable.managedRemoteId),
        notInArray(mcpServerTable.managedRemoteId, [...serverRemoteIds]),
      ),
    );
  const changedServers = removedServers.map((server) => server.id);
  if (changedServers.length) {
    agentsWithRemovedBindings.push(
      ...(await tx
        .delete(agentToolBindingTable)
        .where(inArray(agentToolBindingTable.mcpServerId, changedServers))
        .returning({ id: agentToolBindingTable.agentId })),
    );
    await tx.delete(mcpServerTable).where(inArray(mcpServerTable.id, changedServers));
  }
  const retainedServers = await tx
    .select()
    .from(mcpServerTable)
    .where(isNotNull(mcpServerTable.managedRemoteId));
  const existingServers = new Map(retainedServers.map((row) => [row.managedRemoteId!, row]));
  const serverIds = new Map(retainedServers.map((row) => [row.managedRemoteId!, row.id]));
  const newServers: InsertMcpServerRow[] = [];
  for (const server of servers.values()) {
    const values = {
      name: server.name,
      endpointUrl: server.endpointUrl,
      headers: server.headers,
      disabledTools: server.disabledTools,
      isEnabled: server.isEnabled,
    };
    const existing = existingServers.get(server.remoteId);
    if (!existing) {
      const id = uuidv4();
      newServers.push({ ...values, id, origin: 'remote', managedRemoteId: server.remoteId });
      serverIds.set(server.remoteId, id);
    } else if (hasProjectionChanges(existing, values)) {
      await tx
        .update(mcpServerTable)
        .set({ ...values, updatedAt: monotonicUpdateTimestamp(mcpServerTable.updatedAt) })
        .where(eq(mcpServerTable.id, existing.id));
      changedServers.push(existing.id);
    }
  }
  for (const batch of projectionInsertBatches(newServers)) {
    await tx.insert(mcpServerTable).values(batch);
  }

  // Skills: changed packages replace their row; removed ones go with their bindings.
  const removedSkills = and(
    isNotNull(agentGlobalSkillTable.managedRemoteId),
    notInArray(agentGlobalSkillTable.managedRemoteId, [
      ...agents.flatMap((setup) => setup.skillRemoteIds),
      ...unread.skillRemoteIds,
    ]),
  );
  agentsWithRemovedBindings.push(
    ...(await tx
      .delete(agentSkillTable)
      .where(
        inArray(
          agentSkillTable.skillId,
          tx
            .select({ id: agentGlobalSkillTable.id })
            .from(agentGlobalSkillTable)
            .where(removedSkills),
        ),
      )
      .returning({ id: agentSkillTable.agentId })),
  );
  await tx.delete(agentGlobalSkillTable).where(removedSkills);
  await writePublishedSkills(tx, input.publishedSkills);
  const skillRows = await tx
    .select({ id: agentGlobalSkillTable.id, remoteId: agentGlobalSkillTable.managedRemoteId })
    .from(agentGlobalSkillTable)
    .where(isNotNull(agentGlobalSkillTable.managedRemoteId));
  const skillIds = new Map(skillRows.map((row) => [row.remoteId!, row.id]));

  // Agents: removed ones detach and keep their conversations as ordinary user Agents.
  const agentRemoteIds = configuration.agentIds.map(String);
  const detached = await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(
      and(
        isNotNull(agentTable.managedRemoteId),
        notInArray(agentTable.managedRemoteId, agentRemoteIds),
      ),
    );
  if (detached.length) {
    const ids = detached.map((agent) => agent.id);
    // Instructions were never shown to the user, so they do not pass to the user's copy.
    await tx
      .update(agentTable)
      .set({
        managedRemoteId: null,
        defaultModelId: null,
        allowedModelIds: null,
        instructions: '',
        updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
      })
      .where(inArray(agentTable.id, ids));
    await tx.delete(agentToolBindingTable).where(inArray(agentToolBindingTable.agentId, ids));
    await tx.delete(agentSkillTable).where(inArray(agentSkillTable.agentId, ids));
  }
  const managedAgents = await tx
    .select({
      id: agentTable.id,
      remoteId: agentTable.managedRemoteId,
      model: agentTable.model,
      defaultModelId: agentTable.defaultModelId,
    })
    .from(agentTable)
    .where(isNotNull(agentTable.managedRemoteId));
  const existingAgents = new Map(managedAgents.map((row) => [row.remoteId!, row]));
  const newAgents: Omit<InsertAgentRow, 'orderKey'>[] = [];
  const agentBindings: (Pick<AgentSetup, 'skillRemoteIds' | 'mcpServerRemoteIds'> & {
    id: string;
    replace: boolean;
  })[] = [];
  for (const { agent, remoteId, skillRemoteIds, mcpServerRemoteIds } of agents) {
    const existing = existingAgents.get(remoteId);
    if (!agent) {
      if (!existing) continue;
      // A known but unsupported Agent keeps its definition and retained authorizations.
      // Its authoritative setup can still revoke individual bindings to shared resources.
      const retainedSkillIds = skillRemoteIds.flatMap((id) => skillIds.get(id) ?? []);
      const retainedServerIds = mcpServerRemoteIds.flatMap((id) => serverIds.get(id) ?? []);
      agentsWithRemovedBindings.push(
        ...(await tx
          .delete(agentSkillTable)
          .where(
            and(
              eq(agentSkillTable.agentId, existing.id),
              notInArray(agentSkillTable.skillId, retainedSkillIds),
            ),
          )
          .returning({ id: agentSkillTable.agentId })),
      );
      agentsWithRemovedBindings.push(
        ...(await tx
          .delete(agentToolBindingTable)
          .where(
            and(
              eq(agentToolBindingTable.agentId, existing.id),
              eq(agentToolBindingTable.source, 'mcp'),
              notInArray(agentToolBindingTable.mcpServerId, retainedServerIds),
            ),
          )
          .returning({ id: agentToolBindingTable.agentId })),
      );
      continue;
    }
    const locked = {
      name: agent.name,
      instructions: agent.instructions,
      avatar: agent.avatar,
      defaultModelId: agent.defaultModelId,
      allowedModelIds: agent.allowedModelIds,
    };
    const defaultModel = agent.defaultModelId;
    const id = existing?.id ?? uuidv4();
    if (existing) {
      // Mode, approval and capability choices are the user's. So is a model picked from the pool,
      // as on the desktop (`resolveSelectedModel`): a withdrawn pick, or a previous default left
      // in place, follows the server's default.
      const current = existing.model as UniqueModelId | null;
      const previousDefault = existing.defaultModelId ?? defaultModel;
      const keepsModel =
        current !== null &&
        agent.allowedModelIds.includes(current) &&
        !(current === previousDefault && current !== defaultModel);
      await tx
        .update(agentTable)
        .set({
          ...locked,
          deletedAt: null,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
          ...(keepsModel ? {} : { model: defaultModel }),
        })
        .where(eq(agentTable.id, id));
      const withdrawnSelections = await tx
        .update(agentSessionTable)
        .set({ model: null, updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
        .where(
          and(
            eq(agentSessionTable.agentId, id),
            isNotNull(agentSessionTable.model),
            notInArray(agentSessionTable.model, agent.allowedModelIds),
          ),
        )
        .returning({ id: agentSessionTable.id });
      for (const session of withdrawnSelections) changedSessionIds.add(session.id);
    } else {
      newAgents.push({
        ...locked,
        id,
        model: defaultModel,
        toolApprovalMode: agent.toolApprovalMode,
        managedRemoteId: remoteId,
      });
    }
    agentBindings.push({ id, skillRemoteIds, mcpServerRemoteIds, replace: Boolean(existing) });
  }
  for (const batch of projectionInsertBatches(newAgents)) {
    await insertManyWithOrderKey(tx, agentTable, batch, { pkColumn: agentTable.id });
  }
  for (const { id, skillRemoteIds, mcpServerRemoteIds, replace } of agentBindings) {
    if (replace) await tx.delete(agentSkillTable).where(eq(agentSkillTable.agentId, id));
    const boundSkills = skillRemoteIds.flatMap((remoteId) => {
      const skillId = skillIds.get(remoteId);
      return skillId ? [{ agentId: id, skillId, isEnabled: true }] : [];
    });
    if (boundSkills.length) await tx.insert(agentSkillTable).values(boundSkills);
    if (replace)
      await tx.delete(agentToolBindingTable).where(eq(agentToolBindingTable.agentId, id));
    const boundServers = mcpServerRemoteIds.flatMap((remoteId) => {
      const mcpServerId = serverIds.get(remoteId);
      return mcpServerId ? [{ agentId: id, source: 'mcp' as const, mcpServerId }] : [];
    });
    if (boundServers.length) await tx.insert(agentToolBindingTable).values(boundServers);
  }

  if (agentsWithRemovedBindings.length) {
    await tx
      .update(agentTable)
      .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
      .where(
        inArray(
          agentTable.id,
          agentsWithRemovedBindings.map(({ id }) => id),
        ),
      );
  }
  const agentIds = await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(isNotNull(agentTable.managedRemoteId));
  return {
    changedServers,
    skillRemoteIds: [...skillIds.keys()],
    changedPaths: [
      '/providers',
      '/providers/page',
      ...providerIds.map((id) => `/providers/${id}`),
      '/models',
      mcpServerPaths.list,
      ...[...serverIds.values(), ...changedServers].map(mcpServerPaths.detail),
      '/skills',
      '/agents',
      ...(changedSessionIds.size ? ['/agent-sessions'] : []),
      ...[...changedSessionIds].map((id) => `/agent-sessions/${id}`),
      ...[
        ...agentIds,
        ...detached,
        ...agentsWithRemovedModels,
        ...agentsWithRemovedBindings,
      ].flatMap(({ id }) => [`/agents/${id}`, `/agents/${id}/skills`]),
    ],
  };
}

/** The resource snapshot already committed; only publish packages and their affected bindings. */
export async function projectPublishedSkills(
  tx: Database,
  input: Pick<ProjectionInput, 'agents' | 'publishedSkills'>,
): Promise<string[]> {
  const skillIds = await writePublishedSkills(tx, input.publishedSkills);
  const bindings = await tx
    .select({ agentId: agentSkillTable.agentId })
    .from(agentSkillTable)
    .where(inArray(agentSkillTable.skillId, [...skillIds.values()]));
  const affectedAgentIds = new Set(bindings.map(({ agentId }) => agentId));

  const targets = input.agents.flatMap((setup) => {
    if (!setup.agent) return [];
    const boundSkillIds = setup.skillRemoteIds.flatMap((id) => skillIds.get(id) ?? []);
    return boundSkillIds.length ? [{ remoteId: setup.remoteId, boundSkillIds }] : [];
  });
  const targetRemoteIds = [...new Set(targets.map(({ remoteId }) => remoteId))];
  const managedAgents = targetRemoteIds.length
    ? await tx
        .select({ id: agentTable.id, remoteId: agentTable.managedRemoteId })
        .from(agentTable)
        .where(inArray(agentTable.managedRemoteId, targetRemoteIds))
    : [];
  const agentIds = new Map(managedAgents.map(({ remoteId, id }) => [remoteId, id]));
  for (const { remoteId, boundSkillIds } of targets) {
    const agentId = agentIds.get(remoteId);
    if (!agentId) continue;
    await tx
      .insert(agentSkillTable)
      .values(boundSkillIds.map((skillId) => ({ agentId, skillId, isEnabled: true })))
      .onConflictDoUpdate({
        target: [agentSkillTable.agentId, agentSkillTable.skillId],
        set: { isEnabled: true },
      });
    await tx
      .update(agentTable)
      .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
      .where(eq(agentTable.id, agentId));
    affectedAgentIds.add(agentId);
  }

  return [
    '/skills',
    ...(affectedAgentIds.size ? ['/agents'] : []),
    ...[...affectedAgentIds].flatMap((id) => [`/agents/${id}`, `/agents/${id}/skills`]),
  ];
}

async function writePublishedSkills(tx: Database, skills: readonly PublishedSkill[]) {
  const skillIds = new Map<string, string>();
  for (const { remoteId, ...skill } of skills) {
    const [row] = await tx
      .insert(agentGlobalSkillTable)
      .values({ ...skill, id: uuidv4(), managedRemoteId: remoteId, isEnabled: true })
      .onConflictDoUpdate({
        target: agentGlobalSkillTable.managedRemoteId,
        set: { ...skill, updatedAt: monotonicUpdateTimestamp(agentGlobalSkillTable.updatedAt) },
      })
      .returning({ id: agentGlobalSkillTable.id });
    skillIds.set(remoteId, row!.id);
  }
  return skillIds;
}

/** Managed resources an unread Agent binds. Its setup is unknown, so they are not withdrawn. */
async function boundByUnreadAgents(tx: Database, remoteIds: readonly string[]) {
  if (!remoteIds.length) return { serverRemoteIds: [], skillRemoteIds: [] };
  const agentIds = tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(inArray(agentTable.managedRemoteId, [...remoteIds]));
  const servers = await tx
    .select({ remoteId: mcpServerTable.managedRemoteId })
    .from(agentToolBindingTable)
    .innerJoin(mcpServerTable, eq(mcpServerTable.id, agentToolBindingTable.mcpServerId))
    .where(inArray(agentToolBindingTable.agentId, agentIds));
  const skills = await tx
    .select({ remoteId: agentGlobalSkillTable.managedRemoteId })
    .from(agentSkillTable)
    .innerJoin(agentGlobalSkillTable, eq(agentGlobalSkillTable.id, agentSkillTable.skillId))
    .where(inArray(agentSkillTable.agentId, agentIds));
  return {
    serverRemoteIds: servers.flatMap(({ remoteId }) => remoteId ?? []),
    skillRemoteIds: skills.flatMap(({ remoteId }) => remoteId ?? []),
  };
}
