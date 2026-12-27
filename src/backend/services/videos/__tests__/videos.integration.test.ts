import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { uninstallTestHost } from '@/backend/core/testHost';
import { fileEntryTable } from '@/backend/data/db/schemas';
import { creationService } from '@/backend/data/services/creation';
import {
  createTestRuntime,
  type TestRuntime,
  waitFor,
} from '@/backend/services/jobs/__tests__/_helpers';
import { jobHandlerEntry } from '@/backend/services/jobs/registry';
import { readVideoTask, VIDEO_JOB_TYPE, type VideoIntent } from '@/shared/contracts/videos';
import { isTerminalStatus } from '@/shared/data/api/schemas/jobs';
import { createUniqueModelId } from '@/shared/data/types/model';

import { createVideosModule } from '..';
import { createVideoGenerateJobHandler, type VideoStorage } from '../tasks/generate';
import type { VideoSession } from '../transport';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const intent: VideoIntent = {
  intentId: '00000000-0000-4000-8000-000000000001',
  request: {
    uniqueModelId: createUniqueModelId('ppio', 'video'),
    mode: 't2v',
    prompt: 'Birds flying',
    inputs: [],
    shots: [],
  },
};
const accountFingerprint = 'a'.repeat(64);
const remote = { kind: 'public', url: 'https://example.com/v.mp4?token=private' } as const;
const output = '00000000-0000-4000-8000-000000000002';
const second = '00000000-0000-4000-8000-000000000003';
let host: TestRuntime;
let sqlite: DatabaseSync;

async function setup() {
  const submit = jest.fn(async () => 'task-01');
  const poll = jest.fn(async () => ({ state: 'ready' as const, artifacts: [remote] }));
  const session: VideoSession = { accountFingerprint, submit, poll };
  const openVideoSession = jest.fn(async () => ({
    ...session,
    destination: {
      provider: 'Sample',
      model: 'video',
      origin: 'https://example.com',
      account: 'Test artifact',
    },
  }));
  const ai = { openVideoSession };
  const storage: VideoStorage = {
    readInputs: async () => new Map(),
    available: async (id) => !!sqlite.prepare('SELECT id FROM file_entry WHERE id=?').get(id),
    async store(_artifact, _prompt, ordinal, reserve) {
      const id = ordinal === 1 ? output : second;
      await reserve(id);
      await insertFile(id);
      return id;
    },
  };
  const handler = createVideoGenerateJobHandler({ ai, storage, creations: creationService });
  sqlite = new DatabaseSync(':memory:');
  host = await createTestRuntime(sqlite, [
    jobHandlerEntry(VIDEO_JOB_TYPE, { ...handler, executionClass: 'foreground-only' }),
  ]);
  const { db, jobService, runtime } = host;
  async function insertFile(id: string) {
    await db.dbService.withWriteTx(async (tx) => {
      await tx.insert(fileEntryTable).values({
        id,
        filename: 'video.mp4',
        mediaType: 'video/mp4',
        provenance: 'generated',
        size: 100,
      });
    });
  }
  const api = createVideosModule({
    ai,
    inspect: async () => [],
    jobs: jobService,
    withWriteTx: (run) => db.dbService.withWriteTx(run),
    enqueue: (tx, input, options) => runtime.enqueueTx(tx, VIDEO_JOB_TYPE, input, options),
    cancel: async (id) => {
      await runtime.cancel(id);
    },
  });
  async function review() {
    const checked = await api.review(intent, new AbortController().signal);
    if (!checked.ok) throw new Error('Fixture review failed');
    return checked;
  }
  return { submit, poll, api, storage, openVideoSession, insertFile, review, session };
}

async function terminal(id: string) {
  await waitFor(async () => {
    const row = await host.jobService.getById(id);
    return !!row && isTerminalStatus(row.status);
  });
  return (await host.jobService.getById(id))!;
}

afterEach(async () => {
  await host?.runtime._doStop();
  await uninstallTestHost();
  sqlite?.close();
});

test('joins taps, commits a single receipt and never persists the signed URL', async () => {
  const { api, submit, review } = await setup();
  const { token } = await review();
  const [a, b] = await Promise.all([api.start(intent, token), api.start(intent, token)]);
  expect(a).toEqual(b);
  const row = await terminal(a.jobId);
  expect(row.status).toBe('completed');
  expect(JSON.stringify(row)).not.toContain('token=private');
  expect(await creationService.getById(intent.intentId)).toMatchObject({
    kind: 'video',
    files: { output: [output] },
  });
  expect(await api.start(intent, token)).toEqual(a);
  expect(submit).toHaveBeenCalledTimes(1);
  await expect(
    api.start({ ...intent, request: { ...intent.request, prompt: 'different' } }, token),
  ).rejects.toThrow();
});

