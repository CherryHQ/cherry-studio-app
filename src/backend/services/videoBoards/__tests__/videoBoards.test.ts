import { createVideoBoardsModule, decodeBoard } from '..';

const board = { title: 'Coast', version: 1, focus: null, nodes: [], sequence: [] } as const;

test('preserves an unknown future format and rejects injected transport state', () => {
  expect(decodeBoard('{"version":2,"payload":{}}')).toEqual({ status: 'newer' });
  expect(() => decodeBoard(JSON.stringify({ ...board, apiKey: 'not editable' }))).toThrow(
    'Invalid video board',
  );
  expect(decodeBoard(JSON.stringify(board))).toEqual({ status: 'loaded', board });
});

test('writes only the validated document through the existing versioned file writer', async () => {
  const createTextEntry = jest.fn();
  const api = createVideoBoardsModule(
    { createTextEntry, resolve: jest.fn() },
    (pending) => pending,
  );
  await api.save({ ...board, nodes: [], sequence: [] });
  expect(createTextEntry).toHaveBeenCalledWith(
    expect.objectContaining({
      mediaType: 'application/vnd.cherrystudio.video-board+json',
      name: 'Coast.cherryboard',
      provenance: 'document-export',
      data: JSON.stringify({ version: 1, title: 'Coast', focus: null, nodes: [], sequence: [] }),
    }),
  );
});
