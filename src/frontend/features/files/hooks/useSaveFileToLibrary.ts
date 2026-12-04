import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useMutation } from '@/frontend/data';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { FileViewerSource } from '../fileViewerSource';

const logger = loggerService.withContext('FileViewer');

export function useSaveFileToLibrary(file: FileViewerSource) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const savingRef = useRef(false);
  const { isLoading, trigger } = useMutation('POST', '/files/entries/:id/save-to-library', {
    refresh: ({ args }) =>
      args ? ['/files/library', `/files/entries/${args.params.id}`] : ['/files/library'],
  });
  const canSave = file.kind === 'managed' && Boolean(file.entry.isConversationOnly);

  const save = useCallback(async () => {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    try {
      await trigger({ params: { id: file.entry.id }, body: {} });
      toast.show({ label: t('sharing.savedToLibrary'), variant: 'success' });
    } catch (error) {
      logger.warn('Failed to save file to library', error as Error, { entryId: file.entry.id });
      toast.show({ label: t('library.actionFailed'), variant: 'danger' });
    } finally {
      savingRef.current = false;
    }
  }, [canSave, file.entry.id, t, toast, trigger]);

  return {
    canSave,
    isSaving: isLoading,
    save,
  };
}