test('losing the submit response leaves an ambiguous checkpoint that cannot resubmit', async () => {
  const { api, submit, review } = await setup();
  const { token } = await review();
  submit.mockRejectedValueOnce(new Error('token=private'));
  const { jobId } = await api.start(intent, token);
  const row = await terminal(jobId);
  expect(row.error?.code).toBe('VIDEO_SUBMISSION_UNKNOWN');
  expect(JSON.stringify(row)).not.toContain('token=private');
  expect(readVideoTask(row)?.canResume).toBe(false);
  await expect(api.resume(jobId)).rejects.toThrow();
  const replay = await host.runtime.enqueue(VIDEO_JOB_TYPE, intent, { metadata: row.metadata });
  expect((await replay.finished).error?.code).toBe('VIDEO_SUBMISSION_UNKNOWN');
  expect(submit).toHaveBeenCalledTimes(1);
});

test('recovers just the missing output by task id after a partial transfer', async () => {
  const { api, storage, poll, submit, review } = await setup();
  const { token } = await review();
  poll.mockResolvedValue({ state: 'ready', artifacts: [remote, remote] });
  const store = storage.store;
  const orders: number[] = [];
  storage.store = async (...args) => {
    orders.push(args[2]);
    if (orders.length === 2) throw new Error('offline');
    return store(...args);
  };
  const first = await terminal((await api.start(intent, token)).jobId);
  expect(readVideoTask(first)?.checkpoint).toMatchObject({ phase: 'downloading', files: [output] });
  expect(await creationService.getById(intent.intentId)).toBeNull();
  const resumed = await terminal((await api.resume(first.id)).jobId);
  expect(resumed.status).toBe('completed');
  expect(orders).toEqual([1, 2, 2]);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(poll).toHaveBeenLastCalledWith('task-01', expect.anything());
});

test('adopts a committed reservation and repairs a missing receipt completely offline', async () => {
  const { insertFile, openVideoSession } = await setup();
  await insertFile(output);
  const job = await host.runtime.enqueue(VIDEO_JOB_TYPE, intent, {
    metadata: {
      video: {
        phase: 'downloading',
        accountFingerprint,
        taskId: 'task-01',
        count: 1,
        files: [],
        reservation: output,
      },
    },
  });
  expect((await job.finished).status).toBe('completed');
  expect(openVideoSession).not.toHaveBeenCalled();
  expect(await creationService.getById(intent.intentId)).toMatchObject({
    files: { output: [output] },
  });
});

test('recovery with an account mismatch neither polls nor submits', async () => {
  const { submit, poll } = await setup();
  const job = await host.runtime.enqueue(VIDEO_JOB_TYPE, intent, {
    metadata: {
      video: {
        phase: 'polling',
        accountFingerprint: 'b'.repeat(64),
        taskId: 'task-01',
      },
    },
  });
  expect((await job.finished).error?.code).toBe('VIDEO_ACCOUNT_CHANGED');
  expect(poll).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

test('reviewing a request is free of submissions and binds the account and payload', async () => {
  const { api, review, session, submit, poll } = await setup();
  const preview = await review();
  expect(preview.destination.origin).toBe('https://example.com');
  expect(JSON.stringify(preview)).not.toContain(accountFingerprint);
  await expect(
    api.start({ ...intent, request: { ...intent.request, prompt: 'sunset' } }, preview.token),
  ).rejects.toThrow('stale');
  session.accountFingerprint = 'b'.repeat(64);
  await expect(api.start(intent, preview.token)).rejects.toThrow('stale');
  expect(submit).not.toHaveBeenCalled();
  expect(poll).not.toHaveBeenCalled();
});

test('repairs an earlier missing file without redownloading later output or resubmitting', async () => {
  const { insertFile, submit, poll, storage } = await setup();
  await insertFile(second);
  poll.mockResolvedValue({ state: 'ready', artifacts: [remote, remote] });
  const store = jest.spyOn(storage, 'store');
  const job = await host.runtime.enqueue(VIDEO_JOB_TYPE, intent, {
    metadata: {
      video: {
        phase: 'downloading',
        accountFingerprint,
        taskId: 'task-01',
        count: 2,
        files: [mockRandomUUID(), second],
      },
    },
  });
  expect((await job.finished).status).toBe('completed');
  expect(store).toHaveBeenCalledTimes(1);
  expect(store.mock.calls[0][2]).toBe(1);
  expect(submit).not.toHaveBeenCalled();
  expect((await creationService.getById(intent.intentId))?.files.output.sort()).toEqual([
    output,
    second,
  ]);
});

test('adopts a reserved repair in its original slot without a network connection', async () => {
  const { insertFile, openVideoSession } = await setup();
  await insertFile(second);
  await insertFile(output);
  const job = await host.runtime.enqueue(VIDEO_JOB_TYPE, intent, {
    metadata: {
      video: {
        phase: 'downloading',
        accountFingerprint,
        taskId: 'task-01',
        count: 2,
        files: [mockRandomUUID(), second],
        reservation: output,
        reservationIndex: 0,
      },
    },
  });
  expect((await job.finished).status).toBe('completed');
  expect(openVideoSession).not.toHaveBeenCalled();
  expect((await creationService.getById(intent.intentId))?.files.output.sort()).toEqual([
    output,
    second,
  ]);
});
