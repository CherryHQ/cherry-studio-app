import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';

import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  miniAppKvTable,
  miniAppMutationLogTable,
  miniAppTable,
  miniAppTableRowTable,
  miniAppVersionTable,
  type MiniAppMutationLogRow,
  type MiniAppRow,
  type MiniAppTableRowRow,
  type MiniAppVersionRow,
} from '@/backend/data/db/schemas/miniApp';
import type { MiniAppDetail, UpdateMiniAppMetadataInput } from '@/shared/contracts/miniApps';
import {
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  computeContentHash,
  normalizeMiniAppIcon,
  normalizeMiniAppTone,
  planVersionRollback,
  retainLatestVersions,
  validateMiniAppDescription,
  validateMiniAppHtml,
  validateMiniAppName,
  validateMiniAppSummary,
  writeMiniAppDataSnapshot,
  type DecodedCherryAppArchive,
  type MiniAppBadgeTone,
  type MiniAppIconId,
  type MiniAppMutationLogEntry,
  type MiniAppRecord,
  type MiniAppStorageAdapter,
  type MiniAppStorageTx,
  type MiniAppTableRow,
  type MiniAppVersionSnapshot,
  type MiniAppVersionSummary,
} from '@/shared/miniApps';

type StoreDb = Pick<DbService, 'withReadDb' | 'withWriteTx'>;

export type SqliteMiniAppStoreDependencies = {
  db: StoreDb;
  assertWritable?: () => void;
  createId?: () => string;
  now?: () => number;
};

export type SaveMiniAppVersionRecordInput = {
  existingAppId?: string;
  html: string;
  name?: string;
  description?: string;
  icon?: MiniAppIconId;
  tone?: MiniAppBadgeTone;
  pinnedToMore?: boolean;
  sourceFileEntryId?: string | null;
  sourceFilename?: string | null;
  summary?: string;
};

function toMiniAppRecord(row: MiniAppRow): MiniAppRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: normalizeMiniAppIcon(row.icon),
    tone: normalizeMiniAppTone(row.tone),
    pinnedToMore: Boolean(row.pinnedToMore),
    sourceFileEntryId: row.sourceFileEntryId ?? null,
    sourceFilename: row.sourceFilename ?? null,
    currentVersion: row.currentVersion,
    latestHtmlHash: row.latestHtmlHash,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVersionSummary(row: Omit<MiniAppVersionRow, 'html'>): MiniAppVersionSummary {
  return {
    id: row.id,
    appId: row.appId,
    version: row.version,
    htmlHash: row.htmlHash,
    summary: row.summary,
    sourceFileEntryId: row.sourceFileEntryId ?? null,
    restoredFromVersion: row.restoredFromVersion ?? null,
    createdAt: row.createdAt,
  };
}

function toVersionSnapshot(row: MiniAppVersionRow): MiniAppVersionSnapshot {
  return { ...toVersionSummary(row), html: row.html };
}

