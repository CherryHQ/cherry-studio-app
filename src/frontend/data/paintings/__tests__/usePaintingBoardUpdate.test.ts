import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import type { ApiClient } from '@/shared/data/api/types';
import type { PaintingBoard, UpdatePaintingBoardDto } from '@/shared/data/types/painting';

import { usePaintingBoardUpdate } from '../usePaintingBoardUpdate';

const boardId = 'board-1';
const detailKey = [`/painting-boards/${boardId}`];
const initialBoard: PaintingBoard = {
  id: boardId,
  title: 'Sketches',
  focusPaintingId: 'saved',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
let saved: PaintingBoard;
const patch = jest.fn(async (_path: string, { body }: { body: UpdatePaintingBoardDto }) => {
  saved = { ...saved, ...body };
  return saved;
});
const dataApi = { patch } as unknown as ApiClient;

let queryClient: QueryClient;
let renderer: ReactTestRenderer;
let update: ReturnType<typeof usePaintingBoardUpdate>;

function Probe({ focus }: { focus?: string }) {
  const trigger = usePaintingBoardUpdate(boardId, focus);
  useLayoutEffect(() => {
    update = trigger;
  }, [trigger]);
  return null;
}

function tree(focus?: string) {
  return createElement(
    QueryClientProvider,
    { client: queryClient },
    createElement(DataApiProvider, { dataApi }, createElement(Probe, { focus })),
  );
}

beforeEach(async () => {
  patch.mockClear();
  queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  saved = initialBoard;
  queryClient.setQueryData(detailKey, saved);
  await act(async () => {
    renderer = create(tree());
  });
});

afterEach(async () => {
  await act(async () => renderer.unmount());
  queryClient.clear();
});

it('skips the existing focus without touching the board or the gallery', async () => {
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  await act(async () => renderer.update(tree('saved')));
  expect(patch).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
});

it('serializes rapid focus changes, coalesces the pending focus with a rename, and refreshes the gallery once', async () => {
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const first = Promise.withResolvers<PaintingBoard>();
  const last = Promise.withResolvers<PaintingBoard>();
  patch.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);

  await act(async () => renderer.update(tree('a')));
  await act(async () => renderer.update(tree('b')));
  await act(async () => renderer.update(tree('c')));
  let rename!: Promise<PaintingBoard>;
  await act(async () => {
    rename = update({ body: { title: 'New title' }, params: { id: boardId } });
  });

  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenLastCalledWith(
    detailKey[0],
    expect.objectContaining({
      body: { focusPaintingId: 'a' },
    }),
  );
  expect(invalidate).not.toHaveBeenCalled();

  const firstBoard = { ...initialBoard, focusPaintingId: 'a' };
  await act(async () => first.resolve(firstBoard));
  expect(queryClient.getQueryData(detailKey)).toEqual(firstBoard);
  expect(patch).toHaveBeenCalledTimes(2);
  expect(patch).toHaveBeenLastCalledWith(
    detailKey[0],
    expect.objectContaining({
      body: { focusPaintingId: 'c', title: 'New title' },
    }),
  );
  expect(invalidate).not.toHaveBeenCalled();

  const updated = { ...initialBoard, focusPaintingId: 'c', title: 'New title' };
  await act(async () => {
    last.resolve(updated);
    await expect(rename).resolves.toEqual(updated);
  });
  expect(queryClient.getQueryData(detailKey)).toEqual(updated);
  expect(invalidate).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/painting-boards'] });
});

it('drops a pending focus if it returns to the in-flight value', async () => {
  const first = Promise.withResolvers<PaintingBoard>();
  patch.mockReturnValueOnce(first.promise);
  await act(async () => renderer.update(tree('a')));
  await act(async () => renderer.update(tree('b')));
  await act(async () => renderer.update(tree('a')));
  await act(async () => first.resolve({ ...initialBoard, focusPaintingId: 'a' }));

  expect(patch).toHaveBeenCalledTimes(1);
  expect(queryClient.getQueryData(detailKey)).toMatchObject({ focusPaintingId: 'a' });
});

it('still sends the latest queued focus if the previous write fails', async () => {
  const first = Promise.withResolvers<PaintingBoard>();
  patch.mockReturnValueOnce(first.promise);
  await act(async () => renderer.update(tree('a')));
  await act(async () => renderer.update(tree('b')));
  await act(async () => first.reject(new Error('write failed')));

  expect(patch).toHaveBeenCalledTimes(2);
  expect(queryClient.getQueryData(detailKey)).toMatchObject({ focusPaintingId: 'b' });
});

it('does not skip a focus write when the detail cache is invalidated or refreshing', async () => {
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: detailKey });
  });
  await act(async () => renderer.update(tree('saved')));

  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenLastCalledWith(
    detailKey[0],
    expect.objectContaining({
      body: { focusPaintingId: 'saved' },
    }),
  );
});
