import { useEffect } from 'react';

import type { RemoteDraftHandoff } from './remoteContracts';

/** Releases the staged draft only after navigation accepts its newly created conversation. */
export function useRemoteDraftPromotion(
  pending: (RemoteDraftHandoff & { release(): void }) | undefined,
  alreadyOpen: boolean,
  open?: (handoff: RemoteDraftHandoff) => boolean,
) {
  useEffect(() => {
    if (!alreadyOpen && pending && open?.(pending)) pending.release();
  }, [alreadyOpen, open, pending]);
}
