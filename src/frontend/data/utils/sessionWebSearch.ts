import { cacheService } from '@/frontend/data/CacheService';

const CACHE_KEY = 'chat.minimal_web_search_sessions';

export function getSessionWebSearch(sessionId: string): boolean {
  return cacheService.getPersist(CACHE_KEY)[sessionId] === true;
}

export function subscribeSessionWebSearch(listener: () => void) {
  return cacheService.subscribe(CACHE_KEY, listener);
}

export function setSessionWebSearch(sessionId: string, enabled: boolean) {
  const selections = { ...cacheService.getPersist(CACHE_KEY) };
  if (enabled) selections[sessionId] = true;
  else delete selections[sessionId];
  cacheService.setPersist(CACHE_KEY, selections);
}

export function pruneSessionWebSearch(sessionIds: readonly string[]) {
  const selections = { ...cacheService.getPersist(CACHE_KEY) };
  let changed = false;
  for (const sessionId of sessionIds) {
    if (!Object.hasOwn(selections, sessionId)) continue;
    delete selections[sessionId];
    changed = true;
  }
  if (changed) cacheService.setPersist(CACHE_KEY, selections);
}
