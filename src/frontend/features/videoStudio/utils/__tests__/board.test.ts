import { randomUUID as mockRandomUUID } from 'node:crypto';

import { createUniqueModelId } from '@/shared/data/types/model';
import { VideoBoardSchema, type BoardVideo } from '@/shared/data/types/videoBoard';

import {
  assetNode,
  assignInput,
  boardEdges,
  cloneNode,
  draftVideo,
  emptyBoard,
  insertNode,
  recipeRequest,
  removeNode,
  swapFrames,
} from '../board';
import { changeDocument, hasEdits, openDocument } from '../document';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

function scene() {
  const still = assetNode({ x: 0, y: 0 }, { fileId: mockRandomUUID(), media: 'image' });
  const first = { nodeId: still.id, fileId: still.fileId, role: 'firstFrame' } as const;
  const clip = draftVideo(
    { x: 280, y: 0 },
    {
      mode: 'i2v',
      uniqueModelId: createUniqueModelId('p', 'm'),
      prompt: 'morning',
      inputs: [first],
      shots: [],
    },
  );
  const board = insertNode(insertNode(emptyBoard('Coast'), still), clip);
  const item = board.nodes[1];
  if (item.kind !== 'video') throw new Error('Fixture requires a video');
  return { board, clip: item, still, first };
}

test('copies an accepted take into an unsent sibling and preserves the original', () => {
  const { board, clip } = scene();
  clip.run = { jobId: mockRandomUUID(), intentId: mockRandomUUID() };
  const duplicate = cloneNode(board, clip);
  expect(duplicate.nodes[2]).toMatchObject({ kind: 'video', seriesId: clip.seriesId });
  expect(duplicate.nodes[2]).not.toHaveProperty('run');
  expect(duplicate.nodes[1]).toHaveProperty('run.jobId', clip.run.jobId);
  expect(VideoBoardSchema.parse(duplicate)).toEqual(duplicate);
});

test('allows a repeated file in both frame slots without leaking UI ids into the request', () => {
  const { board, clip, first } = scene();
  const recipe = assignInput(clip.recipe, { ...first, role: 'lastFrame' });
  const swapped = swapFrames(recipe);
  expect(swapped.inputs[0].role).toBe('lastFrame');
  expect(recipeRequest(swapped, board.nodes)?.inputs).toEqual([
    { fileId: first.fileId, role: 'lastFrame' },
    { fileId: first.fileId, role: 'firstFrame' },
  ]);
  expect(assignInput(recipe, first)).toBe(recipe);
});

test('removing a node detaches draft inputs but keeps the submitted input file', () => {
  const { board, clip, still } = scene();
  const draft = removeNode(board, still.id);
  expect((draft.nodes[0] as BoardVideo).recipe.inputs).toEqual([]);
  clip.run = { jobId: mockRandomUUID(), intentId: mockRandomUUID() };
  const detached = removeNode(board, still.id);
  expect((detached.nodes[0] as BoardVideo).recipe.inputs).toEqual([
    { fileId: still.fileId, role: 'firstFrame' },
  ]);
  expect(boardEdges(detached.nodes)).toEqual([]);
});

test('rejects dangling sources, duplicate ids, impossible trims and cyclic lineage', () => {
  const { board, clip, still } = scene();
  expect(VideoBoardSchema.safeParse({ ...board, nodes: [clip] }).success).toBe(false);
  expect(VideoBoardSchema.safeParse({ ...board, nodes: [...board.nodes, still] }).success).toBe(
    false,
  );
  expect(
    VideoBoardSchema.safeParse({
      ...board,
      sequence: [{ id: mockRandomUUID(), fileId: still.fileId, inMs: 2, outMs: 2, muted: false }],
    }).success,
  ).toBe(false);
  const fileId = mockRandomUUID();
  clip.run = { intentId: mockRandomUUID(), jobId: mockRandomUUID(), outputId: fileId };
  clip.recipe.inputs = [{ fileId, role: 'sourceVideo', nodeId: clip.id }];
  expect(VideoBoardSchema.safeParse(board).success).toBe(false);
});

test('undo stops at submission and a delayed save does not mark later edits clean', () => {
  const { board, clip } = scene();
  const initial = openDocument(board);
  const edit = changeDocument(initial, { type: 'edit', board: cloneNode(board, clip) });
  expect(changeDocument(edit, { type: 'undo' }).board).toBe(board);
  const saved = changeDocument(edit, { type: 'saved', snapshot: board, fileId: mockRandomUUID() });
  expect(hasEdits(saved)).toBe(true);
  const run = changeDocument(saved, { type: 'submitted', board: edit.board });
  expect(changeDocument(run, { type: 'undo' })).toBe(run);
});
