import { clearInitialURL, useLinkingURL } from 'expo-linking';
import { useEffect, useEffectEvent, useRef } from 'react';

/**
 * Consumes the original link once before the route hands it off for authorization.
 * Routes that can fall back without a link can clear their navigation immediately.
 */
export function useAuthorizationReturn(
  onReturn: (url: string | null) => void,
  { waitForLink = false }: { waitForLink?: boolean } = {},
) {
  const url = useLinkingURL();
  const handled = useRef(false);
  const deliver = useEffectEvent(onReturn);

  useEffect(() => {
    if (handled.current || (waitForLink && !url)) return;
    handled.current = true;
    clearInitialURL();
    deliver(url);
  }, [url, waitForLink]);
}
