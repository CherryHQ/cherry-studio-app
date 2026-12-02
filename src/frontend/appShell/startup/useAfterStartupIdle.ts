import { startTransition, useEffect, useState } from 'react';

import { useStartupCoverVisible } from './StartupReadinessContext';

/** Gives splash dismissal and urgent input priority over optional startup work. */
export function useAfterStartupIdle(timeoutMs: number) {
  const coverVisible = useStartupCoverVisible();
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    if (coverVisible || isReady) return;

    const markReady = () => startTransition(() => setIsReady(true));
    if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
      const idle = requestIdleCallback(markReady, { timeout: timeoutMs });
      return () => cancelIdleCallback(idle);
    }

    const timer = setTimeout(markReady, timeoutMs);
    return () => clearTimeout(timer);
  }, [coverVisible, isReady, timeoutMs]);

  return isReady && !coverVisible;
}
