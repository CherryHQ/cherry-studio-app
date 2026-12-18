import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { DbService } from '@/backend/data/db/DbService';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

import { JobService } from '../JobService';

const job = {
  id: 'delayed-job',
  input: {},
  queue: 'painting',
  scheduledAt: 1234,
  status: 'delayed',
  type: 'painting.generate',
};

describe('JobService read isolation', () => {
  const jobs = new JobService();
  let db: DbService;
  let store: ReturnType<typeof createServiceTestDatabase>;

  beforeEach(async () => {
    store = createServiceTestDatabase();
    db = new DbService();
    // Use the production reader/writer queue with the test store's single SQLite connection.
    Object.assign(db, {
      connection: {
        db: store.database,
        sqlite: { execAsync: async (sql: string) => store.sqlite.exec(sql) },
      },
    });
    await installTestHost({ DbService: db });
  });

  afterEach(async () => {
    await uninstallTestHost();
    store.sqlite.close();
  });

  it('holds all five standalone reads behind a write and hides rolled-back rows', async () => {
    await jobs.create({ ...job, id: 'committed', scheduledAt: 2000 });
    const inserted = Promise.withResolvers<void>();
    const rollback = Promise.withResolvers<void>();
    const write = db.withWriteTx(async (tx) => {
      await jobs.createTx(tx, job);
      inserted.resolve();
      await rollback.promise;
      throw new Error('rollback');
    });
    await inserted.promise;

    const read = jest.spyOn(db, 'withReadDb');
    const select = jest.spyOn(store.database, 'select');
    const results = Promise.all([
      jobs.list({ status: ['delayed'], limit: 1, offset: 0 }),
      jobs.getById(job.id),
      jobs.getActiveByType(job.type),
      jobs.getStaleActive(),
      jobs.earliestDelayedAt(),
    ]);
    try {
      expect(select).not.toHaveBeenCalled();
    } finally {
      rollback.resolve();
      await expect(write).rejects.toThrow('rollback');
    }
    const committed = [{ id: 'committed' }];
    await expect(results).resolves.toMatchObject([committed, null, committed, committed, 2000]);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('uses the supplied connection for transaction reads without re-entering either read gate', async () => {
    const read = jest.spyOn(db, 'withRead').mockRejectedValue(new Error('nested read'));
    const readDb = jest.spyOn(db, 'withReadDb').mockRejectedValue(new Error('nested read'));
    await db.withWriteTx(async (tx) => {
      await jobs.createTx(tx, { ...job, idempotencyKey: 'retry' });
      expect(await jobs.getActiveByTypeTx(tx, job.type)).toMatchObject([{ id: job.id }]);
      expect(await jobs.findActiveByIdempotencyKeyTx(tx, 'retry')).toMatchObject({ id: job.id });
      expect(await jobs.getRowByIdTx(tx, job.id)).toMatchObject({ id: job.id });
    });
    expect(read).not.toHaveBeenCalled();
    expect(readDb).not.toHaveBeenCalled();
  });
});
