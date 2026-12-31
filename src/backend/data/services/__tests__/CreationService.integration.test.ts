import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { fileEntryTable, jobTable } from '@/backend/data/db/schemas';
import { VIDEO_JOB_TYPE, videoJobKey } from '@/shared/contracts/videos';

import { creationService } from '../creation';
import { paintingService } from '../painting';
import { createTestDb, type TestDb } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

let db: TestDb;
const video = {
  id: 'generation',
  providerId: 'island',
  modelId: 'tide',
  prompt: 'Slow pan',
  kind: 'video' as const,
  files: { input: ['first', 'first'], output: ['out'] },
};
beforeEach(async () => {
  db = createTestDb(new DatabaseSync(':memory:'));
  await installTestHost({ DbService: db.dbService });
  await db.database.insert(fileEntryTable).values(
    ['first', 'out', 'alternate'].map((id) => ({
      id,
      filename: id + '.mp4',
      mediaType: 'video/mp4',
      size: 42,
    })),
  );
});
afterEach(async () => {
  await uninstallTestHost();
  db.sqlite.close();
});

it('settles a repeated callback once, rejects an unrelated result, and reads file membership independently of the job', async () => {
  const receipt = await creationService.create(video);
  expect(receipt).toMatchObject({
    modelId: 'island::tide',
    files: { input: ['first'], output: ['out'] },
  });
  await expect(creationService.create(video)).resolves.toEqual(receipt);
  await expect(
    creationService.create({ ...video, files: { input: [], output: ['alternate'] } }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM creation_file_ref').get()).toEqual({ n: 2 });
  db.sqlite.exec("DELETE FROM file_entry WHERE id='out'");
  await expect(creationService.getById(video.id)).resolves.toMatchObject({
    files: { input: ['first'], output: [] },
  });
});

it('uses board order for surviving file members and does not restore a removed reference', async () => {
  const draft = await paintingService.create({
    providerId: 'island',
    modelId: 'image',
    prompt: 'Two images',
    inputFileIds: ['out', 'first'],
  });
  await paintingService.replaceOutputs(draft.id, ['out', 'alternate']);
  await expect(paintingService.getById(draft.id)).resolves.toMatchObject({
    files: { input: ['out', 'first'], output: ['out', 'alternate'] },
  });
  db.sqlite
    .prepare('UPDATE painting_node SET files = ? WHERE id = ?')
    .run(
      JSON.stringify({ input: ['first', 'out'], output: ['alternate', 'first', 'out', 'out'] }),
      draft.id,
    );
  await expect(paintingService.getById(draft.id)).resolves.toMatchObject({
    files: { input: ['first', 'out'], output: ['alternate', 'out'] },
  });
  db.sqlite.exec("DELETE FROM file_entry WHERE id='out'");
  await expect(paintingService.getById(draft.id)).resolves.toMatchObject({
    files: { input: ['first'], output: ['alternate'] },
  });
});

it('publishes neither half of a failed write', async () => {
  const changed = jest.fn();
  const unsubscribe = subscribeDataApiChanges(changed);
  try {
    db.failWriteTxCommit(new Error('disk full'));
    await expect(creationService.create(video)).rejects.toThrow('disk full');
    expect(changed).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
  await expect(
    creationService.create({ ...video, files: { ...video.files, output: ['missing'] } }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(creationService.getById(video.id)).resolves.toBeNull();
  expect(db.sqlite.prepare('SELECT * FROM creation_file_ref').all()).toEqual([]);
});

it('paginates by order key with a stable tie breaker and filters by kind and provider', async () => {
  await creationService.create(video);
  await creationService.create({ ...video, id: 'second' });
  await creationService.create({ ...video, id: 'other', providerId: 'other' });
  db.sqlite.exec("UPDATE creation SET order_key = 'a0'");
  const query = { kind: 'video' as const, providerId: 'island', limit: 1 };
  const first = await creationService.listByCursor(query);
  expect(first.items.map((row) => row.id)).toEqual(['generation']);
  expect(first.nextCursor).toBeDefined();
  const last = await creationService.listByCursor({ ...query, cursor: first.nextCursor });
  expect(last.items.map((row) => row.id)).toEqual(['second']);
  expect(last.nextCursor).toBeUndefined();
});

it('keeps a board draft out of history, publishes on success, then removes only its own receipt', async () => {
  const draft = await paintingService.create({
    providerId: 'island',
    modelId: 'image',
    prompt: 'coast',
    inputFileIds: ['first'],
    slots: { firstFrame: 'first' },
  });
  await expect(creationService.getById(draft.id)).resolves.toBeNull();
  await paintingService.replaceOutputs(draft.id, ['out']);
  await expect(paintingService.replaceOutputs(draft.id, ['out'])).resolves.toMatchObject({
    files: { input: ['first'], output: ['out'] },
  });
  const { items } = await creationService.listByCursor({ kind: 'image' });
  expect(items).toMatchObject([{ id: draft.id, files: { input: ['first'], output: ['out'] } }]);
  await expect(paintingService.getById(draft.id)).resolves.toMatchObject({
    files: { input: ['first'], output: ['out'], slots: { firstFrame: 'first' } },
  });
  await expect(paintingService.findByOutputFile('out')).resolves.toMatchObject({ id: draft.id });
  expect((await paintingService.listBoardsByCursor()).items[0].imageCount).toEqual(1);
  await creationService.create(video);
  db.sqlite.exec("DELETE FROM file_entry WHERE id='first'");
  await expect(paintingService.getById(draft.id)).resolves.toMatchObject({
    status: 'succeeded',
    files: { input: [], output: ['out'] },
  });
  await paintingService.deleteBoard(draft.boardId);
  await expect(creationService.getById(draft.id)).resolves.toBeNull();
  await expect(creationService.getById(video.id)).resolves.toMatchObject({
    files: { output: ['out'] },
  });
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM file_entry').get()).toEqual({ n: 2 });
});

it('only attributes a video through a unique confirmed output relationship', async () => {
  await creationService.create(video);
  await expect(creationService.findUniqueVideoByOutput('first')).resolves.toBeNull();
  await expect(creationService.findUniqueVideoByOutput('out')).resolves.toMatchObject({
    id: video.id,
  });
  await creationService.create({ ...video, id: 'other' });
  await expect(creationService.findUniqueVideoByOutput('out')).resolves.toBeNull();
});

it('deletes only the chosen video receipt and its memberships after finalization', async () => {
  await creationService.create(video);
  await creationService.create({ ...video, id: 'other' });
  await db.database.insert(jobTable).values({
    id: 'active',
    type: VIDEO_JOB_TYPE,
    queue: 'generation',
    idempotencyKey: videoJobKey(video.id),
    input: {},
    scheduledAt: 0,
    status: 'running',
  });
  await expect(creationService.deleteVideo(video.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  db.sqlite.exec("UPDATE job SET status='completed' WHERE id='active'");
  await creationService.deleteVideo(video.id);
  await expect(creationService.getById(video.id)).resolves.toBeNull();
  await expect(creationService.getById('other')).resolves.toMatchObject({
    files: { input: ['first'], output: ['out'] },
  });
  expect(db.sqlite.prepare('SELECT DISTINCT source_id FROM creation_file_ref').all()).toEqual([
    { source_id: 'other' },
  ]);
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM file_entry').get()).toEqual({ n: 3 });
  expect(db.sqlite.prepare('SELECT id FROM job').all()).toEqual([{ id: 'active' }]);
});

it('does not let video history orphan a painting or remove an image', async () => {
  const painting = await paintingService.create({
    kind: 'video',
    providerId: 'island',
    modelId: 'tide',
    prompt: 'legacy',
  });
  await paintingService.replaceOutputs(painting.id, ['out']);
  await expect(creationService.deleteVideo(painting.id)).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  await creationService.create({ ...video, kind: 'image' });
  await expect(creationService.deleteVideo(video.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(creationService.getById(painting.id)).resolves.toMatchObject({ kind: 'video' });
  await expect(creationService.getById(video.id)).resolves.toMatchObject({ kind: 'image' });
});
