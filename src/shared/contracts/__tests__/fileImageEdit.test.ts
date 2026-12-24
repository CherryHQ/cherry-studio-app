import { EditFileImageInputSchema } from '../fileImageEdit';

const edit = {
  fileEntryId: '00000000-0000-4000-8000-000000000001',
  rotation: 90,
  crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
};

test('accepts a bounded normalized crop and a quarter-turn rotation', () => {
  expect(EditFileImageInputSchema.parse(edit)).toEqual({
    ...edit,
    straighten: 0,
    horizontal: 0,
    vertical: 0,
    flipHorizontal: false,
    flipVertical: false,
  });
});

test.each([
  { ...edit, rotation: 45 },
  { ...edit, straighten: 46 },
  { ...edit, horizontal: -46 },
  { ...edit, vertical: Infinity },
  { ...edit, flipHorizontal: 'true' },
  { ...edit, fileEntryId: 'file:///private/photo.jpg' },
  { ...edit, crop: { ...edit.crop, width: 0 } },
  { ...edit, crop: { ...edit.crop, x: -0.01 } },
  { ...edit, crop: { ...edit.crop, width: 0.9 } },
  { ...edit, crop: { ...edit.crop, height: Infinity } },
])('rejects invalid edits before a pixel write: %j', (input) => {
  expect(EditFileImageInputSchema.safeParse(input).success).toBe(false);
});

test('accepts valid vector, mosaic, and trimmed text annotations', () => {
  const parsed = EditFileImageInputSchema.parse({
    ...edit,
    annotations: [
      {
        id: 'ann-1',
        kind: 'freehand',
        color: 'red',
        strokeWidth: 0.012,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.3, y: 0.4 },
        ],
      },
      {
        id: 'ann-2',
        kind: 'arrow',
        color: 'yellow',
        strokeWidth: 0.012,
        start: { x: 0.2, y: 0.2 },
        end: { x: 0.8, y: 0.7 },
      },
      {
        id: 'ann-3',
        kind: 'rect',
        color: 'white',
        strokeWidth: 0.012,
        rect: { x: 0.1, y: 0.1, width: 0.4, height: 0.3 },
      },
      {
        id: 'ann-4',
        kind: 'mosaic',
        style: 'pixelate',
        shape: 'brush',
        color: 'black',
        strokeWidth: 0.075,
        blockSize: 0.032,
        points: [{ x: 0.5, y: 0.5 }],
      },
      {
        id: 'ann-5',
        kind: 'mosaic',
        style: 'solid',
        shape: 'rect',
        color: 'black',
        blockSize: 0.032,
        rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.2 },
      },
      {
        id: 'ann-6',
        kind: 'text',
        color: 'red',
        fontSize: 0.048,
        position: { x: 0.5, y: 0.5 },
        text: '  Error here  ',
      },
    ],
  });
  expect(parsed.annotations).toHaveLength(6);
  expect(parsed.annotations?.[5]).toMatchObject({ kind: 'text', text: 'Error here' });
});

test.each([
  {
    ...edit,
    annotations: [
      { id: 'a', kind: 'freehand', color: 'blue', strokeWidth: 0.01, points: [{ x: 0.5, y: 0.5 }] },
    ],
  },
  {
    ...edit,
    annotations: [{ id: 'a', kind: 'freehand', color: 'red', strokeWidth: 0.01, points: [] }],
  },
  {
    ...edit,
    annotations: [
      {
        id: 'a',
        kind: 'text',
        color: 'red',
        fontSize: 0.04,
        position: { x: 0.5, y: 0.5 },
        text: '   ',
      },
    ],
  },
  {
    ...edit,
    annotations: [
      {
        id: 'a',
        kind: 'text',
        color: 'red',
        fontSize: 0.04,
        position: { x: 1.2, y: 0.5 },
        text: 'Out of bounds',
      },
    ],
  },
  {
    ...edit,
    annotations: [
      {
        id: 'a',
        kind: 'mosaic',
        style: 'pixelate',
        shape: 'rect',
        color: 'black',
        blockSize: 0.03,
        rect: { x: 0.8, y: 0.2, width: 0.4, height: 0.2 },
      },
    ],
  },
])('rejects invalid annotation payload before pixel export: %j', (input) => {
  expect(EditFileImageInputSchema.safeParse(input).success).toBe(false);
});
