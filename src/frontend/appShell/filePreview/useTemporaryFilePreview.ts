import { useEffect } from 'react';

import { getTemporaryFilePreview, retainTemporaryFilePreview } from './temporaryFilePreview';

/** Retains the temporary bytes while a mounted viewer is reading them. */
export function useTemporaryFilePreview(requestId: string, entryId: string) {
  const file = getTemporaryFilePreview(requestId, entryId);
  useEffect(() => {
    if (file) return retainTemporaryFilePreview(requestId);
  }, [file, requestId]);
  return file;
}
