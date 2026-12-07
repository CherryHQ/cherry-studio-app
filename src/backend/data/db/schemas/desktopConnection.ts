import type {
  DirectEndpoint,
  RelayEndpoint,
  RemoteAuthorization,
} from '@cherrystudio/remote-protocol';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { createUpdateTimestamps } from './_columnHelpers';

/** A desktop paired over remote access; grants name the capabilities the desktop user approved. */
export const desktopConnectionTable = sqliteTable('desktop_connection', {
  id: text().primaryKey(),
  name: text().notNull(),
  // Mobile-local display override, retained independently of desktop pairing metadata.
  alias: text(),
  deviceId: text('device_id').notNull(),
  desktopIdentity: text('desktop_identity').notNull(),
  configuredEndpoints: text('configured_endpoints', { mode: 'json' })
    .$type<DirectEndpoint[]>()
    .notNull()
    .default([]),
  learnedEndpoints: text('learned_endpoints', { mode: 'json' })
    .$type<DirectEndpoint[]>()
    .notNull()
    .default([]),
  relay: text('relay', { mode: 'json' }).$type<RelayEndpoint>(),
  grants: text({ mode: 'json' }).$type<RemoteAuthorization['grants']>().notNull(),
  status: text().$type<'needs-repair' | 'paired'>().notNull().default('paired'),
  lastFetchedAt: integer('last_fetched_at'),
  ...createUpdateTimestamps,
});

export type DesktopConnectionRow = typeof desktopConnectionTable.$inferSelect;
export type InsertDesktopConnectionRow = typeof desktopConnectionTable.$inferInsert;
