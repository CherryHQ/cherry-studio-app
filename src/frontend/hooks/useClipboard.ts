import { setStringAsync } from 'expo-clipboard';
import { useCallback } from 'react';

import { useActionFeedback } from './useActionFeedback';

export { getStringAsync as readClipboard } from 'expo-clipboard';

/** Omitting labels leaves feedback to the caller, including inline and bridge responses. */
export function useClipboard() {
  const feedback = useActionFeedback();
  return useCallback(
    (
      source: string | (() => Promise<string> | string),
      labels?: { success?: string; failure?: string },
    ) =>
      feedback(async () => {
        const value = typeof source === 'function' ? await source() : source;
        if ((await setStringAsync(value)) === false) throw new Error('Clipboard write failed');
      }, labels),
    [feedback],
  );
}
