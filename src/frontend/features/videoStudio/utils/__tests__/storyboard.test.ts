import { randomUUID as mockRandomUUID } from 'node:crypto';

import { VideoBoardSchema } from '@/shared/data/types/videoBoard';

import { draftVideo, emptyBoard, insertNode, removeNode } from '../board';
import { changeDocument, openDocument } from '../document';
import {
  acceptClip,
  addScene,
  duplicateClip,
  fullClip,
  moveScene,
  newScene,
  separateShots,
} from '../storyboard';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const point = { x: 0, y: 0 };
const source = {
  fileId: mockRandomUUID(),
  filename: 'sea.mp4',
  size: 256,
  durationMs: 6000,
  width: 720,
  height: 1280,
  hasAudio: true,
};

test('a pending shot can only identify one video node, never an orphan, file or second order', () => {
  const board = newScene(emptyBoard('Bay'), point);
  const pending = board.sequence[0];
  expect(VideoBoardSchema.parse(board)).toEqual(board);
  expect(VideoBoardSchema.safeParse({ ...board, nodes: [] }).success).toBe(false);
  expect(
    VideoBoardSchema.safeParse({ ...board, sequence: [{ ...pending, fileId: source.fileId }] })
      .success,
  ).toBe(false);
  expect(
    VideoBoardSchema.safeParse({
      ...board,
      sequence: [pending, { ...pending, id: mockRandomUUID() }],
    }).success,
  ).toBe(false);
  expect(removeNode(board, board.nodes[0].id).sequence).toEqual([]);
});

test('a late result cannot overwrite a replacement and detaching a node keeps confirmed cuts', () => {
  const board = newScene(emptyBoard('Bay'), point);
  const pending = board.sequence[0];
  const clip = fullClip(source, pending);
  const accepted = acceptClip(board, clip, pending);
  expect(acceptClip(accepted, { ...clip, fileId: mockRandomUUID() }, pending)).toBe(accepted);
  expect(removeNode(accepted, board.nodes[0].id).sequence).toEqual([clip]);
});

test('repeated clips have distinct edit identities and moving one is undoable', () => {
  const clip = fullClip(source);
  const board = duplicateClip(acceptClip(emptyBoard('Bay'), clip), clip);
  expect(board.sequence[0].id).not.toBe(board.sequence[1].id);
  const changed = changeDocument(openDocument(board), {
    type: 'edit',
    board: moveScene(board, 0, 1),
  });
  expect(changed.board.sequence[1]).toBe(clip);
  expect(changeDocument(changed, { type: 'undo' }).board).toBe(board);
});

test('splitting a planned request replaces its slot with unsent drafts and keeps the original node', () => {
  const node = draftVideo(point, {
    mode: 'multishot',
    prompt: 'Coast',
    inputs: [],
    duration: 6,
    shots: ['Sun', 'Train', 'Sand'].map((prompt) => ({ prompt, seconds: 2, id: mockRandomUUID() })),
  });
  const clip = fullClip(source);
  const board = acceptClip(addScene(insertNode(emptyBoard('Bay'), node), node), clip);
  const split = separateShots(board, node);
  expect(split.sequence).toHaveLength(4);
  expect(split.sequence[3]).toBe(clip);
  expect(split.nodes[0]).toBe(node);
  expect(split.nodes[2]).toMatchObject({
    recipe: { mode: 't2v', prompt: 'Coast\nTrain', duration: 2 },
  });
  expect(split.nodes.every((item) => item.kind === 'video' && !item.run)).toBe(true);
  expect(VideoBoardSchema.safeParse(split).success).toBe(true);
});
