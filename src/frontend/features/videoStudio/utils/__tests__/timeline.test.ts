import { randomUUID as mockRandomUUID } from 'node:crypto';

import type { VideoBoard } from '@/shared/data/types/videoBoard';
import { clipDuration } from '@/shared/data/types/videoEditing';

import { emptyBoard } from '../board';
import { changeDocument, hasEdits, openDocument } from '../document';
import { fullClip } from '../storyboard';
import { deliveryPlan, layoutFor, playableSequence, setBoundary, splitClip } from '../timeline';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const file = {
  fileId: mockRandomUUID(),
  filename: 'day.mp4',
  durationMs: 6000,
  width: 1080,
  height: 1920,
  size: 4000,
  hasAudio: true,
};
const cut = { ...fullClip(file), inMs: 1000, outMs: 5000, muted: true };
const board: VideoBoard = { ...emptyBoard('Trip'), sequence: [cut] };

test('clamps both edges without changing the saved selection', () => {
  expect(setBoundary(cut, 'inMs', -10, 6000).inMs).toBe(0);
  expect(setBoundary(cut, 'inMs', 5001, 6000).inMs).toBe(4999);
  expect(setBoundary(cut, 'outMs', 500, 6000).outMs).toBe(1001);
  expect(setBoundary(cut, 'outMs', 7200, 6000).outMs).toBe(6000);
  expect(clipDuration(cut)).toBe(4000);
});

test('splits at the playhead without duplicating time or unmuting either half', () => {
  for (const ms of [0, 1000, 5000, 5100, Number.NaN]) expect(splitClip(board, cut, ms)).toBe(board);
  const { sequence } = splitClip(board, cut, 2860);
  expect(sequence).toEqual([
    { ...cut, outMs: 2860 },
    { ...cut, inMs: 2860, id: expect.any(String) },
  ]);
  expect(sequence[0].id).not.toBe(sequence[1].id);
});

test('preview skips unresolved, missing and shortened media without renumbering later shots', () => {
  const mixed = {
    ...board,
    sequence: [
      { id: mockRandomUUID(), nodeId: mockRandomUUID() },
      { ...cut, id: mockRandomUUID(), fileId: mockRandomUUID() },
      { ...cut, id: mockRandomUUID(), outMs: 7000 },
      cut,
    ],
  };
  expect(playableSequence(mixed, new Map([[file.fileId, file]]))).toEqual([
    { clip: cut, source: file, index: 3 },
  ]);
  expect(layoutFor(file)).toEqual({ ratio: '9:16', resolution: '720p', fit: 'contain' });
});

test('a partial preview cannot become a partial export', () => {
  const mixed = { ...board, sequence: [cut, { id: mockRandomUUID(), nodeId: mockRandomUUID() }] };
  const sources = new Map([[file.fileId, file]]);
  const partial = deliveryPlan(mixed, sources);
  expect(partial.missing).toEqual([2]);
  expect(partial.scenes).toHaveLength(1);
  expect(partial.composition).toBeUndefined();
  expect(deliveryPlan(board, new Map()).composition).toBeUndefined();
  expect(deliveryPlan(emptyBoard('Empty'), sources).composition).toBeUndefined();
  expect(deliveryPlan(board, sources).composition).toEqual({ ...layoutFor(file), clips: [cut] });
});

test('canvas layout choices participate in undo and do not modify the selected cuts', () => {
  const layout = { ratio: '1:1', fit: 'cover', resolution: '1080p' } as const;
  const next = changeDocument(openDocument(board), { type: 'edit', board: { ...board, layout } });
  expect(hasEdits(next)).toBe(true);
  expect(deliveryPlan(next.board, new Map([[file.fileId, file]])).composition).toEqual({
    ...layout,
    clips: [cut],
  });
  expect(hasEdits(changeDocument(next, { type: 'undo' }))).toBe(false);
});
