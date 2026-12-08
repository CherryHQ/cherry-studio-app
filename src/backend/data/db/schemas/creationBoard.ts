import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { createUpdateTimestamps, uuidPrimaryKey } from './_columnHelpers';

/**
 * Creation board — the long-lived canvas that threads generations together.
 *
 * Each creation row belongs to exactly one board. Edges between generations
 * are derived rather than stored: within a board, a creation whose input file
 * is another creation's output was made from it. `focusCreationId` remembers
 * the node the user last looked at so reopening the board lands there; it is a
 * plain id rather than a foreign key because deleting that node must not
 * cascade.
 */
export const creationBoardTable = sqliteTable('creation_board', {
  id: uuidPrimaryKey(),
  title: text().notNull(),
  focusCreationId: text('focus_creation_id'),
  ...createUpdateTimestamps,
});

export type CreationBoardRow = typeof creationBoardTable.$inferSelect;
export type InsertCreationBoardRow = typeof creationBoardTable.$inferInsert;
