import { useCallback, useEffect, useRef } from 'react';

import type { MemoryModule } from '@/shared/contracts/memory';

/** Retains at most one pending memory preview token and cancels it on unmount. */
export function useMemoryPreview(memory: Pick<MemoryModule, 'cancelPreview'>) {
  const pending = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (pending.current) memory.cancelPreview(pending.current);
    },
    [memory],
  );
  const track = useCallback((token: string) => {
    pending.current = token;
  }, []);
  const release = useCallback(
    (token: string) => {
      memory.cancelPreview(token);
      if (pending.current === token) pending.current = undefined;
    },
    [memory],
  );
  return { track, release };
}
