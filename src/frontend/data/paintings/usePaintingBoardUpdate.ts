import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useMutation } from '../hooks/useDataApi';

/** Keeps the saved board, gallery ordering, and last focused painting in sync. */
export function usePaintingBoardUpdate(boardId?: string, focusedPaintingId?: string) {
  const queryClient = useQueryClient();
  const { trigger } = useMutation('PATCH', '/painting-boards/:id', {
    refresh: ['/painting-boards'],
    onSuccess: (updated) => {
      queryClient.setQueryData([`/painting-boards/${updated.id}`], updated);
    },
  });
  useEffect(() => {
    if (!boardId || !focusedPaintingId) return;
    void trigger({
      body: { focusPaintingId: focusedPaintingId },
      params: { id: boardId },
    }).catch(() => undefined);
  }, [boardId, focusedPaintingId, trigger]);
  return trigger;
}
