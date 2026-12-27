import { randomUUID as mockRandomUUID } from 'node:crypto';

import { VideoBoardSchema, type BoardVideo } from '@/shared/data/types/videoBoard';

import { emptyBoard } from '../board';
import { addReference, placeIdea } from '../idea';
jest.mock('uuid', () => ({ v7: mockRandomUUID, v4: mockRandomUUID }));
const images = Array.from({ length: 3 }, () => ({
  fileId: mockRandomUUID(),
  media: 'image' as const,
}));
function start(count: number) {
  const board = placeIdea(
    emptyBoard('Test'),
    new Map(),
    { x: 0, y: 0 },
    images.slice(0, count),
    'Train',
    'Train moves',
  );
  const value = VideoBoardSchema.parse(board);
  return value.nodes.at(-1) as BoardVideo;
}
test('keeps the user idea, editable suggestion, and intentionally selected order distinct', () => {
  expect(start(1)).toMatchObject({ idea: 'Train', recipe: { prompt: 'Train moves', mode: 'i2v' } });
  const { recipe } = start(2);
  expect(recipe.inputs.map((item) => item.role)).toEqual(['firstFrame', 'lastFrame']);
  expect(recipe.inputs.map((item) => item.fileId)).toEqual(
    images.slice(0, 2).map((item) => item.fileId),
  );
  expect(start(3).recipe.mode).toEqual('reference');
});
test('reuses explicit selections without copying media identities into additional cards', () => {
  const current = images.slice(0, 1);
  expect(addReference(current, current[0])).toBe(current);
  const first = placeIdea(
    emptyBoard('Test'),
    new Map(),
    { x: 0, y: 0 },
    current,
    'Train',
    'Train moves',
  );
  const second = placeIdea(first, new Map(), { x: 0, y: 0 }, current, 'Again', 'Train leaves');
  expect(second.nodes.filter((n) => n.kind === 'asset')).toHaveLength(1);
  expect(VideoBoardSchema.parse(second).nodes).toHaveLength(3);
});
