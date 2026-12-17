import type {
  MiniAppActor,
  MiniAppBadgeTone,
  MiniAppIconId,
  MiniAppJsonObject,
  MiniAppJsonValue,
  MiniAppMutationOp,
  MiniAppUndoInverse,
} from '@cherrystudio/mini-apps';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { createUpdateTimestamps, uuidPrimaryKey } from './_columnHelpers';

/**
 * Saved Mini App metadata.
 * `source_file_entry_id` is intentionally a soft reference (no FK) so trashing or
 * deleting the original HTML file in the library never deletes a saved Mini App.
 */
export const miniAppTable = sqliteTable(
  'mini_app',
  {
    id: uuidPrimaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    icon: text('icon').$type<MiniAppIconId>().notNull().default('sparkles'),
    tone: text('tone').$type<MiniAppBadgeTone>().notNull().default('indigo'),
    pinnedToMore: integer('pinned_to_more', { mode: 'boolean' }).notNull().default(false),
    sourceFileEntryId: text('source_file_entry_id'),
    sourceFilename: text('source_filename'),
    currentVersion: integer('current_version').notNull().default(1),
    latestHtmlHash: text('latest_html_hash').notNull().default(''),
    ...createUpdateTimestamps,
  },
  (t) => [
    index('mini_app_pinned_updated_idx').on(t.pinnedToMore, t.updatedAt),
    index('mini_app_source_file_idx').on(t.sourceFileEntryId),
  ],
);

export type MiniAppRow = typeof miniAppTable.$inferSelect;
export type InsertMiniAppRow = typeof miniAppTable.$inferInsert;

/** Versioned standalone HTML snapshots; retains the newest 10 versions per Mini App. */
export const miniAppVersionTable = sqliteTable(
  'mini_app_version',
  {
    id: uuidPrimaryKey(),
    appId: text('app_id')
      .notNull()
      .references(() => miniAppTable.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    html: text('html').notNull(),
    htmlHash: text('html_hash').notNull(),
    summary: text('summary').notNull().default(''),
    sourceFileEntryId: text('source_file_entry_id'),
    restoredFromVersion: integer('restored_from_version'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('mini_app_version_app_version_uniq').on(t.appId, t.version),
    index('mini_app_version_app_created_idx').on(t.appId, t.createdAt),
  ],
);

export type MiniAppVersionRow = typeof miniAppVersionTable.$inferSelect;
export type InsertMiniAppVersionRow = typeof miniAppVersionTable.$inferInsert;

/** Isolated per-appId key-value storage. */
export const miniAppKvTable = sqliteTable(
  'mini_app_kv',
  {
    appId: text('app_id')
      .notNull()
      .references(() => miniAppTable.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).$type<MiniAppJsonValue>().notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.key] })],
);

export type MiniAppKvRow = typeof miniAppKvTable.$inferSelect;
export type InsertMiniAppKvRow = typeof miniAppKvTable.$inferInsert;

/** Isolated per-appId lightweight JSON document tables. */
export const miniAppTableRowTable = sqliteTable(
  'mini_app_table_row',
  {
    appId: text('app_id')
      .notNull()
      .references(() => miniAppTable.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    rowId: text('row_id').notNull(),
    data: text('data', { mode: 'json' }).$type<MiniAppJsonObject>().notNull(),
    ...createUpdateTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.tableName, t.rowId] }),
    index('mini_app_table_row_app_table_updated_idx').on(t.appId, t.tableName, t.updatedAt),
  ],
);

export type MiniAppTableRowRow = typeof miniAppTableRowTable.$inferSelect;
export type InsertMiniAppTableRowRow = typeof miniAppTableRowTable.$inferInsert;

/** Ordered per-appId mutation ledger storing deterministic undo inverses. */
export const miniAppMutationLogTable = sqliteTable(
  'mini_app_mutation_log',
  {
    id: uuidPrimaryKey(),
    appId: text('app_id')
      .notNull()
      .references(() => miniAppTable.id, { onDelete: 'cascade' }),
    actor: text('actor').$type<MiniAppActor>().notNull(),
    summary: text('summary').notNull(),
    op: text('op', { mode: 'json' }).$type<MiniAppMutationOp>().notNull(),
    inverse: text('inverse', { mode: 'json' }).$type<MiniAppUndoInverse>().notNull(),
    undoneAt: integer('undone_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('mini_app_mutation_log_app_created_idx').on(t.appId, t.createdAt)],
);

export type MiniAppMutationLogRow = typeof miniAppMutationLogTable.$inferSelect;
export type InsertMiniAppMutationLogRow = typeof miniAppMutationLogTable.$inferInsert;
