import { useCallback, useEffect } from 'react';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

type ShareSelectionStore = {
  subscribe(listener: () => void): () => void;
  getIsEditing(): boolean;
  cancelSelection(): void;
};

/** Keeps selecting-all, the open selection, and export preparation scoped to one share target. */
export function useShareSelectionTasks(
  target: object | undefined,
  store: ShareSelectionStore,
  cancelExport: () => void,
) {
  const { abort, run, cancel, getState, isRunning } = useAsyncAction();
  const abortSelectAll = useCallback(() => abort({ discard: true }), [abort]);
  useEffect(() => {
    const unsubscribe = store.subscribe(() => {
      if (!store.getIsEditing()) abortSelectAll();
    });
    return () => {
      unsubscribe();
      cancelExport();
      abortSelectAll();
      store.cancelSelection();
    };
  }, [abortSelectAll, cancelExport, store, target]);
  return { abortSelectAll, cancel, getState, isRunning, run };
}