function toTableRow(row: MiniAppTableRowRow): MiniAppTableRow {
  return {
    table: row.tableName,
    id: row.rowId,
    data: row.data,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMutationLogEntry(row: MiniAppMutationLogRow): MiniAppMutationLogEntry {
  return {
    id: row.id,
    appId: row.appId,
    actor: row.actor,
    summary: row.summary,
    op: row.op,
    inverse: row.inverse,
    undoneAt: row.undoneAt ?? null,
    createdAt: row.createdAt,
  };
}

function buildMetadataPatch(
  patch: UpdateMiniAppMetadataInput & {
    sourceFileEntryId?: string | null;
    sourceFilename?: string | null;
  },
) {
  return {
    ...(patch.name !== undefined ? { name: validateMiniAppName(patch.name) } : {}),
    ...(patch.description !== undefined
      ? { description: validateMiniAppDescription(patch.description) }
      : {}),
    ...(patch.icon !== undefined ? { icon: normalizeMiniAppIcon(patch.icon) } : {}),
    ...(patch.tone !== undefined ? { tone: normalizeMiniAppTone(patch.tone) } : {}),
    ...(patch.pinnedToMore !== undefined ? { pinnedToMore: patch.pinnedToMore } : {}),
    ...(patch.sourceFileEntryId !== undefined
      ? { sourceFileEntryId: patch.sourceFileEntryId }
      : {}),
    ...(patch.sourceFilename !== undefined ? { sourceFilename: patch.sourceFilename } : {}),
  };
}

async function requireAppRow(tx: Database, appId: string): Promise<MiniAppRow> {
  const rows = await tx.select().from(miniAppTable).where(eq(miniAppTable.id, appId)).limit(1);
  const row = rows[0];
  if (!row) {
    throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
  }
  return row;
}

async function insertAndPruneVersion(
  tx: Database,
  existingVersions: readonly { id: string; version: number }[],
  nextRow: typeof miniAppVersionTable.$inferInsert & { id: string },
): Promise<void> {
  await tx.insert(miniAppVersionTable).values(nextRow);
  const { prunedIds } = retainLatestVersions(
    [...existingVersions, { id: nextRow.id, version: nextRow.version }],
    MINI_APP_MAX_VERSIONS,
  );
  if (prunedIds.length > 0) {
    await tx.delete(miniAppVersionTable).where(inArray(miniAppVersionTable.id, prunedIds));
  }
}

const byKv = (appId: string, key: string) =>
  and(eq(miniAppKvTable.appId, appId), eq(miniAppKvTable.key, key));
const byTable = (appId: string, table: string) =>
  and(eq(miniAppTableRowTable.appId, appId), eq(miniAppTableRowTable.tableName, table));
const byTableRow = (appId: string, table: string, id: string) =>
  and(
    eq(miniAppTableRowTable.appId, appId),
    eq(miniAppTableRowTable.tableName, table),
    eq(miniAppTableRowTable.rowId, id),
  );
const byMutation = (appId: string, mutationId: string) =>
  and(eq(miniAppMutationLogTable.appId, appId), eq(miniAppMutationLogTable.id, mutationId));

function createStorageTx(tx: Database): MiniAppStorageTx {
  return {
    async getKv(appId, key) {
      const rows = await tx.select().from(miniAppKvTable).where(byKv(appId, key)).limit(1);
      const row = rows[0];
      return row ? { key: row.key, value: row.value, updatedAt: row.updatedAt } : null;
    },

    async listKv(appId, prefix) {
      const rows = await tx
        .select()
        .from(miniAppKvTable)
        .where(eq(miniAppKvTable.appId, appId))
        .orderBy(asc(miniAppKvTable.key));
      const entries = rows.map(({ key, value, updatedAt }) => ({ key, value, updatedAt }));
      return prefix ? entries.filter((entry) => entry.key.startsWith(prefix)) : entries;
    },

    async countKv(appId) {
      const rows = await tx
        .select({ total: count() })
        .from(miniAppKvTable)
        .where(eq(miniAppKvTable.appId, appId));
      return Number(rows[0]?.total ?? 0);
    },

    async setKv(appId, entry) {
      await tx
        .insert(miniAppKvTable)
        .values({ appId, key: entry.key, value: entry.value, updatedAt: entry.updatedAt })
        .onConflictDoUpdate({
          target: [miniAppKvTable.appId, miniAppKvTable.key],
          set: { value: entry.value, updatedAt: entry.updatedAt },
        });
    },

    async deleteKv(appId, key) {
      const deleted = await tx
        .delete(miniAppKvTable)
        .where(byKv(appId, key))
        .returning({ key: miniAppKvTable.key });
      return deleted.length > 0;
    },

    async listTables(appId) {
      const rows = await tx
        .selectDistinct({ tableName: miniAppTableRowTable.tableName })
        .from(miniAppTableRowTable)
        .where(eq(miniAppTableRowTable.appId, appId))
        .orderBy(asc(miniAppTableRowTable.tableName));
      return rows.map((row) => row.tableName);
    },

    async getTableRow(appId, table, id) {
      const rows = await tx
        .select()
        .from(miniAppTableRowTable)
        .where(byTableRow(appId, table, id))
        .limit(1);
      return rows[0] ? toTableRow(rows[0]) : null;
    },

    async listTableRows(appId, table) {
      const rows = await tx.select().from(miniAppTableRowTable).where(byTable(appId, table));
      return rows.map(toTableRow);
    },

    async upsertTableRow(appId, row) {
      await tx
        .insert(miniAppTableRowTable)
        .values({
          appId,
          tableName: row.table,
          rowId: row.id,
          data: row.data,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })
        .onConflictDoUpdate({
          target: [
            miniAppTableRowTable.appId,
            miniAppTableRowTable.tableName,
            miniAppTableRowTable.rowId,
          ],
          set: { data: row.data, createdAt: row.createdAt, updatedAt: row.updatedAt },
        });
    },

    async deleteTableRow(appId, table, id) {
      const deleted = await tx
        .delete(miniAppTableRowTable)
        .where(byTableRow(appId, table, id))
        .returning({ rowId: miniAppTableRowTable.rowId });
      return deleted.length > 0;
    },

    async clearTable(appId, table) {
      const existing = await tx.select().from(miniAppTableRowTable).where(byTable(appId, table));
      if (existing.length === 0) return [];
      await tx.delete(miniAppTableRowTable).where(byTable(appId, table));
      return existing.map(toTableRow);
    },

    async appendMutationLog(entry, maxEntries) {
      await tx.insert(miniAppMutationLogTable).values(entry);
      const existing = await tx
        .select({ id: miniAppMutationLogTable.id })
        .from(miniAppMutationLogTable)
        .where(eq(miniAppMutationLogTable.appId, entry.appId))
        .orderBy(desc(miniAppMutationLogTable.createdAt), desc(miniAppMutationLogTable.id));
      const excessIds = existing.slice(maxEntries).map((row) => row.id);
      if (excessIds.length > 0) {
        await tx
          .delete(miniAppMutationLogTable)
          .where(inArray(miniAppMutationLogTable.id, excessIds));
      }
    },

    async getMutationLog(appId, mutationId) {
      const rows = await tx
        .select()
        .from(miniAppMutationLogTable)
        .where(byMutation(appId, mutationId))
        .limit(1);
      return rows[0] ? toMutationLogEntry(rows[0]) : null;
    },

    async getLatestUndoableMutation(appId) {
      const rows = await tx
        .select()
        .from(miniAppMutationLogTable)
        .where(
          and(eq(miniAppMutationLogTable.appId, appId), isNull(miniAppMutationLogTable.undoneAt)),
        )
        .orderBy(desc(miniAppMutationLogTable.createdAt), desc(miniAppMutationLogTable.id))
        .limit(1);
      return rows[0] ? toMutationLogEntry(rows[0]) : null;
    },

    async listMutationLogs(appId, limit) {
      const rows = await tx
        .select()
        .from(miniAppMutationLogTable)
        .where(eq(miniAppMutationLogTable.appId, appId))
        .orderBy(desc(miniAppMutationLogTable.createdAt), desc(miniAppMutationLogTable.id))
        .limit(limit);
      return rows.map(toMutationLogEntry);
    },

    async markMutationUndone(appId, mutationId, undoneAt) {
      await tx
        .update(miniAppMutationLogTable)
        .set({ undoneAt })
        .where(byMutation(appId, mutationId));
    },
  };
}

export class SqliteMiniAppStore {
  private readonly db: StoreDb;
  private readonly assertWritable: () => void;
  private readonly createId: () => string;
  private readonly now: () => number;

  constructor(deps: SqliteMiniAppStoreDependencies) {
    this.db = deps.db;
    this.assertWritable = deps.assertWritable ?? (() => {});
    this.createId = deps.createId ?? (() => uuidv4());
    this.now = deps.now ?? (() => Date.now());
  }

  /** Storage adapter passed to `@/shared/miniApps`'s protocol controller. */
  createStorageAdapter(): MiniAppStorageAdapter {
    return {
      createId: this.createId,
      now: this.now,
      withRead: (fn) => this.db.withReadDb((tx) => fn(createStorageTx(tx))),
      withWrite: (fn) => {
        this.assertWritable();
        return this.db.withWriteTx((tx) => fn(createStorageTx(tx)));
      },
    };
  }

  async listApps(options?: { pinnedOnly?: boolean; search?: string }): Promise<MiniAppRecord[]> {
    const rows = await this.db.withReadDb((tx) => {
      const base = tx.select().from(miniAppTable);
      return options?.pinnedOnly
        ? base
            .where(eq(miniAppTable.pinnedToMore, true))
            .orderBy(desc(miniAppTable.updatedAt), asc(miniAppTable.name))
        : base.orderBy(
            desc(miniAppTable.pinnedToMore),
            desc(miniAppTable.updatedAt),
            asc(miniAppTable.name),
          );
    });
    const records = rows.map(toMiniAppRecord);
    const query = options?.search?.trim().toLowerCase();
    if (!query) return records;
    return records.filter(
      (app) =>
        app.name.toLowerCase().includes(query) ||
        app.description.toLowerCase().includes(query) ||
        (app.sourceFilename?.toLowerCase().includes(query) ?? false),
    );
  }

  async getAppById(appId: string): Promise<MiniAppRecord | null> {
    const rows = await this.db.withReadDb((tx) =>
      tx.select().from(miniAppTable).where(eq(miniAppTable.id, appId)).limit(1),
    );
    return rows[0] ? toMiniAppRecord(rows[0]) : null;
  }

  async findAppBySourceFile(fileEntryId: string): Promise<MiniAppRecord | null> {
    const rows = await this.db.withReadDb((tx) =>
      tx
        .select()
        .from(miniAppTable)
        .where(eq(miniAppTable.sourceFileEntryId, fileEntryId))
        .orderBy(desc(miniAppTable.updatedAt))
        .limit(1),
    );
    return rows[0] ? toMiniAppRecord(rows[0]) : null;
  }

  async listVersions(appId: string): Promise<MiniAppVersionSummary[]> {
    const rows = await this.db.withReadDb((tx) =>
      tx
        .select({
          id: miniAppVersionTable.id,
          appId: miniAppVersionTable.appId,
          version: miniAppVersionTable.version,
          htmlHash: miniAppVersionTable.htmlHash,
          summary: miniAppVersionTable.summary,
          sourceFileEntryId: miniAppVersionTable.sourceFileEntryId,
          restoredFromVersion: miniAppVersionTable.restoredFromVersion,
          createdAt: miniAppVersionTable.createdAt,
        })
        .from(miniAppVersionTable)
        .where(eq(miniAppVersionTable.appId, appId))
        .orderBy(desc(miniAppVersionTable.version)),
    );
    return rows.map(toVersionSummary);
  }

  async listVersionSnapshots(appId: string): Promise<MiniAppVersionSnapshot[]> {
    const rows = await this.db.withReadDb((tx) =>
      tx
        .select()
        .from(miniAppVersionTable)
        .where(eq(miniAppVersionTable.appId, appId))
        .orderBy(desc(miniAppVersionTable.version)),
    );
    return rows.map(toVersionSnapshot);
  }

  async getVersionHtml(appId: string, version: number): Promise<string | null> {
    const rows = await this.db.withReadDb((tx) =>
      tx
        .select({ html: miniAppVersionTable.html })
        .from(miniAppVersionTable)
        .where(and(eq(miniAppVersionTable.appId, appId), eq(miniAppVersionTable.version, version)))
        .limit(1),
    );
    return rows[0]?.html ?? null;
  }

  async getAppDetail(appId: string): Promise<MiniAppDetail | null> {
    return this.db.withReadDb(async (tx) => {
      const appRows = await tx
        .select()
        .from(miniAppTable)
        .where(eq(miniAppTable.id, appId))
        .limit(1);
      const appRow = appRows[0];
      if (!appRow) return null;
      const versionRows = await tx
        .select()
        .from(miniAppVersionTable)
        .where(eq(miniAppVersionTable.appId, appId))
        .orderBy(desc(miniAppVersionTable.version));
      const headVersion =
        versionRows.find((entry) => entry.version === appRow.currentVersion) ?? versionRows[0];
      if (!headVersion) return null;
      return {
        app: toMiniAppRecord(appRow),
        html: headVersion.html,
        versions: versionRows.map(toVersionSummary),
      };
    });
  }

  async saveAppVersion(input: SaveMiniAppVersionRecordInput): Promise<MiniAppRecord> {
    this.assertWritable();
    const html = validateMiniAppHtml(input.html);
    const htmlHash = computeContentHash(html);
    const now = this.now();

    return this.db.withWriteTx(async (tx) => {
      if (input.existingAppId) {
        const existing = await requireAppRow(tx, input.existingAppId);
        const existingVersions = await tx
          .select({ id: miniAppVersionTable.id, version: miniAppVersionTable.version })
          .from(miniAppVersionTable)
          .where(eq(miniAppVersionTable.appId, existing.id))
          .orderBy(desc(miniAppVersionTable.version));
        const nextVersion =
          existingVersions.reduce(
            (max, entry) => Math.max(max, entry.version),
            existing.currentVersion,
          ) + 1;

        await insertAndPruneVersion(tx, existingVersions, {
          id: this.createId(),
          appId: existing.id,
          version: nextVersion,
          html,
          htmlHash,
          summary: validateMiniAppSummary(input.summary, `Version v${nextVersion}`),
          sourceFileEntryId:
            input.sourceFileEntryId !== undefined
              ? input.sourceFileEntryId
              : existing.sourceFileEntryId,
          restoredFromVersion: null,
          createdAt: now,
        });

        const updatedRows = await tx
          .update(miniAppTable)
          .set({
            ...buildMetadataPatch(input),
            currentVersion: nextVersion,
            latestHtmlHash: htmlHash,
            updatedAt: now,
          })
          .where(eq(miniAppTable.id, existing.id))
          .returning();
        return toMiniAppRecord(updatedRows[0]!);
      }

      const appId = this.createId();
      const insertedApps = await tx
        .insert(miniAppTable)
        .values({
          id: appId,
          name: validateMiniAppName(input.name),
          description: validateMiniAppDescription(input.description),
          icon: normalizeMiniAppIcon(input.icon),
          tone: normalizeMiniAppTone(input.tone),
          pinnedToMore: Boolean(input.pinnedToMore),
          sourceFileEntryId: input.sourceFileEntryId ?? null,
          sourceFilename: input.sourceFilename ?? null,
          currentVersion: 1,
          latestHtmlHash: htmlHash,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx.insert(miniAppVersionTable).values({
        id: this.createId(),
        appId,
        version: 1,
        html,
        htmlHash,
        summary: validateMiniAppSummary(input.summary, 'Initial save'),
        sourceFileEntryId: input.sourceFileEntryId ?? null,
        restoredFromVersion: null,
        createdAt: now,
      });

      return toMiniAppRecord(insertedApps[0]!);
    });
  }

  async updateMetadata(appId: string, patch: UpdateMiniAppMetadataInput): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    return this.db.withWriteTx(async (tx) => {
      await requireAppRow(tx, appId);
      const updated = await tx
        .update(miniAppTable)
        .set({ ...buildMetadataPatch(patch), updatedAt: now })
        .where(eq(miniAppTable.id, appId))
        .returning();
      return toMiniAppRecord(updated[0]!);
    });
  }

  async restoreVersion(appId: string, targetVersion: number): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    return this.db.withWriteTx(async (tx) => {
      const app = await requireAppRow(tx, appId);
      const versionRows = await tx
        .select()
        .from(miniAppVersionTable)
        .where(eq(miniAppVersionTable.appId, appId))
        .orderBy(desc(miniAppVersionTable.version));
      const plan = planVersionRollback(
        versionRows.map(toVersionSnapshot),
        targetVersion,
        app.currentVersion,
      );

      await insertAndPruneVersion(tx, versionRows, {
        id: this.createId(),
        appId,
        version: plan.nextVersion,
        html: plan.html,
        htmlHash: plan.htmlHash,
        summary: plan.summary,
        sourceFileEntryId: plan.sourceFileEntryId,
        restoredFromVersion: plan.restoredFromVersion,
        createdAt: now,
      });

      // User data tables (`mini_app_kv`, `mini_app_table_row`, `mini_app_mutation_log`) are untouched.
      const updated = await tx
        .update(miniAppTable)
        .set({
          currentVersion: plan.nextVersion,
          latestHtmlHash: plan.htmlHash,
          updatedAt: now,
        })
        .where(eq(miniAppTable.id, appId))
        .returning();
      return toMiniAppRecord(updated[0]!);
    });
  }

  async deleteApp(appId: string): Promise<boolean> {
    this.assertWritable();
    return this.db.withWriteTx(async (tx) => {
      const deleted = await tx
        .delete(miniAppTable)
        .where(eq(miniAppTable.id, appId))
        .returning({ id: miniAppTable.id });
      return deleted.length > 0;
    });
  }

  /** Atomically imports a decoded `.cherryapp` archive (metadata, versions, and optional data). */
  async importArchive(decoded: DecodedCherryAppArchive): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    const appId = this.createId();
    const archiveVersions =
      decoded.versions.length > 0
        ? decoded.versions
        : [{ version: 1, html: decoded.html, summary: 'Imported', createdAt: now }];
    const sortedVersions = [...archiveVersions]
      .sort((left, right) => left.version - right.version)
      .slice(-MINI_APP_MAX_VERSIONS);
    const head = sortedVersions[sortedVersions.length - 1]!;
    const headHash = computeContentHash(decoded.html);

    return this.db.withWriteTx(async (tx) => {
      const inserted = await tx
        .insert(miniAppTable)
        .values({
          id: appId,
          name: decoded.manifest.name,
          description: decoded.manifest.description,
          icon: decoded.manifest.icon,
          tone: decoded.manifest.tone,
          pinnedToMore: decoded.manifest.pinnedToMore,
          sourceFileEntryId: null,
          sourceFilename: decoded.manifest.sourceFilename,
          currentVersion: head.version,
          latestHtmlHash: headHash,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      for (const entry of sortedVersions) {
        const entryHtml = entry.version === head.version ? decoded.html : entry.html;
        await tx.insert(miniAppVersionTable).values({
          id: this.createId(),
          appId,
          version: entry.version,
          html: entryHtml,
          htmlHash: computeContentHash(entryHtml),
          summary: entry.summary,
          sourceFileEntryId: null,
          restoredFromVersion: null,
          createdAt: entry.createdAt,
        });
      }

      await writeMiniAppDataSnapshot(createStorageTx(tx), appId, decoded.data, now);
      return toMiniAppRecord(inserted[0]!);
    });
  }
}
