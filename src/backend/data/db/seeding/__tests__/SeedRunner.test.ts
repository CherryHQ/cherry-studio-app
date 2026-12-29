import type { DbService } from '../../DbService';
import type { DatabaseSeeder } from '../types';

jest.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: jest.fn(),
      info: jest.fn(),
    }),
  },
}));

jest.mock('@/backend/data/db/schemas/appState', () => ({
  appStateTable: {
    description: 'description',
    key: 'key',
    updatedAt: 'updatedAt',
    value: 'value',
  },
}));

const { SeedRunner } = jest.requireActual('../SeedRunner') as typeof import('../SeedRunner');

type JournalRow = {
  description?: string;
  key: string;
  value: unknown;
};
type FakeDbService = DbService & {
  journals: Map<string, JournalRow>;
};

describe('SeedRunner', () => {
  test('runs a new seeder and writes its journal', async () => {
    const dbService = createFakeDbService();
    let runCount = 0;
    const seeder = createSeeder('test-seed', 'v1', async () => {
      runCount += 1;
    });

    await new SeedRunner(dbService).runAll([seeder]);

    expect(runCount).toBe(1);
    expect(dbService.journals.get('seed:test-seed')).toMatchObject({
      description: 'Test seed description',
      key: 'seed:test-seed',
      value: { version: 'v1' },
    });
  });

  test('skips a seeder when the recorded version matches', async () => {
    const dbService = createFakeDbService();
    let runCount = 0;
    const seeder = createSeeder('test-seed', 'v1', async () => {
      runCount += 1;
    });
    const runner = new SeedRunner(dbService);

    await runner.runAll([seeder]);
    await runner.runAll([seeder]);

    expect(runCount).toBe(1);
  });

  test('provides the last successful version when a seeder changes', async () => {
    const dbService = createFakeDbService();
    const run = jest.fn(async () => {});
    const runner = new SeedRunner(dbService);
    const seed = { name: 'test-seed', description: 'Test seed description', run };

    await runner.runAll([{ ...seed, version: 'v1' }]);
    await runner.runAll([{ ...seed, version: 'v2' }]);

    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenNthCalledWith(1, dbService, undefined);
    expect(run).toHaveBeenNthCalledWith(2, dbService, 'v1');
    expect(dbService.journals.get('seed:test-seed')?.value).toEqual({ version: 'v2' });
  });

  test('does not write a journal when a seeding pass fails', async () => {
    const dbService = createFakeDbService();
    const runner = new SeedRunner(dbService);

    await expect(
      runner.runAll([
        createSeeder('failing-seed', 'v1', async () => {
          throw new Error('seed failed');
        }),
      ]),
    ).rejects.toThrow('seed failed');

    expect(dbService.journals.get('seed:failing-seed')).toBeUndefined();
  });
});

function createSeeder(
  name: string,
  version: string,
  run: (dbService: FakeDbService) => Promise<void>,
): DatabaseSeeder {
  return {
    description: 'Test seed description',
    name,
    run: async (dbService) => run(dbService as FakeDbService),
    version,
  };
}

function createFakeDbService() {
  const journals = new Map<string, JournalRow>();

  const db = {
    journals,
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(Array.from(journals.values())),
      }),
    }),
    insert: () => ({
      values: (row: JournalRow) => ({
        onConflictDoNothing: () => {
          if (!journals.has(row.key)) {
            journals.set(row.key, row);
          }

          return Promise.resolve();
        },
        onConflictDoUpdate: ({ set }: { set: Partial<JournalRow> }) => {
          journals.set(row.key, {
            ...row,
            ...set,
            key: row.key,
          });

          return Promise.resolve();
        },
      }),
    }),
  };

  return {
    journals,
    withReadDb: (run: (reader: typeof db) => Promise<unknown>) => run(db),
    withWriteTx: (callback: (tx: typeof db) => Promise<unknown>) => callback(db),
  } as unknown as FakeDbService;
}
