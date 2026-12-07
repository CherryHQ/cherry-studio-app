import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { PendingSystemShare, SystemEntryModule } from '@/shared/contracts';

type StartupShareCheck = 'checking' | 'clear' | 'excluded';

/**
 * Claims staged shares one at a time while the app shell can open them.
 *
 * A resolved claim reserves the native entry until the bridge settles it with `accept` or
 * `discard`. It is delivered through the latest render's `deliver`, whatever effect started the
 * claim; when `deliver` cannot open it yet, it waits for the next ready pass. A claim requested
 * while another is in flight runs once that one settles.
 */
export function useSystemEntryClaims({
  deliver,
  isReady,
  module,
  onFailure,
}: {
  /** Returns false when the share cannot be opened yet. */
  deliver: (share: PendingSystemShare) => boolean;
  isReady: boolean;
  module: SystemEntryModule;
  onFailure: () => void;
}) {
  const onDeliver = useEffectEvent(deliver);
  const onClaimFailure = useEffectEvent(onFailure);
  const activeClaim = useRef<(() => Promise<void>) | undefined>(undefined);
  const heldShares = useRef<PendingSystemShare[]>([]);
  const isClaiming = useRef(false);
  const isClaimRequested = useRef(false);
  const [startupShareCheck, setStartupShareCheck] = useState<StartupShareCheck>('checking');

  useEffect(() => {
    if (!isReady) return;

    const claim = async () => {
      if (AppState.currentState !== 'active') return;
      if (isClaiming.current) {
        isClaimRequested.current = true;
        return;
      }
      isClaiming.current = true;
      isClaimRequested.current = false;
      try {
        const share = await module.claimNext();
        if (share) {
          setStartupShareCheck('excluded');
          if (heldShares.current.length || !activeClaim.current || !onDeliver(share)) {
            heldShares.current.push(share);
          }
        } else if (activeClaim.current === claim && !isClaimRequested.current) {
          setStartupShareCheck((previous) => (previous === 'checking' ? 'clear' : previous));
        }
      } catch {
        setStartupShareCheck('excluded');
        if (activeClaim.current) onClaimFailure();
      } finally {
        isClaiming.current = false;
        if (isClaimRequested.current) void activeClaim.current?.();
      }
    };

    activeClaim.current = claim;
    while (heldShares.current.length > 0 && onDeliver(heldShares.current[0])) {
      heldShares.current.shift();
    }
    const stopPending = module.subscribePending(() => {
      setStartupShareCheck((previous) => (previous === 'excluded' ? previous : 'checking'));
      void claim();
    });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void claim();
    });
    void claim();

    return () => {
      activeClaim.current = undefined;
      stopPending();
      foreground.remove();
    };
  }, [isReady, module]);
  return startupShareCheck;
}
