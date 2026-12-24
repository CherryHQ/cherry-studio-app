import { BUILT_IN_SKILL_NAMES, type BuiltInSkillName } from '@cherrystudio/mobile-skills';
import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import type { Database } from '@/backend/data/db/DbService';
import {
  type AgentGlobalSkillRow,
  agentGlobalSkillTable,
  type AgentSkillRow,
  agentSkillTable,
  agentTable,
  type InsertAgentGlobalSkillRow,
  monotonicUpdateTimestamp,
} from '@/backend/data/db/schemas';
import { SkillsError } from '@/shared/contracts/skills';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  type AgentSkillUpdate,
  type ListSkillsQueryParams,
  ListSkillsQuerySchema,
  ReplaceAgentSkillsSchema,
  type ReplaceAgentSkillsInput,
} from '@/shared/data/api/schemas/skills';
import {
  type AgentSkillBinding,
  AgentSkillBindingSchema,
  EMPTY_SKILL_PROFILE,
  type Skill,
  type SkillInvocation,
  type SkillManifestEntry,
  type SkillProfile,
  SkillProfileSchema,
  SkillSchema,
  type SkillSourceKind,
} from '@/shared/data/types/skill';

import { agentRowPolicy, denyUnless, managedRowPolicy } from '../managedResources';
import { timestampToISO } from '../utils/rowMappers';

/** Persisted facts the installer commits; timestamps and ids are allocated here. */
export type SkillInstallRecord = {
  name: string;
  description: string;
  source: SkillSourceKind;
  sourceUrl: string | null;
  author: string | null;
  version: string | null;
  tags: string[];
  contentHash: string;
  manifest: SkillManifestEntry[];
  profile: SkillProfile;
  invocation: SkillInvocation;
};

export type SkillListEntry = {
  skill: Skill;
  /** Present for Agent-scoped reads; `null` means unbound. */
  binding: AgentSkillBinding | null;
};

export type ListSkillsResult = {
  items: SkillListEntry[];
  nextCursor?: string;
};

/** Everything an Agent turn needs to know about one usable Skill. */
export type AgentSkillProjection = {
  skill: Skill;
  binding: AgentSkillBinding;
};

export function rowToSkill(row: AgentGlobalSkillRow): Skill {
  return SkillSchema.parse({
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    folderName: row.folderName,
    source: row.source,
    sourceUrl: row.sourceUrl,
    author: row.author,
    version: row.version,
    tags: row.tags,
    contentHash: row.contentHash,
    manifest: row.manifest,
    // Rows written before profiles held package facts report none until their next update.
    profile: SkillProfileSchema.safeParse(row.profile).data ?? EMPTY_SKILL_PROFILE,
    invocation: row.invocation,
    isEnabled: row.isEnabled,
    isManaged: row.managedRemoteId !== null,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
  });
}

function rowToBinding(row: AgentSkillRow): AgentSkillBinding {
  return AgentSkillBindingSchema.parse({
    agentId: row.agentId,
    skillId: row.skillId,
    isEnabled: row.isEnabled,
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
  });
}

export function encodeSkillCursor(row: Pick<AgentGlobalSkillRow, 'id' | 'name'>): string {
  return JSON.stringify([row.name, row.id]);
}

