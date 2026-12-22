import { useEffect, useState } from 'react';

/**
 * Delay feedback for a newly selected source to avoid flashing a spinner on quick reads.
 * Going back to the last settled source during that wait can show feedback immediately.
 * The caller decides whether the source is actually loading.
 */
export function useLoadingFeedback(sourceKey: string) {
  const [settledKey, setSettledKey] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(sourceKey), 200);
    return () => clearTimeout(timer);
  }, [sourceKey]);
  return settledKey === sourceKey;
}
