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
  moveReference,
  recipeRequest,
  removeNode,
  swapFrames,
} from '../board';
import { changeDocument, hasEdits, openDocument } from '../document';
import { connectNodes, detachInput, followVideo } from '../links';
import { changeMode, inputSlots } from '../recipe';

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

test('keeps the empty end frame selectable after filling the first keyframe', () => {
  const { clip, first } = scene();
  const keyframes = changeMode({ ...clip.recipe, inputs: [] }, 'keyframe');
  const populated = assignInput(keyframes, first);
  expect(inputSlots(populated, null)).toEqual(['firstFrame', 'lastFrame']);
  const shared = assignInput(populated, { ...first, role: 'lastFrame' });
  expect(boardEdges([{ ...clip, recipe: shared }])).toEqual([{ from: first.nodeId, to: clip.id }]);
});

test('an accepted result cannot silently become a mutable target', () => {
  const { board, clip, still } = scene();
  clip.run = { jobId: mockRandomUUID(), intentId: mockRandomUUID() };
  const linked = connectNodes(board, new Map(), still.id, clip.id, { role: 'lastFrame' });
  expect(linked?.nodes[1]).toBe(clip);
  expect(linked?.nodes[2]).toMatchObject({
    kind: 'video',
    seriesId: clip.seriesId,
    recipe: { mode: 'keyframe' },
  });
  expect(linked?.nodes[2]).not.toHaveProperty('run');
  expect(connectNodes(board, new Map(), clip.id, clip.id, { role: 'sourceVideo' })).toBeUndefined();
  expect(
    connectNodes(board, new Map(), still.id, clip.id, { role: 'sourceVideo' }),
  ).toBeUndefined();
  expect(detachInput(board, clip, 0).nodes[2]).toMatchObject({ recipe: { inputs: [] } });
  expect(clip.recipe.inputs).toHaveLength(1);
});

test('detaching text copies its current value, not the prompt cached on first link', () => {
  const { board, clip } = scene();
  const title = { id: mockRandomUUID(), kind: 'text' as const, text: 'dawn', x: 600, y: 0 };
  const linked = connectNodes(insertNode(board, title), new Map(), title.id, clip.id)!;
  const draft = linked.nodes[1] as BoardVideo;
  const current = linked.nodes[2];
  if (current.kind !== 'text') throw new Error('Expected text');
  current.text = 'sunset';
  expect(recipeRequest(draft.recipe, linked.nodes)?.prompt).toBe('sunset');
  const result = detachInput(linked, draft, 'text').nodes[1] as BoardVideo;
  expect(result.recipe.textId).toBeUndefined();
  expect(result.recipe.prompt).toBe('sunset');
});

test('uses stable local shot ids without putting them on the wire', () => {
  const { clip } = scene();
  const recipe = changeMode({ ...clip.recipe, inputs: [], duration: 7 }, 'multishot');
  expect(new Set(recipe.shots.map((item) => item.id)).size).toBe(2);
  expect(recipeRequest(recipe, [])?.shots).toEqual([
    { seconds: 3, prompt: '' },
    { seconds: 4, prompt: '' },
  ]);
});

test('coalesces one text edit and isolates edits after saving', () => {
  const { board } = scene();
  const group = Symbol();
  const a = changeDocument(openDocument(board), {
    type: 'edit',
    board: { ...board, title: 'S' },
    group,
  });
  const b = changeDocument(a, { type: 'edit', board: { ...board, title: 'Sea' }, group });
  expect(changeDocument(b, { type: 'undo' }).board).toBe(board);
  const saved = changeDocument(b, { type: 'saved', fileId: mockRandomUUID(), snapshot: b.board });
  const c = changeDocument(saved, { type: 'edit', board: { ...board, title: 'Seas' }, group });
  expect(changeDocument(c, { type: 'undo' }).board).toBe(b.board);
});

test('continuing a movie links an explicit source once and leaves the existing clip untouched', () => {
  const video = { fileId: mockRandomUUID(), media: 'video' as const };
  const start = emptyBoard('Coast');
  const point = { x: 80, y: 70 };
  const extend = followVideo(start, new Map(), video, point, 'extend')!;
  const edit = followVideo(extend, new Map(), video, point, 'edit')!;
  expect(edit.nodes).toHaveLength(3);
  const inputs = [{ role: 'sourceVideo', fileId: video.fileId, nodeId: edit.nodes[0].id }];
  expect(edit.nodes[1]).toMatchObject({ recipe: { mode: 'extend', inputs } });
  expect(edit.nodes[2]).toMatchObject({ recipe: { mode: 'edit', inputs } });
  expect(VideoBoardSchema.safeParse(edit).success).toBe(true);
  expect(start.nodes).toEqual([]);
  expect(
    followVideo(start, new Map(), { ...video, media: 'image' }, point, 'edit'),
  ).toBeUndefined();
});

test('moves only image references and sends their new order without board metadata', () => {
  const { clip } = scene();
  const image = () => ({
    fileId: mockRandomUUID(),
    nodeId: mockRandomUUID(),
    role: 'referenceImage' as const,
  });
  const [first, second, last] = [image(), image(), image()];
  const audio = { role: 'referenceAudio' as const, fileId: mockRandomUUID() };
  const inputs = [first, audio, second, last];
  const recipe = { ...clip.recipe, mode: 'reference' as const, inputs };
  const moved = moveReference(recipe, 2, 0);
  expect(moved.inputs).toEqual([last, audio, first, second]);
  expect(recipe.inputs).toEqual([first, audio, second, last]);
  expect(moveReference(moved, 0, -1)).toBe(moved);
  expect(recipeRequest(moved, [])?.inputs).toEqual(
    [last, audio, first, second].map(({ role, fileId }) => ({ role, fileId })),
  );
});

test('replaces a reference by file identity without duplicating or appending a stale selection', () => {
  const { board, clip, still } = scene();
  const role = 'referenceImage' as const;
  const next = assetNode({ x: 0, y: 240 }, { fileId: mockRandomUUID(), media: 'image' });
  const replacement = assetNode({ x: 0, y: 480 }, { fileId: mockRandomUUID(), media: 'image' });
  const original = { role, fileId: still.fileId, nodeId: still.id };
  const other = { role, fileId: next.fileId, nodeId: next.id };
  clip.recipe = { ...clip.recipe, mode: 'reference', inputs: [other, original] };
  const ready = insertNode(insertNode(board, next), replacement);
  const slot = { role, replaceFileId: next.fileId };
  expect(connectNodes(ready, new Map(), still.id, clip.id, slot)).toBeUndefined();
  const changed = connectNodes(ready, new Map(), replacement.id, clip.id, slot)!;
  expect(changed.nodes.find((node) => node.id === clip.id)).toMatchObject({
    recipe: { inputs: [{ role, fileId: replacement.fileId, nodeId: replacement.id }, original] },
  });
  expect(connectNodes(changed, new Map(), next.id, clip.id, slot)).toBeUndefined();
  expect(clip.recipe.inputs).toEqual([other, original]);
});
