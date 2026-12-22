import { DbService } from '@/backend/data/db/DbService';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

/** Use the real reader/writer queue over one migrated in-memory SQLite connection. */
export function createQueuedTestDb() {
  const { database, sqlite } = createServiceTestDatabase();
  const dbService = new DbService();
  Object.assign(dbService, {
    connection: {
      db: database,
      sqlite: {
        execAsync: async (sql: string) => sqlite.exec(sql),
        getFirstAsync: async (sql: string) => sqlite.prepare(sql).get(),
      },
    },
  });
  return { database, dbService, sqlite };
}
