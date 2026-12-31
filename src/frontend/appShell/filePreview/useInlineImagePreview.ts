import { useOverlayNavigation, useToast } from '@cherrystudio/ui/components';
import { useCallback, useEffect, useRef } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { TemporaryFilePreview } from '@/shared/contracts/file';

import { prepareTemporaryFilePreview } from './prepareTemporaryFilePreview';
import { openTemporaryFilePreview } from './temporaryFilePreview';

export function useInlineImagePreview() {
  const { t } = useI18n();
  const { toast } = useToast();
  const overlays = useOverlayNavigation();
  const pending = useRef<{ controller: AbortController; navigating: boolean } | undefined>(
    undefined,
  );
  useEffect(
    () => () => {
      if (!pending.current?.navigating) pending.current?.controller.abort();
    },
    [],
  );

  return useCallback(
    async (imageDataUrl: string) => {
      if (pending.current || !/^data:image\//i.test(imageDataUrl)) return;
      const request = { controller: new AbortController(), navigating: false };
      const { signal } = request.controller;
      pending.current = request;
      let preview: TemporaryFilePreview | undefined;
      try {
        preview = await prepareTemporaryFilePreview({ imageDataUrl }, signal);
        if (signal.aborted) return;
        // Closing a tool sheet unmounts the thumbnail. Navigation now owns the handoff.
        request.navigating = true;
        if (!(await overlays.prepareForNavigation(signal))) return;
        const file = preview;
        preview = undefined;
        openTemporaryFilePreview(file);
      } catch {
        if (!signal.aborted) {
          toast.show({ label: t('fileViewer.previewFailed'), variant: 'danger' });
        }
      } finally {
        preview?.release();
        pending.current = undefined;
      }
    },
    [overlays, t, toast],
  );
}
