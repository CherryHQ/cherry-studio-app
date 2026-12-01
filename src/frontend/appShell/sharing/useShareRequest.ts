import { useEffect, useState } from 'react';

import { claimShareRequest, getShareRequest, scheduleShareFinish } from './shareRequest';

/** Claims a request for this route and defers release across a route remount. */
export function useShareRequest(requestId?: string) {
  const [request] = useState(() => getShareRequest(requestId));
  useEffect(() => {
    if (!request) return;
    claimShareRequest(request.id);
    return () => scheduleShareFinish(request.id);
  }, [request]);
  return request;
}