function decodeCursor(cursor: string): { id: string; name: string } {
  try {
    const parsed = JSON.parse(cursor) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { name: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw DataApiErrorFactory.validation({ cursor: ['Invalid pagination cursor'] });
}

function escapeLike(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

// Older builds wrote other built-in workflows. Keep their rows backup-only.
function currentBuiltIn() {
  return and(
    eq(agentGlobalSkillTable.source, 'builtin'),
    inArray(agentGlobalSkillTable.folderName, [...BUILT_IN_SKILL_NAMES]),
    isNull(agentGlobalSkillTable.managedRemoteId),
  );
}

function inLibrary() {
  return or(eq(agentGlobalSkillTable.source, 'marketplace'), currentBuiltIn())!;
}

function libraryConditions(search?: string, localizedBuiltIns?: BuiltInSkillName[]): SQL[] {
  const conditions = [inLibrary()];
  if (search) {
    const pattern = escapeLike(search);
    conditions.push(
      or(
        sql`${agentGlobalSkillTable.name} LIKE ${pattern} ESCAPE '\\'`,
        sql`${agentGlobalSkillTable.description} LIKE ${pattern} ESCAPE '\\'`,
        localizedBuiltIns?.length
          ? and(currentBuiltIn(), inArray(agentGlobalSkillTable.folderName, localizedBuiltIns))
          : undefined,
      )!,
    );
  }
  return conditions;
}

/**
 * Persistence for the installed Skill library and Agent bindings.
 *
 * Global enablement and Agent enablement are user intent and live here. The
 * profile holds what the package asks of its host; the Skills workflow owner
 * compares it with the app, and this service never stores an availability boolean.
 */
export class AgentGlobalSkillService {
  private get dbService() {
    return application.get('DbService');
  }

  async getById(skillId: string): Promise<Skill> {
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(agentGlobalSkillTable)
        .where(and(eq(agentGlobalSkillTable.id, skillId), inLibrary()))
        .limit(1),
    );
    if (!row) {
      throw DataApiErrorFactory.notFound('Skill', skillId);
    }
    return rowToSkill(row);
  }

  /** Folder names are package names; like desktop, one folder holds one installation. */
  async findByFolderName(folderName: string): Promise<Skill | null> {
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(agentGlobalSkillTable)
        .where(and(eq(agentGlobalSkillTable.folderName, folderName), inLibrary()))
        .limit(1),
    );
    return row ? rowToSkill(row) : null;
  }

  /**
   * Scoped, bounded metadata search. The scope filter is part of the SQL
   * predicate, so pagination and emptiness reflect the authorized set and a
   * globally matching Skill outside the scope never consumes a page slot.
   */
  async list(params: ListSkillsQueryParams): Promise<ListSkillsResult> {
    const query = ListSkillsQuerySchema.parse(params);
    const conditions = libraryConditions(query.search, query.localizedBuiltIns);
    if (query.cursor) {
      const { name, id } = decodeCursor(query.cursor);
      conditions.push(
        or(
          gt(agentGlobalSkillTable.name, name),
          and(eq(agentGlobalSkillTable.name, name), gt(agentGlobalSkillTable.id, id)),
        )!,
      );
    }
    return this.dbService.withReadDb(async (db) => {
      const agentId = query.agentId;
      if (query.scope === 'composer' && agentId) {
        conditions.push(
          eq(agentGlobalSkillTable.isEnabled, true),
          inArray(agentGlobalSkillTable.id, enabledBindingSkillIds(db, agentId)),
          sql`json_extract(${agentGlobalSkillTable.invocation}, '$.userInvocable') = 1`,
        );
      }

      // Joins are avoided on purpose: the drivers return rows keyed by column
      // name, so a join would collapse the shared timestamp columns.
      const rows = await db
        .select()
        .from(agentGlobalSkillTable)
        .where(and(...conditions))
        .orderBy(asc(agentGlobalSkillTable.name), asc(agentGlobalSkillTable.id))
        .limit(query.limit + 1);

      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      const bindings = agentId
        ? await this.readBindings(
            db,
            agentId,
            page.map((row) => row.id),
          )
        : new Map<string, AgentSkillBinding>();
      return {
        items: page.map((row) => ({
          skill: rowToSkill(row),
          binding: bindings.get(row.id) ?? null,
        })),
        ...(rows.length > query.limit && last ? { nextCursor: encodeSkillCursor(last) } : {}),
      };
    });
  }

  /** Count the same installed library without loading packages or Agent bindings. */
  async countLibrary(search?: string): Promise<number> {
    const query = ListSkillsQuerySchema.parse({ search, scope: 'library' });
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select({ count: sql<number>`count(*)` })
        .from(agentGlobalSkillTable)
        .where(and(...libraryConditions(query.search))),
    );
    return row?.count ?? 0;
  }

  private async readBindings(
    db: Database,
    agentId: string,
    skillIds: readonly string[],
  ): Promise<Map<string, AgentSkillBinding>> {
    if (skillIds.length === 0) return new Map();
    const rows = await db
      .select()
      .from(agentSkillTable)
      .where(and(eq(agentSkillTable.agentId, agentId), inArray(agentSkillTable.skillId, skillIds)));
    return new Map(rows.map((row) => [row.skillId, rowToBinding(row)]));
  }

  async listBindings(agentId: string): Promise<{ items: AgentSkillBinding[] }> {
    return this.dbService.withReadDb(async (db) => {
      await this.assertAgentWritable(db, agentId);
      const rows = await db
        .select()
        .from(agentSkillTable)
        .where(
          and(
            eq(agentSkillTable.agentId, agentId),
            inArray(agentSkillTable.skillId, librarySkillIds(db)),
          ),
        )
        .orderBy(asc(agentSkillTable.skillId));
      return { items: rows.map(rowToBinding) };
    });
  }

  /**
   * Applies the listed updates in one transaction and preserves every other
   * binding. Referenced Skills are rechecked inside the transaction so a
   * concurrent uninstall cannot leave a dangling preference.
   */
  async replaceBindings(
    agentId: string,
    input: ReplaceAgentSkillsInput,
  ): Promise<{ items: AgentSkillBinding[] }> {
    const { updates } = ReplaceAgentSkillsSchema.parse(input);
    const rows = await this.dbService.withWriteTx(async (tx) => {
      await this.assertAgentWritable(tx, agentId);
      await this.applyBindingUpdatesTx(tx, agentId, updates);
      return tx
        .select()
        .from(agentSkillTable)
        .where(
          and(
            eq(agentSkillTable.agentId, agentId),
            inArray(agentSkillTable.skillId, librarySkillIds(tx)),
          ),
        );
    });
    return { items: rows.map(rowToBinding) };
  }

  async applyBindingUpdatesTx(
    tx: Database,
    agentId: string,
    updates: readonly AgentSkillUpdate[],
  ): Promise<void> {
    const byId = new Map(updates.map((update) => [update.skillId, update.isEnabled] as const));
    if (byId.size !== updates.length) {
      throw DataApiErrorFactory.validation({ updates: ['Duplicate skillId'] });
    }
    const skillIds = [...byId.keys()];
    if (skillIds.length === 0) return;
    await this.assertAgentWritable(tx, agentId);
    const liveRows = await tx
      .select({ id: agentGlobalSkillTable.id })
      .from(agentGlobalSkillTable)
      .where(and(inArray(agentGlobalSkillTable.id, skillIds), inLibrary()));
    const live = new Set(liveRows.map((row) => row.id));
    const missing = skillIds.filter((id) => !live.has(id));
    if (missing.length > 0) {
      throw DataApiErrorFactory.notFound('Skill', missing[0]);
    }
    const removals = skillIds.filter((id) => byId.get(id) === null);
    if (removals.length > 0) {
      await tx
        .delete(agentSkillTable)
        .where(
          and(eq(agentSkillTable.agentId, agentId), inArray(agentSkillTable.skillId, removals)),
        );
    }
    for (const skillId of skillIds) {
      const isEnabled = byId.get(skillId);
      if (isEnabled === null || isEnabled === undefined) continue;
      await tx
        .insert(agentSkillTable)
        .values({ agentId, skillId, isEnabled })
        .onConflictDoUpdate({
          target: [agentSkillTable.agentId, agentSkillTable.skillId],
          set: { isEnabled, updatedAt: monotonicUpdateTimestamp(agentSkillTable.updatedAt) },
        });
    }
  }

  /** The Host's view: installed, globally enabled, and bound-enabled for this Agent. */
  async listUsableForAgent(agentId: string): Promise<AgentSkillProjection[]> {
    return this.dbService.withReadDb(async (db) => {
      const rows = await db
        .select()
        .from(agentGlobalSkillTable)
        .where(
          and(
            inLibrary(),
            eq(agentGlobalSkillTable.isEnabled, true),
            inArray(agentGlobalSkillTable.id, enabledBindingSkillIds(db, agentId)),
          ),
        )
        .orderBy(asc(agentGlobalSkillTable.name), asc(agentGlobalSkillTable.id));
      const bindings = await this.readBindings(
        db,
        agentId,
        rows.map((row) => row.id),
      );
      return rows.flatMap((row) => {
        const binding = bindings.get(row.id);
        return binding ? [{ skill: rowToSkill(row), binding }] : [];
      });
    });
  }

  /** A suggestion never grants a read. Even a disabled binding is an existing user choice. */
  findBuiltInOffer(agentId: string, name: BuiltInSkillName, tx?: Database) {
    const read = (db: Database) => this.findBuiltInOfferTx(db, agentId, name);
    return tx ? read(tx) : this.dbService.withReadDb(read);
  }

  private async findBuiltInOfferTx(db: Database, agentId: string, name: BuiltInSkillName) {
    const otherSkills = db
      .select({ id: agentGlobalSkillTable.id })
      .from(agentGlobalSkillTable)
      .where(
        and(
          eq(agentGlobalSkillTable.source, 'marketplace'),
          or(
            notInArray(agentGlobalSkillTable.id, enabledBindingSkillIds(db, agentId)),
            eq(agentGlobalSkillTable.isEnabled, false),
            sql`json_extract(${agentGlobalSkillTable.invocation}, '$.modelInvocable') = 0`,
          ),
        ),
      );
    const [offer] = await db
      .select({
        id: agentGlobalSkillTable.id,
        folderName: agentGlobalSkillTable.folderName,
        contentHash: agentGlobalSkillTable.contentHash,
        managedRemoteId: agentTable.managedRemoteId,
        checkLibrary: exists(otherSkills).mapWith(Boolean),
      })
      .from(agentGlobalSkillTable)
      .innerJoin(agentTable, eq(agentTable.id, agentId))
      .leftJoin(
        agentSkillTable,
        and(
          eq(agentSkillTable.agentId, agentId),
          eq(agentSkillTable.skillId, agentGlobalSkillTable.id),
        ),
      )
      .where(
        and(
          currentBuiltIn(),
          eq(agentGlobalSkillTable.folderName, name),
          eq(agentGlobalSkillTable.isEnabled, true),
          isNull(agentSkillTable.skillId),
          isNull(agentTable.deletedAt),
          eq(agentTable.mode, 'standard'),
        ),
      )
      .limit(1);
    return offer && agentRowPolicy(offer).canBind ? offer : null;
  }

  /** Only app updates can replace a bundled revision. Keep local ids, switches and bindings. */
  async saveBuiltInTx(tx: Database, record: SkillInstallRecord): Promise<void> {
    const fields = toInsertRow({ ...record, source: 'builtin', sourceUrl: null });
    await tx
      .insert(agentGlobalSkillTable)
      .values({ ...fields, folderName: record.name, isEnabled: true })
      .onConflictDoUpdate({
        target: agentGlobalSkillTable.folderName,
        set: { ...fields, updatedAt: monotonicUpdateTimestamp(agentGlobalSkillTable.updatedAt) },
        setWhere: currentBuiltIn(),
      });
  }

  /** Inserts the accepted package record; the caller has already published its bytes. */
  async createTx(
    tx: Database,
    record: SkillInstallRecord,
    agentIds: readonly string[] = [],
  ): Promise<Skill> {
    const [existing] = await tx
      .select({ id: agentGlobalSkillTable.id, source: agentGlobalSkillTable.source })
      .from(agentGlobalSkillTable)
      .where(eq(agentGlobalSkillTable.folderName, record.name))
      .limit(1);
    if (
      existing &&
      (existing.source === 'marketplace' ||
        BUILT_IN_SKILL_NAMES.some((name) => name === record.name))
    ) {
      throw DataApiErrorFactory.conflict('Skill is already installed', record.name);
    }
    // A hidden legacy system copy must not reserve a user package's folder.
    // Its immutable bytes remain until the ordinary startup reconciliation.
    if (existing) await this.deleteTx(tx, existing.id);
    const [row] = await tx
      .insert(agentGlobalSkillTable)
      .values({ ...toInsertRow(record), folderName: record.name, isEnabled: true })
      .returning();
    if (!row) throw new Error('Skill insert returned no row.');
    if (agentIds.length > 0) {
      for (const agentId of new Set(agentIds)) {
        await this.assertAgentWritable(tx, agentId);
        await tx.insert(agentSkillTable).values({ agentId, skillId: row.id, isEnabled: true });
      }
    }
    return rowToSkill(row);
  }

  /** Switches the accepted revision in place, keeping id, folder, enablement, and bindings. */
  async updateRevisionTx(
    tx: Database,
    skillId: string,
    record: SkillInstallRecord,
    expectedContentHash?: string,
  ): Promise<Skill> {
    denyUnless((await this.skillPolicy(tx, skillId)).canEdit('skill'), 'skill.update');
    const [row] = await tx
      .update(agentGlobalSkillTable)
      .set({
        ...toInsertRow(record),
        updatedAt: monotonicUpdateTimestamp(agentGlobalSkillTable.updatedAt),
      })
      .where(
        and(
          eq(agentGlobalSkillTable.id, skillId),
          expectedContentHash
            ? eq(agentGlobalSkillTable.contentHash, expectedContentHash)
            : undefined,
          expectedContentHash ? eq(agentGlobalSkillTable.isEnabled, true) : undefined,
        ),
      )
      .returning();
    if (!row) {
      if (expectedContentHash)
        throw new SkillsError(
          'content-changed',
          'The local Skill changed. Review a new proposal before saving.',
        );
      throw DataApiErrorFactory.notFound('Skill', skillId);
    }
    return rowToSkill(row);
  }

  /** Deletes the installation and its bindings; startup reconciliation removes the bytes. */
  async deleteTx(tx: Database, skillId: string): Promise<void> {
    denyUnless((await this.skillPolicy(tx, skillId)).canDelete, 'skill.delete');
    await tx.delete(agentSkillTable).where(eq(agentSkillTable.skillId, skillId));
    const [row] = await tx
      .delete(agentGlobalSkillTable)
      .where(eq(agentGlobalSkillTable.id, skillId))
      .returning({ id: agentGlobalSkillTable.id });
    if (!row) {
      throw DataApiErrorFactory.notFound('Skill', skillId);
    }
  }

  /** Installed members belonging to one marketplace package, including disabled entries. */
  async listBySourcePrefix(prefix: string): Promise<Skill[]> {
    const rows = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(agentGlobalSkillTable)
        .where(
          and(
            eq(agentGlobalSkillTable.source, 'marketplace'),
            sql`substr(${agentGlobalSkillTable.sourceUrl}, 1, ${prefix.length}) = ${prefix}`,
          ),
        ),
    );
    return rows.map(rowToSkill);
  }

  /** Folders and hashes in use, for storage reconciliation. */
  async listStorageReferences(): Promise<{ folderName: string; contentHash: string }[]> {
    return this.dbService.withReadDb((db) =>
      db
        .select({
          folderName: agentGlobalSkillTable.folderName,
          contentHash: agentGlobalSkillTable.contentHash,
        })
        .from(agentGlobalSkillTable),
    );
  }

  private async assertAgentWritable(tx: Database, agentId: string): Promise<void> {
    const [agent] = await tx
      .select({ id: agentTable.id, managedRemoteId: agentTable.managedRemoteId })
      .from(agentTable)
      .where(and(eq(agentTable.id, agentId), isNull(agentTable.deletedAt)))
      .limit(1);
    if (!agent) {
      throw DataApiErrorFactory.notFound('Agent', agentId);
    }
    denyUnless(agentRowPolicy(agent).canBind, 'agent.skills');
  }

  private async skillPolicy(tx: Database, skillId: string) {
    const [skill] = await tx
      .select({
        managedRemoteId: agentGlobalSkillTable.managedRemoteId,
        source: agentGlobalSkillTable.source,
        folder: agentGlobalSkillTable.folderName,
      })
      .from(agentGlobalSkillTable)
      .where(eq(agentGlobalSkillTable.id, skillId));
    if (skill?.source === 'builtin' && BUILT_IN_SKILL_NAMES.some((name) => name === skill.folder)) {
      throw DataApiErrorFactory.invalidOperation('skill.modify', 'Built-in Skills are app-owned');
    }
    return managedRowPolicy(skill);
  }
}

function librarySkillIds(db: Database) {
  return db.select({ id: agentGlobalSkillTable.id }).from(agentGlobalSkillTable).where(inLibrary());
}

function enabledBindingSkillIds(db: Database, agentId: string) {
  return db
    .select({ skillId: agentSkillTable.skillId })
    .from(agentSkillTable)
    .where(and(eq(agentSkillTable.agentId, agentId), eq(agentSkillTable.isEnabled, true)));
}

function toInsertRow(
  record: SkillInstallRecord,
): Omit<InsertAgentGlobalSkillRow, 'folderName' | 'id' | 'createdAt' | 'updatedAt' | 'isEnabled'> {
  return {
    name: record.name,
    description: record.description,
    source: record.source,
    sourceUrl: record.sourceUrl,
    author: record.author,
    version: record.version,
    tags: record.tags,
    contentHash: record.contentHash,
    manifest: record.manifest,
    profile: record.profile,
    invocation: record.invocation,
  };
}

export const agentGlobalSkillService = new AgentGlobalSkillService();
