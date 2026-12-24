import { useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useFileActions } from '@/frontend/appShell/sharing';
import { useApiClient } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

/** Read complete receipts, never the gallery's four-generation cover summary. */
export function useSharePaintingBoards() {
  const api = useApiClient();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { share: shareFiles, isSharing } = useFileActions();
  const { run, isRunning: isLoading } = useAsyncAction();
  const share = useCallback(
    async (boardIds: readonly string[]) => {
      if (!boardIds.length || isSharing) return;
      const outcome = await run(async ({ signal }) => {
        const fileIds = new Set<string>();
        for (const id of boardIds) {
          const paintings = await api.get(`/painting-boards/${id}/paintings`, {
            signal,
          });
          signal.throwIfAborted();
          const outputs = paintings.flatMap((painting) => painting.files.output);
          if (!outputs.length) {
            toast.show({ label: t('sharing.noBoardImages'), variant: 'danger' });
            return;
          }
          for (const fileId of outputs) fileIds.add(fileId);
        }
        signal.throwIfAborted();
        await shareFiles([...fileIds]);
      });
      if (outcome.status === 'failed')
        toast.show({ label: t('fileViewer.shareFailed'), variant: 'danger' });
    },
    [api, run, isSharing, shareFiles, t, toast],
  );
  return { share, isSharing: isLoading || isSharing };
}
