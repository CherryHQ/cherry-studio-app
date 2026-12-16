import { and, asc, desc, eq, inArray, isNull, ne, type SQL, sql } from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  type AgentRow,
  agentSessionMessageTable,
  agentSessionTable,
  agentTable,
  appStateTable,
  LOCAL_AGENT_SEEDED_KEY,
  monotonicUpdateTimestamp,
  userModelTable,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { CLOUD_PROVIDER_ID, isCloudModelDefinitelyUnavailable } from '@/shared/contracts/cloud';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  type CreateAgentDto,
  type DeleteAgentResult,
  type ListAgentsQueryParams,
  ListAgentsQuerySchema,
  type UpdateAgentDto,
} from '@/shared/data/api/schemas/agents';
import type { OrderRequest } from '@/shared/data/api/schemas/endpointHelpers';
import { type AgentSkillUpdate, ReplaceAgentSkillsSchema } from '@/shared/data/api/schemas/skills';
import type { OffsetPaginationResponse } from '@/shared/data/api/types';
import { agentPolicy } from '@/shared/data/managedPolicy';
import {
  type Agent,
  CHERRY_AGENT_AVATAR,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
} from '@/shared/data/types/agent';
import type { UniqueModelId } from '@/shared/data/types/model';
import { deepEqual } from '@/shared/utils/deepEqual';

import { agentGlobalSkillService } from './AgentGlobalSkillService';
import { assertAgentUpdate, denyUnless, guardMethods } from './managedResources';
import { modelService } from './ModelService';
import { requireActiveFolder } from './utils/fileLibraryRows';
import { applyMoves, insertWithOrderKey } from './utils/orderKey';
import { timestampToISO } from './utils/rowMappers';

type TxLike = any;

/**
 * `avatarUri` is left null here on purpose: resolving it needs the avatar
 * directory, which lives under `backend/services` and is out of this layer's
 * reach. The Data API fills it in before a record leaves the boundary.
 */
function rowToAgent(row: AgentRow, modelName: null | string = null): Agent {
  return {
    avatar: row.avatar,
    avatarUri: null,
    createdAt: timestampToISO(row.createdAt),
    defaultSshProfileId: row.defaultSshProfileId,
    defaultWorkspaceFolderId: row.defaultWorkspaceFolderId,
    // Old switch values stay in storage but no longer constrain task-driven tools.
    disabledCapabilities: [],
    id: row.id,
    instructions: row.instructions,
    isManaged: row.managedRemoteId !== null,
    ...(row.managedRemoteId !== null && {
      allowedModelIds: (row.allowedModelIds ?? []) as UniqueModelId[],
    }),
    mode: row.mode,
    model: row.model as UniqueModelId | null,
    modelName,
    name: row.name,
    orderKey: row.orderKey,
    toolApprovalMode: row.toolApprovalMode,
    updatedAt: timestampToISO(row.updatedAt),
  };
}

export class AgentService {
  constructor(
    private readonly hostDbService?: DbService,
    private readonly hostPreferenceService?: PreferenceService,
  ) {}

  /**
   * Ordinary singleton calls resolve the current host. Long-lived imports may capture their
   * originating services so cancellation cleanup cannot write into a replacement generation.
   */
  private get dbService() {
    return this.hostDbService ?? application.get('DbService');
  }

  private get preferenceService() {
    return this.hostPreferenceService ?? application.get('PreferenceService');
  }

  async getById(id: string, options: { includeDeleted?: boolean } = {}): Promise<Agent> {
    const conditions: SQL[] = [eq(agentTable.id, id)];
    if (!options.includeDeleted) {
      conditions.push(isNull(agentTable.deletedAt));
    }

    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(agentTable)
        .where(and(...conditions))
        .limit(1),
    );

    if (!row) {
      throw DataApiErrorFactory.notFound('Agent', id);
    }

