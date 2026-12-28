import { ReadingFrame } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';

import {
  selectAppSearchItem,
  useAppSearchRoute,
  type AppSearchRequest,
} from '@/frontend/appShell/search';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { AppSearchPanel } from './AppSearchPanel';

type StoredSearchRequest = AppSearchRequest<unknown, unknown, unknown>;
export function SearchScreen() {
  const params = useLocalSearchParams<{ searchSessionId?: string | string[] }>();
  const searchSessionId = getSingleRouteParam(params.searchSessionId);
  const session = useAppSearchRoute(searchSessionId);

  if (!searchSessionId || !session) {
    return null;
  }

  return (
    <ReadingFrame>
      <AppSearchRoutePage request={session.request} searchSessionId={searchSessionId} />
    </ReadingFrame>
  );
}

function AppSearchRoutePage({
  request,
  searchSessionId,
}: {
  request: StoredSearchRequest;
  searchSessionId: string;
}) {
  const router = useRouter();
  const isLeavingRef = useRef(false);
  // A result press always closes the route; the caller acts on the item once the exit finishes.
  const handleSelect = useCallback(
    (item: unknown) => {
      if (isLeavingRef.current) return;
      isLeavingRef.current = true;
      selectAppSearchItem(searchSessionId, item);
      router.back();
    },
    [router, searchSessionId],
  );
  const handleClose = useCallback(() => {
    if (isLeavingRef.current) return;
    isLeavingRef.current = true;
    router.back();
  }, [router]);

  return (
    <AppSearchPanel
      onClose={handleClose}
      onSelect={handleSelect}
      // The stored request is erased to unknown; the panel draws it without reading its types.
      request={request as AppSearchRequest<unknown>}
    />
  );
}

export { AppSearchPanel } from './AppSearchPanel';
