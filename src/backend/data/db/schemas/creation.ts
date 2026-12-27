import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { CreationKind } from '@/shared/data/types/creation';

import {
  createUpdateTimestamps,
  orderKeyColumns,
  orderKeyIndex,
  uuidPrimaryKey,
} from './_columnHelpers';
import { fileEntryTable } from './file';

/** Desktop-compatible receipt. An in-flight attempt is never a creation. */
export const creationTable = sqliteTable(
  'creation',
  {
    id: uuidPrimaryKey(),
    kind: text().$type<CreationKind>().notNull(),
    providerId: text().notNull(),
    modelId: text(),
    prompt: text().notNull(),
    ...orderKeyColumns,
    ...createUpdateTimestamps,
  },
  (t) => [orderKeyIndex('creation')(t)],
);

/** Membership only. Frame roles and ordering require an explicit editing source. */
export const creationFileRefTable = sqliteTable(
  'creation_file_ref',
  {
    id: uuidPrimaryKey(),
    fileEntryId: text()
      .notNull()
      .references(() => fileEntryTable.id, { onDelete: 'cascade' }),
    sourceId: text()
      .notNull()
      .references(() => creationTable.id, { onDelete: 'cascade' }),
    role: text().$type<'input' | 'output'>().notNull(),
    ...createUpdateTimestamps,
  },
  (t) => [
    index('crfr_entry_id_idx').on(t.fileEntryId),
    index('crfr_source_id_idx').on(t.sourceId),
    uniqueIndex('crfr_unique_idx').on(t.fileEntryId, t.sourceId, t.role),
    check('crfr_role_check', sql`${t.role} IN ('input', 'output')`),
  ],
);

export type CreationRow = typeof creationTable.$inferSelect;
export type InsertCreationRow = typeof creationTable.$inferInsert;
export type CreationFileRefRow = typeof creationFileRefTable.$inferSelect;
export type InsertCreationFileRefRow = typeof creationFileRefTable.$inferInsert;
