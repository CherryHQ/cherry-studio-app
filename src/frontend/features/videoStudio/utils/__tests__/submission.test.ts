import { randomUUID as mockRandomUUID } from 'node:crypto';

import { readVideoTask, type VideoCheckpoint, type VideoTask } from '@/shared/contracts/videos';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';
import type { Creation } from '@/shared/data/types/creation';
import { createUniqueModelId } from '@/shared/data/types/model';

import { draftVideo, emptyBoard, insertNode } from '../board';
import {
  candidate,
  enqueueReviewed,
  proposal,
  recipeFromReceipt,
  recordSubmissions,
  restoreTask,
  type Reviewed,
} from '../submission';
import { taskState, visibleOutputs } from '../taskState';
import { versionsFor } from '../versions';

jest.mock('uuid', () => ({ v7: mockRandomUUID, v4: mockRandomUUID }));
const uniqueModelId = createUniqueModelId('provider', 'model');
const text = { kind: 'text' as const, id: mockRandomUUID(), x: 0, y: 0, text: 'Heading west' };
const source = draftVideo(
  { x: 300, y: 0 },
  { uniqueModelId, prompt: 'stale', textId: text.id, mode: 't2v', inputs: [], shots: [] },
);
const board = insertNode(insertNode(emptyBoard('Board'), text), source);
const plan = proposal(source, board)!;
const receipt: Creation = {
  id: mockRandomUUID(),
  providerId: 'provider',
  modelId: uniqueModelId,
  kind: 'video',
  prompt: 'Heading west',
  files: { input: [mockRandomUUID()], output: [mockRandomUUID()] },
  orderKey: 'a',
  createdAt: '',
  updatedAt: '',
};
function order(): Reviewed {
  return {
    ...candidate(plan),
    review: {
      ok: true,
      token: 'review',
      destination: { provider: 'p', model: 'm', origin: 'https://example.com', account: 'sample' },
      files: [],
    },
  };
}
const fingerprint = 'a'.repeat(64);
function task(checkpoint: VideoCheckpoint, status: JobSnapshot['status'] = 'failed'): VideoTask {
  const job: JobSnapshot = {
    id: mockRandomUUID(),
    status,
    type: 'video.generate',
    createdAt: '',
    updatedAt: '',
    scheduledAt: '',
    priority: 0,
    queue: 'video',
    idempotencyKey: null,
    startedAt: null,
    finishedAt: null,
    attempt: 1,
    maxAttempts: 1,
    input: { intentId: receipt.id, request: plan.request },
    output: null,
    error: null,
    cancelRequested: false,
    cancelRequestedAt: null,
    parentId: null,
    timeoutMs: null,
    metadata: { video: checkpoint },
  };
  return readVideoTask(job)!;
}
test('each approved candidate has its own intent, locks the actual prompt and preserves lineage', () => {
  const a = order(),
    b = order();
  expect(a.intentId).not.toBe(b.intentId);
  const next = recordSubmissions(
    board,
    [a, b].map((item) => ({ ...item, jobId: mockRandomUUID() })),
  );
  expect(next.nodes).toHaveLength(3);
  expect(next.nodes[1]).toMatchObject({
    id: source.id,
    recipe: { prompt: text.text },
    run: { intentId: a.intentId },
  });
  expect(next.nodes[2]).toMatchObject({ seriesId: source.id, run: { intentId: b.intentId } });
  expect(next.nodes[2].id).not.toEqual(source.id);
  expect(source.run).toBeUndefined();
});

test('stops on a failed admission without automatically duplicating earlier charges', async () => {
  const orders = [order(), order(), order()];
  const start = jest.fn(async () => ({ jobId: mockRandomUUID() }));
  start
    .mockResolvedValueOnce({ jobId: mockRandomUUID() })
    .mockRejectedValueOnce(new Error('stale'));
  const accepted = await enqueueReviewed(orders, start, new AbortController().signal);
  expect(start).toHaveBeenCalledTimes(2);
  expect(accepted.map((item) => item.intentId)).toEqual([orders[0].intentId]);
  expect(start).toHaveBeenCalledWith(
    { intentId: orders[0].intentId, request: plan.request },
    'review',
  );
});

test('a lost acknowledgement stays uncertain even when the local job was cancelled', () => {
  const row = task({ phase: 'submitting', accountFingerprint: fingerprint }, 'cancelled');
  expect(taskState(row)).toBe('uncertain');
  expect(row.canResume).toBe(false);
  expect(taskState(row, receipt)).toBe('saved');
});

test('partial results remain downloadable and restored tasks are not duplicated', () => {
  const row = task({
    phase: 'downloading',
    accountFingerprint: fingerprint,
    taskId: 'cloud',
    count: 2,
    files: receipt.files.output,
  });
  expect(taskState(row)).toBe('partial');
  expect(visibleOutputs(row)).toEqual(receipt.files.output);
  expect(row.canResume).toBe(true);
  const added = restoreTask(board, row, { x: 0, y: 300 });
  expect(restoreTask(added, row, { x: 0, y: 0 }).nodes).toBe(added.nodes);
  expect(recipeFromReceipt(receipt).inputs).toEqual([]);
});

test('deleting a receipt or its output never restores files from the last completed checkpoint', () => {
  const row = task(
    {
      phase: 'downloading',
      accountFingerprint: fingerprint,
      taskId: 'cloud',
      count: 1,
      files: receipt.files.output,
    },
    'completed',
  );
  const missing = { ...receipt, files: { ...receipt.files, output: [] } };
  expect(taskState(undefined, missing)).toBe('recorded');
  expect(visibleOutputs(row, missing)).toEqual([]);
  expect(visibleOutputs(row)).toEqual([]);
  expect(visibleOutputs(undefined, receipt)).toEqual(receipt.files.output);
});

test('compare only sibling takes with live output membership, even when prompts match', () => {
  const submissions = [order(), order(), order()].map((item) => ({
    ...item,
    jobId: mockRandomUUID(),
  }));
  const next = recordSubmissions(board, submissions);
  const receipts = new Map<string, Creation>(
    submissions.map(({ intentId }) => [
      intentId,
      { ...receipt, id: intentId, files: { input: [], output: [mockRandomUUID()] } },
    ]),
  );
  const other = draftVideo({ x: 400, y: 400 }, source.recipe);
  const foreign = { ...other, run: { intentId: receipt.id, jobId: mockRandomUUID() } };
  const combined = insertNode(next, foreign);
  receipts.set(receipt.id, { ...receipt, files: { input: [], output: [mockRandomUUID()] } });
  receipts.delete(submissions[2].intentId);
  expect(versionsFor(combined, receipts, source.id).map((take) => take.receipt.id)).toEqual(
    submissions.slice(0, 2).map((item) => item.intentId),
  );
  expect(versionsFor(combined, receipts, foreign.id)).toHaveLength(1);
});
