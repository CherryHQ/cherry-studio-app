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
 * The editing state of the shipped mobile painting board. Keeps the submitted
 * recipe, interrupted attempts and legacy placeholders even when there is no
 * successful creation. Normalized results can retain display order and slot
 * bindings here. Membership of their files belongs to creation_file_ref.
 */
export const paintingNodeTable = sqliteTable(
  'painting_node',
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
    orderKeyIndex('painting_node')(t),
    index('painting_node_board_id_idx').on(t.boardId),
    index('painting_node_board_kind_idx').on(t.boardId, t.kind),
  ],
);

export type PaintingNodeRow = typeof paintingNodeTable.$inferSelect;
export type InsertPaintingNodeRow = typeof paintingNodeTable.$inferInsert;
