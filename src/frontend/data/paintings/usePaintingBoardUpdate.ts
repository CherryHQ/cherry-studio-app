import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import type { PaintingBoard, UpdatePaintingBoardDto } from '@/shared/data/types/painting';

import { useMutation } from '../hooks/useDataApi';

type BoardUpdate = {
  body: UpdatePaintingBoardDto;
  result: PromiseWithResolvers<PaintingBoard>;
};
type BoardUpdateQueue = { inFlight: BoardUpdate; pending?: BoardUpdate };
const boardUpdatesByClient = new WeakMap<QueryClient, Map<string, BoardUpdateQueue>>();

function boardDetailKey(boardId: string) {
  return [`/painting-boards/${boardId}`] as const;
}

function isDetailCacheFresh(queryClient: QueryClient, boardId: string) {
  const detailState = queryClient.getQueryState(boardDetailKey(boardId));
  return detailState?.isInvalidated === false && detailState.fetchStatus !== 'fetching';
}

/** Keeps the saved board, gallery ordering, and last focused painting in sync. */
export function usePaintingBoardUpdate(boardId?: string, focusedPaintingId?: string) {
  const queryClient = useQueryClient();
  const { trigger } = useMutation('PATCH', '/painting-boards/:id', {
    onSuccess: (updated) => {
      queryClient.setQueryData(boardDetailKey(updated.id), updated);
    },
  });
  const update = useCallback(
    ({ body, params: { id } }: { body: UpdatePaintingBoardDto; params: { id: string } }) => {
      let queues = boardUpdatesByClient.get(queryClient);
      if (!queues) {
        queues = new Map();
        boardUpdatesByClient.set(queryClient, queues);
      }
      const queue = queues.get(id);
      const saved = queryClient.getQueryData<PaintingBoard>(boardDetailKey(id));
      if (body.title === undefined && body.focusPaintingId !== undefined) {
        const latestFocus = [queue?.pending, queue?.inFlight].find(
          (write) => write?.body.focusPaintingId !== undefined,
        );
        if (latestFocus) {
          if (latestFocus.body.focusPaintingId === body.focusPaintingId)
            return latestFocus.result.promise;
        } else if (
          saved?.focusPaintingId === body.focusPaintingId &&
          isDetailCacheFresh(queryClient, id)
        ) {
          return Promise.resolve(saved);
        }
      }

      if (queue) {
        if (queue.pending) {
          queue.pending.body = { ...queue.pending.body, ...body };
        } else {
          queue.pending = { body, result: Promise.withResolvers<PaintingBoard>() };
        }
        return queue.pending.result.promise;
      }

      const first = { body, result: Promise.withResolvers<PaintingBoard>() };
      const writes: BoardUpdateQueue = { inFlight: first };
      queues.set(id, writes);
      const boardQueues = queues;
      async function flush() {
        while (true) {
          const { body, result } = writes.inFlight;
          try {
            const cached = queryClient.getQueryData<PaintingBoard>(boardDetailKey(id));
            // A pending focus can return to the value just saved by the active write.
            const updated =
              body.title === undefined &&
              cached &&
              body.focusPaintingId === cached.focusPaintingId &&
              isDetailCacheFresh(queryClient, id)
                ? cached
                : await trigger({ body, params: { id } });
            result.resolve(updated);
          } catch (error) {
            result.reject(error);
          }
          if (!writes.pending) break;
          writes.inFlight = writes.pending;
          writes.pending = undefined;
        }
        boardQueues.delete(id);
        void queryClient.invalidateQueries({ queryKey: ['/painting-boards'] });
      }
      void flush();
      return first.result.promise;
    },
    [queryClient, trigger],
  );

  useEffect(() => {
    if (!boardId || !focusedPaintingId) return;
    void update({ body: { focusPaintingId: focusedPaintingId }, params: { id: boardId } }).catch(
      () => undefined,
    );
  }, [boardId, focusedPaintingId, update]);
  return update;
}
