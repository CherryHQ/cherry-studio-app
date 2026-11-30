import { useEffect } from 'react';

import type { ConversationRef } from '../contracts';

/** Releases the staged draft only after navigation accepts its newly created conversation. */
export function useRemoteDraftPromotion(
  pending: { conversation: ConversationRef; release(): void } | undefined,
  alreadyOpen: boolean,
  open?: (ref: ConversationRef) => boolean,
) {
  useEffect(() => {
    if (!alreadyOpen && pending && open?.(pending.conversation)) pending.release();
  }, [alreadyOpen, open, pending]);
}
