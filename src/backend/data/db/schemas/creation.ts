import { index, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type {
  CreationAnnotationSnapshot,
  CreationKind,
  CreationStatus,
  PaintingFiles,
} from '@/shared/data/types/painting';

import {
  createUpdateTimestamps,
  orderKeyColumns,
  orderKeyIndex,
  uuidPrimaryKey,
} from './_columnHelpers';
import { creationBoardTable } from './creationBoard';

/**
 * Creation row — a durable media generation node on a creation board.
 *
 * `files` holds the entry ids the creation points at, the same way a message
 * carries its file parts: the creation owns its own file list rather than
 * deriving it from association rows. `params` and `annotations` persist the
 * submitted recipe so retries, edits after failure, and remixes stay lossless
 * even after durable job records are garbage-collected. Live running state is
 * owned by the job runtime (`status` only persists terminal outcomes).
 */
export const creationTable = sqliteTable(
  'creation',
  {
    id: uuidPrimaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => creationBoardTable.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<CreationKind>().notNull().default('image'),
    providerId: text('provider_id').notNull(),
    modelId: text('model_id'),
    mode: text('mode'),
    prompt: text().notNull(),
    brief: text(),
    params: text('params', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    annotations: text('annotations', { mode: 'json' }).$type<CreationAnnotationSnapshot | null>(),
    files: text({ mode: 'json' })
      .$type<PaintingFiles>()
      .notNull()
      .default({ input: [], output: [] }),
    canvasX: real('canvas_x'),
    canvasY: real('canvas_y'),
    canvasW: real('canvas_w'),
    status: text('status').$type<CreationStatus | null>(),
    groupId: text('group_id'),
    ...orderKeyColumns,
    ...createUpdateTimestamps,
  },
  (t) => [
    orderKeyIndex('creation')(t),
    index('creation_board_id_idx').on(t.boardId),
    index('creation_board_kind_idx').on(t.boardId, t.kind),
  ],
);

export type CreationRow = typeof creationTable.$inferSelect;
export type InsertCreationRow = typeof creationTable.$inferInsert;
