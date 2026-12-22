import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  primaryKey,
  uniqueIndex,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

import type { MiniAppManifest, MiniAppPermissionLeaf, MiniAppSource } from '@/shared/miniApp';

import { createUpdateTimestamps, orderKeyColumns, uuidPrimaryKey } from './_columnHelpers';

// Keep the desktop catalog, installation and grant identities separate. Mobile
// only installs packaged apps and has no preset sites or rollback snapshots.
export const miniAppTable = sqliteTable('mini_app', {
  appId: text('app_id').primaryKey(),
  kind: text().$type<'app'>().notNull().default('app'),
  name: text().notNull(),
  url: text().notNull(),
  status: text().$type<'enabled' | 'pinned'>().notNull().default('enabled'),
  ...orderKeyColumns,
  lastOpenedAt: integer(),
  ...createUpdateTimestamps,
});

const owner = () =>
  text('app_id')
    .notNull()
    .references(() => miniAppTable.appId, { onDelete: 'cascade' });

export const miniAppInstallationTable = sqliteTable(
  'mini_app_installation',
  {
    appId: owner().primaryKey(),
    version: text().notNull(),
    contentHash: text().notNull(),
    source: text().$type<'file' | 'url'>().notNull(),
    sourceUrl: text(),
    sourceOrigin: text(),
    sourceOriginCn: text(),
    manifestJson: text({ mode: 'json' }).$type<MiniAppManifest>().notNull(),
    consentedDeclaredJson: text({ mode: 'json' }).$type<MiniAppPermissionLeaf[]>().notNull(),
    aiModelId: text(),
    aiQuickModelId: text(),
    ...createUpdateTimestamps,
    // Generated keys locate the immutable archive and independently resettable private files.
    packageKey: text().notNull(),
    dataKey: text().notNull(),
    localSourceJson: text({ mode: 'json' }).$type<Exclude<MiniAppSource, { kind: 'url' }>>(),
    iconDataUrl: text(),
    packageSizeBytes: integer().notNull(),
    packageUpdatedAt: integer().notNull(),
  },
  (t) => [
    uniqueIndex('mini_app_installation_packageKey_unique').on(t.packageKey),
    uniqueIndex('mini_app_installation_dataKey_unique').on(t.dataKey),
    check(
      'mai_source_consistency',
      sql`(${t.source} = 'file' and ${t.sourceUrl} is null and ${t.sourceOrigin} is null and ${t.sourceOriginCn} is null) or (${t.source} = 'url' and ${t.sourceUrl} is not null and ${t.sourceOrigin} is not null)`,
    ),
  ],
);

export const miniAppGrantTable = sqliteTable(
  'mini_app_grant',
  {
    id: uuidPrimaryKey(),
    appId: owner(),
    permission: text().$type<MiniAppPermissionLeaf>().notNull(),
    grantedVersion: text().notNull(),
    ...createUpdateTimestamps,
  },
  (t) => [uniqueIndex('mag_app_permission_unique_idx').on(t.appId, t.permission)],
);

export const miniAppStorageTable = sqliteTable(
  'mini_app_storage',
  {
    appId: owner(),
    key: text().notNull(),
    value: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.key] })],
);

export const miniAppRecordTable = sqliteTable(
  'mini_app_record',
  {
    appId: owner(),
    collection: text().notNull(),
    id: text().notNull(),
    data: text({ mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    ...createUpdateTimestamps,
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.collection, t.id] }),
    check('mini_app_record_object', sql`json_valid(${t.data}) AND json_type(${t.data}) = 'object'`),
  ],
);

export type MiniAppRow = typeof miniAppTable.$inferSelect;
export type InsertMiniAppRow = typeof miniAppTable.$inferInsert;
export type MiniAppInstallationRow = typeof miniAppInstallationTable.$inferSelect;
export type InsertMiniAppInstallationRow = typeof miniAppInstallationTable.$inferInsert;
export type MiniAppGrantRow = typeof miniAppGrantTable.$inferSelect;
export type InsertMiniAppGrantRow = typeof miniAppGrantTable.$inferInsert;
export type MiniAppStorageRow = typeof miniAppStorageTable.$inferSelect;
export type InsertMiniAppStorageRow = typeof miniAppStorageTable.$inferInsert;
export type MiniAppRecordRow = typeof miniAppRecordTable.$inferSelect;
export type InsertMiniAppRecordRow = typeof miniAppRecordTable.$inferInsert;
