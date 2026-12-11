import { useEffect, useEffectEvent } from 'react';

import { prepareTemporaryFilePreview } from './prepareTemporaryFilePreview';
import { openTemporaryFilePreview } from './temporaryFilePreview';

/** Transfers ready bytes to a viewer, or releases them if the opening request was retired. */
export function useOpenTemporaryFilePreview(
  file: { uri: string; name: string; mediaType?: string } | undefined,
  enabled: boolean,
  onOpened: () => void,
  onError: () => void,
) {
  const opened = useEffectEvent(onOpened);
  const failed = useEffectEvent(onError);
  useEffect(() => {
    if (!enabled || !file) return;
    const controller = new AbortController();
    void prepareTemporaryFilePreview(
      { uri: file.uri, filename: file.name, mediaType: file.mediaType },
      controller.signal,
    )
      .then((preview) => {
        if (controller.signal.aborted) {
          preview.release();
          return;
        }
        openTemporaryFilePreview(preview);
        opened();
      })
      .catch(() => {
        if (!controller.signal.aborted) failed();
      });
    return () => controller.abort();
  }, [enabled, file]);
}
