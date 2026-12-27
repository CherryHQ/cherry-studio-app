import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { creationTable } from '@/backend/data/db/schemas/creation';
import { paintingNodeTable } from '@/backend/data/db/schemas/paintingNode';

import { paintingService } from '../painting';
import { createTestDb, type TestDb } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

describe('writes against a deleted resource', () => {
  let sqlite: DatabaseSync;
  let db: TestDb;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    db = createTestDb(sqlite);
    await installTestHost({ DbService: db.dbService });
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  it('refuses to persist generated outputs onto a deleted painting receipt', async () => {
    const painting = await paintingService.create({
      modelId: 'openai::image-1',
      prompt: 'draw',
      providerId: 'openai',
    });
    await paintingService.deleteMany([painting.id]);

    await expect(paintingService.replaceOutputs(painting.id, [])).rejects.toThrow();
    expect(await db.database.select().from(paintingNodeTable)).toHaveLength(0);
    expect(await db.database.select().from(creationTable)).toHaveLength(0);
  });
});
