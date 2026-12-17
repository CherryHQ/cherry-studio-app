import {
  MINI_APP_MAX_KV_KEYS,
  MINI_APP_MAX_ROWS_PER_TABLE,
  MINI_APP_MAX_TABLES,
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  computeContentHash,
  normalizeMiniAppIcon,
  normalizeMiniAppTone,
  planVersionRollback,
  retainLatestVersions,
  validateJsonObject,
  validateJsonValue,
  validateKvKey,
  validateMiniAppDescription,
  validateMiniAppHtml,
  validateMiniAppName,
  validateMiniAppSummary,
  validateRowId,
  validateTableName,
  type DecodedCherryAppArchive,
  type MiniAppBadgeTone,
  type MiniAppIconId,
  type MiniAppKvEntry,
  type MiniAppMutationLogEntry,
  type MiniAppRecord,
  type MiniAppStorageAdapter,
  type MiniAppStorageTx,
  type MiniAppTableRow,
  type MiniAppVersionSnapshot,
  type MiniAppVersionSummary,
} from '@cherrystudio/mini-apps';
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
  return {
    ...toVersionSummary(row),
    html: row.html,
  };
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

function createStorageTx(tx: Database): MiniAppStorageTx {
  return {
    async getKv(appId, key) {
      const rows = await tx
        .select()
        .from(miniAppKvTable)
        .where(and(eq(miniAppKvTable.appId, appId), eq(miniAppKvTable.key, key)))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return { key: row.key, value: row.value, updatedAt: row.updatedAt };
    },

    async listKv(appId, prefix) {
      const rows = await tx
        .select()
        .from(miniAppKvTable)
        .where(eq(miniAppKvTable.appId, appId))
        .orderBy(asc(miniAppKvTable.key));
      const entries: MiniAppKvEntry[] = rows.map((row) => ({
        key: row.key,
        value: row.value,
        updatedAt: row.updatedAt,
      }));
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
        .values({
          appId,
          key: entry.key,
          value: entry.value,
          updatedAt: entry.updatedAt,
        })
        .onConflictDoUpdate({
          target: [miniAppKvTable.appId, miniAppKvTable.key],
          set: {
            value: entry.value,
            updatedAt: entry.updatedAt,
          },
        });
    },

    async deleteKv(appId, key) {
      const deleted = await tx
        .delete(miniAppKvTable)
        .where(and(eq(miniAppKvTable.appId, appId), eq(miniAppKvTable.key, key)))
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
        .where(
          and(
            eq(miniAppTableRowTable.appId, appId),
            eq(miniAppTableRowTable.tableName, table),
            eq(miniAppTableRowTable.rowId, id),
          ),
        )
        .limit(1);
      return rows[0] ? toTableRow(rows[0]) : null;
    },

    async listTableRows(appId, table) {
      const rows = await tx
        .select()
        .from(miniAppTableRowTable)
        .where(
          and(eq(miniAppTableRowTable.appId, appId), eq(miniAppTableRowTable.tableName, table)),
        );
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
          set: {
            data: row.data,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
    },

    async deleteTableRow(appId, table, id) {
      const deleted = await tx
        .delete(miniAppTableRowTable)
        .where(
          and(
            eq(miniAppTableRowTable.appId, appId),
            eq(miniAppTableRowTable.tableName, table),
            eq(miniAppTableRowTable.rowId, id),
          ),
        )
        .returning({ rowId: miniAppTableRowTable.rowId });
      return deleted.length > 0;
    },

    async clearTable(appId, table) {
      const existing = await tx
        .select()
        .from(miniAppTableRowTable)
        .where(
          and(eq(miniAppTableRowTable.appId, appId), eq(miniAppTableRowTable.tableName, table)),
        );
      if (existing.length === 0) return [];
      await tx
        .delete(miniAppTableRowTable)
        .where(
          and(eq(miniAppTableRowTable.appId, appId), eq(miniAppTableRowTable.tableName, table)),
        );
      return existing.map(toTableRow);
    },

    async appendMutationLog(entry, maxEntries) {
      await tx.insert(miniAppMutationLogTable).values({
        id: entry.id,
        appId: entry.appId,
        actor: entry.actor,
        summary: entry.summary,
        op: entry.op,
        inverse: entry.inverse,
        undoneAt: entry.undoneAt,
        createdAt: entry.createdAt,
      });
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
        .where(
          and(eq(miniAppMutationLogTable.appId, appId), eq(miniAppMutationLogTable.id, mutationId)),
        )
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
        .where(
          and(eq(miniAppMutationLogTable.appId, appId), eq(miniAppMutationLogTable.id, mutationId)),
        );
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

  /** Storage adapter passed to `@cherrystudio/mini-apps`'s protocol controller. */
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
      if (options?.pinnedOnly) {
        return base
          .where(eq(miniAppTable.pinnedToMore, true))
          .orderBy(desc(miniAppTable.updatedAt), asc(miniAppTable.name));
      }
      return base.orderBy(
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
        const existingRows = await tx
          .select()
          .from(miniAppTable)
          .where(eq(miniAppTable.id, input.existingAppId))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) {
          throw new MiniAppProtocolError(
            'not_found',
            `Mini App "${input.existingAppId}" was not found.`,
          );
        }
        const existingVersions = await tx
          .select({ id: miniAppVersionTable.id, version: miniAppVersionTable.version })
          .from(miniAppVersionTable)
          .where(eq(miniAppVersionTable.appId, existing.id))
          .orderBy(desc(miniAppVersionTable.version));
        const highestVersion = existingVersions.reduce(
          (max, entry) => (entry.version > max ? entry.version : max),
          existing.currentVersion,
        );
        const nextVersion = highestVersion + 1;
        const versionId = this.createId();
        const summary = validateMiniAppSummary(input.summary, `Version v${nextVersion}`);

        await tx.insert(miniAppVersionTable).values({
          id: versionId,
          appId: existing.id,
          version: nextVersion,
          html,
          htmlHash,
          summary,
          sourceFileEntryId:
            input.sourceFileEntryId !== undefined
              ? input.sourceFileEntryId
              : existing.sourceFileEntryId,
          restoredFromVersion: null,
          createdAt: now,
        });

        const retention = retainLatestVersions(
          [...existingVersions, { id: versionId, version: nextVersion }],
          MINI_APP_MAX_VERSIONS,
        );
        if (retention.prunedIds.length > 0) {
          await tx
            .delete(miniAppVersionTable)
            .where(inArray(miniAppVersionTable.id, retention.prunedIds));
        }

        const updatedRows = await tx
          .update(miniAppTable)
          .set({
            ...(input.name !== undefined ? { name: validateMiniAppName(input.name) } : {}),
            ...(input.description !== undefined
              ? { description: validateMiniAppDescription(input.description) }
              : {}),
            ...(input.icon !== undefined ? { icon: normalizeMiniAppIcon(input.icon) } : {}),
            ...(input.tone !== undefined ? { tone: normalizeMiniAppTone(input.tone) } : {}),
            ...(input.pinnedToMore !== undefined ? { pinnedToMore: input.pinnedToMore } : {}),
            ...(input.sourceFileEntryId !== undefined
              ? { sourceFileEntryId: input.sourceFileEntryId }
              : {}),
            ...(input.sourceFilename !== undefined ? { sourceFilename: input.sourceFilename } : {}),
            currentVersion: nextVersion,
            latestHtmlHash: htmlHash,
            updatedAt: now,
          })
          .where(eq(miniAppTable.id, existing.id))
          .returning();
        return toMiniAppRecord(updatedRows[0]!);
      }

      const appId = this.createId();
      const versionId = this.createId();
      const name = validateMiniAppName(input.name);
      const description = validateMiniAppDescription(input.description);
      const icon = normalizeMiniAppIcon(input.icon);
      const tone = normalizeMiniAppTone(input.tone);
      const summary = validateMiniAppSummary(input.summary, 'Initial save');

      const insertedApps = await tx
        .insert(miniAppTable)
        .values({
          id: appId,
          name,
          description,
          icon,
          tone,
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
        id: versionId,
        appId,
        version: 1,
        html,
        htmlHash,
        summary,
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
      const existingRows = await tx
        .select()
        .from(miniAppTable)
        .where(eq(miniAppTable.id, appId))
        .limit(1);
      if (!existingRows[0]) {
        throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
      }
      const updated = await tx
        .update(miniAppTable)
        .set({
          ...(patch.name !== undefined ? { name: validateMiniAppName(patch.name) } : {}),
          ...(patch.description !== undefined
            ? { description: validateMiniAppDescription(patch.description) }
            : {}),
          ...(patch.icon !== undefined ? { icon: normalizeMiniAppIcon(patch.icon) } : {}),
          ...(patch.tone !== undefined ? { tone: normalizeMiniAppTone(patch.tone) } : {}),
          ...(patch.pinnedToMore !== undefined ? { pinnedToMore: patch.pinnedToMore } : {}),
          updatedAt: now,
        })
        .where(eq(miniAppTable.id, appId))
        .returning();
      return toMiniAppRecord(updated[0]!);
    });
  }

  async restoreVersion(appId: string, targetVersion: number): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    return this.db.withWriteTx(async (tx) => {
      const appRows = await tx
        .select()
        .from(miniAppTable)
        .where(eq(miniAppTable.id, appId))
        .limit(1);
      const app = appRows[0];
      if (!app) {
        throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
      }
      const versionRows = await tx
        .select()
        .from(miniAppVersionTable)
        .where(eq(miniAppVersionTable.appId, appId))
        .orderBy(desc(miniAppVersionTable.version));
      const snapshots = versionRows.map(toVersionSnapshot);
      const plan = planVersionRollback(snapshots, targetVersion, app.currentVersion);
      const newVersionId = this.createId();

      await tx.insert(miniAppVersionTable).values({
        id: newVersionId,
        appId,
        version: plan.nextVersion,
        html: plan.html,
        htmlHash: plan.htmlHash,
        summary: plan.summary,
        sourceFileEntryId: plan.sourceFileEntryId,
        restoredFromVersion: plan.restoredFromVersion,
        createdAt: now,
      });

      const retention = retainLatestVersions(
        [...versionRows, { id: newVersionId, version: plan.nextVersion }],
        MINI_APP_MAX_VERSIONS,
      );
      if (retention.prunedIds.length > 0) {
        await tx
          .delete(miniAppVersionTable)
          .where(inArray(miniAppVersionTable.id, retention.prunedIds));
      }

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
    const headHtml = decoded.html;
    const headHash = computeContentHash(headHtml);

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
        const entryHtml = entry.version === head.version ? headHtml : entry.html;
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

      const storageTx = createStorageTx(tx);
      const kvEntries = Object.entries(decoded.data.kv);
      if (kvEntries.length > MINI_APP_MAX_KV_KEYS) {
        throw new MiniAppProtocolError('quota_exceeded', 'Imported KV entries exceed quota.');
      }
      for (const [rawKey, rawValue] of kvEntries) {
        await storageTx.setKv(appId, {
          key: validateKvKey(rawKey),
          value: validateJsonValue(rawValue),
          updatedAt: now,
        });
      }

      const tableEntries = Object.entries(decoded.data.tables);
      if (tableEntries.length > MINI_APP_MAX_TABLES) {
        throw new MiniAppProtocolError('quota_exceeded', 'Imported tables exceed quota.');
      }
      for (const [rawTable, rows] of tableEntries) {
        const table = validateTableName(rawTable);
        if (rows.length > MINI_APP_MAX_ROWS_PER_TABLE) {
          throw new MiniAppProtocolError(
            'quota_exceeded',
            `Imported table "${table}" exceeds row quota.`,
          );
        }
        for (const row of rows) {
          await storageTx.upsertTableRow(appId, {
            table,
            id: validateRowId(row.id),
            data: validateJsonObject(row.data),
            createdAt: Number.isFinite(row.createdAt) ? row.createdAt : now,
            updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : now,
          });
        }
      }

      return toMiniAppRecord(inserted[0]!);
    });
  }
}
