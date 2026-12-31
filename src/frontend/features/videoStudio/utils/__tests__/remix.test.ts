import { randomUUID as mockRandomUUID } from 'node:crypto';

import type { Creation } from '@/shared/data/types/creation';
import { VideoBoardSchema } from '@/shared/data/types/videoBoard';

import { emptyBoard } from '../board';
import { placeRecipe } from '../links';
import { remixRecipe, toggleReceiptInput } from '../remix';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const a = mockRandomUUID();
const b = mockRandomUUID();
const first = { role: 'firstFrame' as const, fileId: b };
const last = { role: 'lastFrame' as const, fileId: a };
const receipt: Creation = {
  id: mockRandomUUID(),
  kind: 'video',
  providerId: 'p',
  modelId: 'p::m',
  orderKey: 'a0',
  files: { input: [a, b], output: [mockRandomUUID()] },
  prompt: 'The sun sets',
  createdAt: '',
  updatedAt: '',
};

it('never interprets receipt order as frame order and creates editable links only after selection', () => {
  expect(remixRecipe(receipt, [])).toMatchObject({ mode: 't2v', inputs: [] });
  const selection = toggleReceiptInput([last], first)!;
  const recipe = remixRecipe(receipt, selection)!;
  expect(recipe.mode).toBe('keyframe');
  const board = placeRecipe(emptyBoard('Coast'), new Map(), { x: 0, y: 0 }, recipe);
  expect(VideoBoardSchema.safeParse(board).success).toBe(true);
  expect(board.nodes.at(-1)).toMatchObject({
    recipe: {
      inputs: [
        { ...last, nodeId: board.nodes[0].id },
        { ...first, nodeId: board.nodes[1].id },
      ],
    },
  });
  expect(remixRecipe(receipt, [{ ...first, fileId: receipt.files.output[0] }])).toBeUndefined();
});

it('does not replace another frame or mix incompatible roles when picking a reference', () => {
  expect(toggleReceiptInput([first], { ...first, fileId: a })).toBeUndefined();
  expect(toggleReceiptInput([first], { role: 'referenceImage', fileId: a })).toBeUndefined();
  expect(toggleReceiptInput([first], first)).toEqual([]);
  const sameSource = remixRecipe(receipt, [first, { ...last, fileId: b }])!;
  const board = placeRecipe(emptyBoard('Loop'), new Map(), { x: 0, y: 0 }, sameSource);
  expect(board.nodes).toHaveLength(2);
  expect(VideoBoardSchema.safeParse(board).success).toBe(true);
});