    return rowToAgent(row, await this.getModelName(row.model));
  }

  get(id: string): Promise<Agent> {
    return this.getById(id);
  }

  async getDefaultSshProfileId(id: string): Promise<string | null> {
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select({ profileId: agentTable.defaultSshProfileId })
        .from(agentTable)
        .where(
          and(eq(agentTable.id, id), eq(agentTable.mode, 'standard'), isNull(agentTable.deletedAt)),
        )
        .limit(1),
    );
    return row?.profileId ?? null;
  }

  async clearDefaultSshProfile(id: string, profileId: string): Promise<boolean> {
    const [updated] = await this.dbService.withWriteTx((tx) =>
      tx
        .update(agentTable)
        .set({
          defaultSshProfileId: null,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(
          and(
            eq(agentTable.id, id),
            isNull(agentTable.deletedAt),
            eq(agentTable.defaultSshProfileId, profileId),
          ),
        )
        .returning({ id: agentTable.id }),
    );
    if (updated) publishDataApiChanges(['/agents', `/agents/${id}`]);
    return Boolean(updated);
  }

  async clearDefaultSshProfiles(profileId: string): Promise<number> {
    const updated = await this.dbService.withWriteTx((tx) =>
      tx
        .update(agentTable)
        .set({
          defaultSshProfileId: null,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(and(isNull(agentTable.deletedAt), eq(agentTable.defaultSshProfileId, profileId)))
        .returning({ id: agentTable.id }),
    );
    if (updated.length) {
      publishDataApiChanges(['/agents', ...updated.map(({ id }) => `/agents/${id}`)]);
    }
    return updated.length;
  }

  async list(params: ListAgentsQueryParams = {}): Promise<OffsetPaginationResponse<Agent>> {
    const query = ListAgentsQuerySchema.parse(params);
    const offset = (query.page - 1) * query.limit;
    const conditions: SQL[] = [isNull(agentTable.deletedAt)];

    if (query.id !== undefined) {
      conditions.push(eq(agentTable.id, query.id));
    }

    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(sql`${agentTable.name} LIKE ${pattern} ESCAPE '\\'`);
    }

    const whereClause = and(...conditions);
    const sortBy = query.sortBy ?? 'orderKey';
    const sortOrder =
      query.sortOrder ?? (sortBy === 'orderKey' || sortBy === 'name' ? 'asc' : 'desc');
    const orderFn = sortOrder === 'asc' ? asc : desc;
    const sortColumn = {
      createdAt: agentTable.createdAt,
      name: agentTable.name,
      orderKey: agentTable.orderKey,
      updatedAt: agentTable.updatedAt,
    }[sortBy];
    const orderByClauses =
      sortBy === 'updatedAt'
        ? [orderFn(sortColumn), asc(agentTable.id)]
        : [orderFn(sortColumn), asc(agentTable.createdAt)];
    const [rows, countRows] = await this.dbService.withReadDb((db) =>
      Promise.all([
        db
          .select()
          .from(agentTable)
          .where(whereClause)
          .orderBy(...orderByClauses)
          .limit(query.limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(agentTable)
          .where(whereClause),
      ]),
    );

    const modelNames = await modelService.getNamesByUniqueIds(rows.map((row) => row.model));

    return {
      items: rows.map((row) =>
        rowToAgent(row, row.model ? (modelNames.get(row.model) ?? null) : null),
      ),
      page: query.page,
      total: Number(countRows[0]?.count ?? 0),
    };
  }

  async create(dto: CreateAgentDto): Promise<Agent> {
    this.validateName(dto.name);

    const row = await this.dbService.withWriteTx((tx) => this.createTx(tx, dto));
    publishDataApiChanges(['/agents', `/agents/${row.id}`]);

    return rowToAgent(row, await this.getModelName(row.model));
  }

  /** Includes deleted/purged local Agents so startup honors a user's decision to remove one. */
  async hasLocalAgent(): Promise<boolean> {
    return this.dbService.withReadDb((db) => this.hasLocalAgentTx(db));
  }

  private async hasLocalAgentTx(db: Database): Promise<boolean> {
    const [existing] = await db
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(isNull(agentTable.managedRemoteId))
      .limit(1);
    if (existing !== undefined) return true;
    const [seeded] = await db
      .select({ key: appStateTable.key })
      .from(appStateTable)
      .where(eq(appStateTable.key, LOCAL_AGENT_SEEDED_KEY))
      .limit(1);
    return seeded !== undefined;
  }

  /**
   * Seeds the profile's own Agent without recreating one the user deleted. Organization-managed
   * Agents are not the user's, so they never replace it.
   */
  async createInitialAgent(dto: CreateAgentDto): Promise<Agent | null> {
    this.validateName(dto.name);
    if (await this.hasLocalAgent()) return null;

    const row = await this.dbService.withWriteTx(async (tx) => {
      if (await this.hasLocalAgentTx(tx)) return null;
      return this.createTx(tx, { ...dto, avatar: CHERRY_AGENT_AVATAR });
    });

    if (!row) return null;
    publishDataApiChanges(['/agents', `/agents/${row.id}`]);
    return rowToAgent(row, await this.getModelName(row.model));
  }

  listSkillBindings(id: string) {
    return agentGlobalSkillService.listBindings(id);
  }

  async update(
    id: string,
    dto: UpdateAgentDto,
    options: { expectedUpdatedAt?: string; skillUpdates?: readonly AgentSkillUpdate[] } = {},
  ): Promise<Agent> {
    const skillUpdates =
      options.skillUpdates === undefined
        ? undefined
        : ReplaceAgentSkillsSchema.parse({ updates: options.skillUpdates }).updates;
    const expectedTimestamp =
      options.expectedUpdatedAt === undefined ? undefined : Date.parse(options.expectedUpdatedAt);
    if (expectedTimestamp !== undefined && !Number.isFinite(expectedTimestamp)) {
      throw DataApiErrorFactory.validation({ expectedUpdatedAt: ['Invalid Agent version'] });
    }
    if (dto.name !== undefined) {
      this.validateName(dto.name);
    }

    const { row, changed } = await this.dbService.withWriteTx(async (tx) => {
      const [current] = await tx
        .select()
        .from(agentTable)
        .where(and(eq(agentTable.id, id), isNull(agentTable.deletedAt)))
        .limit(1);
      if (!current) throw DataApiErrorFactory.notFound('Agent', id);
      if (expectedTimestamp !== undefined && current.updatedAt !== expectedTimestamp) {
        throw DataApiErrorFactory.conflict(
          'The Agent changed since it was read. Read it again before editing.',
        );
      }

      // Editors resubmit whole forms. Compare and authorize against the same row we write.
      const updates = Object.fromEntries(
        Object.entries(dto).filter(
          ([field, value]) =>
            value !== undefined && !deepEqual(value, current[field as keyof AgentRow]),
        ),
      ) as Partial<typeof agentTable.$inferInsert>;
      assertAgentUpdate(current, {
        ...updates,
        ...(skillUpdates?.length ? { skills: skillUpdates } : {}),
      });
      if (Object.keys(updates).length === 0 && !skillUpdates?.length) {
        return { row: current, changed: false };
      }

      if (updates.model && !(await this.modelExistsTx(tx, updates.model))) {
        throw DataApiErrorFactory.validation(
          { model: [`Model '${updates.model}' is not registered in user_model`] },
          `Agent model '${updates.model}' is not registered - add the model first or pass null`,
        );
      }

      if (updates.defaultWorkspaceFolderId != null)
        await requireActiveFolder(tx, updates.defaultWorkspaceFolderId);

      const [updated] = await tx
        .update(agentTable)
        .set({
          ...updates,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(
          and(
            eq(agentTable.id, id),
            isNull(agentTable.deletedAt),
            expectedTimestamp === undefined
              ? undefined
              : eq(agentTable.updatedAt, expectedTimestamp),
          ),
        )
        .returning();
      if (!updated) {
        if (expectedTimestamp !== undefined) {
          throw DataApiErrorFactory.conflict(
            'The Agent changed or was deleted while saving. Read it again before editing.',
          );
        }
        throw DataApiErrorFactory.notFound('Agent', id);
      }
      if (skillUpdates?.length) {
        await agentGlobalSkillService.applyBindingUpdatesTx(tx, id, skillUpdates);
      }
      return { row: updated as AgentRow, changed: true };
    });

    if (changed) {
      publishDataApiChanges([
        '/agents',
        `/agents/${id}`,
        ...(skillUpdates?.length ? ['/skills', `/agents/${id}/skills`] : []),
      ]);
    }

    return rowToAgent(row, await this.getModelName(row.model));
  }

  /**
   * The column half of the avatar workflow — the file half lives in
   * `agentAvatarStorage`, which calls this between storing the new image and
   * dropping the old one. Kept off `update()` because the CRUD DTOs
   * deliberately refuse managed file references: a caller must not be able to
   * point the column at an arbitrary string.
   */
  async setAvatar(
    id: string,
    avatar: string,
    options: { expectedUpdatedAt?: string } = {},
  ): Promise<Agent> {
    const expectedTimestamp =
      options.expectedUpdatedAt === undefined ? undefined : Date.parse(options.expectedUpdatedAt);
    if (expectedTimestamp !== undefined && !Number.isFinite(expectedTimestamp))
      throw DataApiErrorFactory.validation({ expectedUpdatedAt: ['Invalid Agent version'] });
    const row = await this.dbService.withWriteTx(async (tx) => {
      const [updated] = await tx
        .update(agentTable)
        .set({
          avatar,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(
          and(
            eq(agentTable.id, id),
            isNull(agentTable.deletedAt),
            expectedTimestamp === undefined
              ? undefined
              : eq(agentTable.updatedAt, expectedTimestamp),
          ),
        )
        .returning();
      if (!updated) {
        if (expectedTimestamp !== undefined)
          throw DataApiErrorFactory.conflict(
            'The Agent changed while saving its avatar. Read it again.',
          );
        throw DataApiErrorFactory.notFound('Agent', id);
      }
      return updated as AgentRow;
    });

    publishDataApiChanges(['/agents', `/agents/${id}`]);
    return rowToAgent(row, await this.getModelName(row.model));
  }

  /**
   * Moves an Agent and all of its active Sessions to the 30-day trash together.
   * Earlier independently trashed Sessions keep their own deletion timestamp and
   * stay independent trash items.
   */
  async trash(id: string): Promise<{ deleted: true; trashedSessionIds: string[] }> {
    const trashedSessionIds = await this.dbService.withWriteTx(async (tx) => {
      const deletedAt = Date.now();
      const [row] = await tx
        .update(agentTable)
        .set({
          deletedAt,
          purgedAt: null,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(and(eq(agentTable.id, id), isNull(agentTable.deletedAt)))
        .returning({ id: agentTable.id });
      if (!row) return null;

      const activeSessions = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.agentId, id), isNull(agentSessionTable.deletedAt)));
      const sessionIds = activeSessions.map((session) => session.id);
      if (sessionIds.length) {
        const activeSessionSubquery = tx
          .select({ id: agentSessionTable.id })
          .from(agentSessionTable)
          .where(and(eq(agentSessionTable.agentId, id), isNull(agentSessionTable.deletedAt)));
        // Promote any active forks belonging to a different Agent before hiding their source.
        await tx
          .update(agentSessionTable)
          .set({
            forkBoundaryMessageId: null,
            forkedFromSessionId: null,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(
            and(
              inArray(agentSessionTable.forkedFromSessionId, activeSessionSubquery),
              ne(agentSessionTable.agentId, id),
              isNull(agentSessionTable.deletedAt),
            ),
          );
        await tx
          .update(agentSessionMessageTable)
          .set({ status: 'interrupted' })
          .where(
            and(
              inArray(agentSessionMessageTable.sessionId, activeSessionSubquery),
              eq(agentSessionMessageTable.role, 'assistant'),
              inArray(agentSessionMessageTable.status, ['pending', 'streaming']),
            ),
          );
        await tx
          .update(agentSessionTable)
          .set({
            deletedAt,
            trashedWith: id,
            runtimeRevision: sql`${agentSessionTable.runtimeRevision} + 1`,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(and(eq(agentSessionTable.agentId, id), isNull(agentSessionTable.deletedAt)));
      }
      return sessionIds;
    });

    if (trashedSessionIds === null) {
      throw DataApiErrorFactory.notFound('Agent', id);
    }

    publishDataApiChanges([
      '/agents',
      `/agents/${id}`,
      '/trash',
      '/trash/summary',
      ...(trashedSessionIds.length
        ? [
            '/agent-sessions',
            ...trashedSessionIds.map((sessionId) => `/agent-sessions/${sessionId}`),
          ]
        : []),
    ]);
    return { deleted: true, trashedSessionIds };
  }

  /**
   * Soft delete into trash: moves the Agent and its active Sessions into the
   * 30-day trash together.
   */
  async delete(id: string): Promise<DeleteAgentResult> {
    const { deleted } = await this.trash(id);
    return { deleted };
  }

  async reorder(id: string, anchor: OrderRequest): Promise<void> {
    await this.dbService.withWriteTx(async (tx) => {
      const [target] = await tx
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(and(eq(agentTable.id, id), isNull(agentTable.deletedAt)))
        .limit(1);

      if (!target) {
        throw DataApiErrorFactory.notFound('Agent', id);
      }

      await applyMoves(tx, agentTable, [{ anchor, id }], {
        monotonicUpdatedAtColumn: agentTable.updatedAt,
        pkColumn: agentTable.id,
        scope: isNull(agentTable.deletedAt),
      });
    });
    publishDataApiChanges(['/agents', `/agents/${id}`]);
  }

  async reorderBatch(moves: { anchor: OrderRequest; id: string }[]): Promise<void> {
    if (moves.length === 0) {
      return;
    }

    await this.dbService.withWriteTx(async (tx) => {
      const ids = moves.map((move) => move.id);
      const targets = await tx
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(and(inArray(agentTable.id, ids), isNull(agentTable.deletedAt)));

      if (targets.length !== ids.length) {
        const found = new Set(targets.map((target) => target.id));
        const missing = ids.find((targetId) => !found.has(targetId)) ?? ids[0];
        throw DataApiErrorFactory.notFound('Agent', missing);
      }

      await applyMoves(tx, agentTable, moves, {
        monotonicUpdatedAtColumn: agentTable.updatedAt,
        pkColumn: agentTable.id,
        scope: isNull(agentTable.deletedAt),
      });
    });
    publishDataApiChanges(['/agents', ...moves.map(({ id }) => `/agents/${id}`)]);
  }

  private async resolveCreateModelId(
    tx: TxLike,
    dtoModelId: null | string | undefined,
  ): Promise<null | string> {
    if (dtoModelId !== undefined) {
      if (dtoModelId && !(await this.modelExistsTx(tx, dtoModelId))) {
        throw DataApiErrorFactory.validation(
          { model: [`Model '${dtoModelId}' is not registered in user_model`] },
          `Agent model '${dtoModelId}' is not registered - add the model first or pass null`,
        );
      }
      return dtoModelId;
    }

    const preferred = await this.preferenceService.get('agent.default_model_id');
    if (!preferred) {
      return null;
    }

    const [row] = await tx
      .select({ providerId: userModelTable.providerId, modelId: userModelTable.modelId })
      .from(userModelTable)
      .where(eq(userModelTable.id, preferred))
      .limit(1);

    if (!row) return null;
    if (
      row.providerId === CLOUD_PROVIDER_ID &&
      isCloudModelDefinitelyUnavailable(
        application.get('CloudRuntime').getState(),
        row.modelId,
        'agent',
      )
    )
      return null;
    return preferred;
  }

  /** Atomic content imports reuse creation defaults; the caller publishes changes after commit. */
  async createTx(tx: Database, dto: CreateAgentDto): Promise<AgentRow> {
    this.validateName(dto.name);
    if (dto.defaultWorkspaceFolderId != null)
      await requireActiveFolder(tx, dto.defaultWorkspaceFolderId);
    const modelId = await this.resolveCreateModelId(tx, dto.model);
    return (await insertWithOrderKey(
      tx,
      agentTable,
      {
        ...dto,
        model: modelId,
        toolApprovalMode: dto.toolApprovalMode ?? DEFAULT_AGENT_TOOL_APPROVAL_MODE,
      },
      { pkColumn: agentTable.id, scope: isNull(agentTable.deletedAt) },
    )) as AgentRow;
  }

  private async getModelName(modelId: null | string | undefined): Promise<null | string> {
    if (!modelId) {
      return null;
    }

    // Startup needs only a label. Organization defaults can arrive before the public catalog.
    const names = await modelService.getNamesByUniqueIds([modelId]);
    return names.get(modelId) ?? null;
  }

  private async modelExistsTx(tx: TxLike, modelId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: userModelTable.id })
      .from(userModelTable)
      .where(eq(userModelTable.id, modelId))
      .limit(1);

    return Boolean(row);
  }

  private validateName(name: string): void {
    if (!name.trim()) {
      throw DataApiErrorFactory.validation({ name: ['Name is required'] });
    }
  }
}

// The organization owns a delivered Agent's avatar and its existence.
guardMethods(AgentService, {
  async setAvatar(id) {
    denyUnless(agentPolicy(await this.getById(id)).canEdit('avatar'), 'agent.setAvatar');
  },
  async trash(id) {
    const agent = await this.getById(id, { includeDeleted: true });
    denyUnless(agentPolicy(agent).canDelete, 'agent.delete');
  },
  async delete(id) {
    const agent = await this.getById(id, { includeDeleted: true });
    denyUnless(agentPolicy(agent).canDelete, 'agent.delete');
  },
});

export const agentService = new AgentService();
