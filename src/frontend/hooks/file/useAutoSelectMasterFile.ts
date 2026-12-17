import { useEffect, useRef } from 'react';

import { useLibraryMasterDetail } from '@/frontend/appShell/pane/state';

/**
 * Keeps the right detail preview populated in wide Master-Detail mode by selecting the first
 * visible library entry whenever nothing is selected, a list-bound entry disappears, or the
 * browsing scope changes away from an explicit out-of-list selection (such as a new transcript).
 */
export function useAutoSelectMasterFile(
  visibleFileIds: readonly string[],
  isLoading: boolean,
  scopeKey?: string,
) {
  const masterDetail = useLibraryMasterDetail();
  const isMasterDetail = Boolean(masterDetail?.isMasterDetail);
  const selectedFileId = masterDetail?.selectedFileId ?? null;
  const isOutsideListSelection = Boolean(masterDetail?.isOutsideListSelection);
  const selectFile = masterDetail?.selectFile;
  const settledScopeRef = useRef(scopeKey);

  useEffect(() => {
    if (!isMasterDetail || !selectFile || isLoading) return;
    const scopeChanged = settledScopeRef.current !== scopeKey;
    settledScopeRef.current = scopeKey;
    if (selectedFileId && isOutsideListSelection && !scopeChanged) return;
    if (visibleFileIds.length === 0) {
      if (selectedFileId !== null) {
        selectFile(null);
      }
      return;
    }
    if (selectedFileId && visibleFileIds.includes(selectedFileId)) return;
    selectFile(visibleFileIds[0] ?? null);
  }, [
    isLoading,
    isMasterDetail,
    isOutsideListSelection,
    scopeKey,
    selectFile,
    selectedFileId,
    visibleFileIds,
  ]);
}
