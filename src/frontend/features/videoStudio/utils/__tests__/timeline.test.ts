import { randomUUID as mockRandomUUID } from 'node:crypto';

import type { VideoBoard } from '@/shared/data/types/videoBoard';
import { clipDuration } from '@/shared/data/types/videoEditing';

import { emptyBoard } from '../board';
import { fullClip } from '../storyboard';
import { layoutFor, playableSequence, setBoundary, splitClip } from '../timeline';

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
