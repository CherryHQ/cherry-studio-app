import { router } from 'expo-router';

import { createAppSearchSession, finishAppSearchSession } from './appSearchSession';
import type { AppSearchOutcome, AppSearchRequest } from './types';

async function open<TItem, TFilters = undefined, TFilterContext = undefined>(
  request: AppSearchRequest<TItem, TFilters, TFilterContext>,
  /** Runs on result press, before the route exits and delivers the selected item. */
  onSelectionStart?: () => void,
): Promise<AppSearchOutcome<TItem>> {
  const { outcome, sessionId: searchSessionId } = createAppSearchSession(request, onSelectionStart);

  if (!searchSessionId) {
    return outcome;
  }

  try {
    router.push({ params: { searchSessionId }, pathname: '/search' });
  } catch {
    finishAppSearchSession(searchSessionId);
  }

  return outcome;
}

const appSearchActions = { open } as const;

/** Stable feature action; query text and results stay local to the search route. */
export function useAppSearch() {
  return appSearchActions;
}
