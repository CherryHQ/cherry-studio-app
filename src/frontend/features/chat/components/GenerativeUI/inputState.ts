import { cacheService, type CacheService } from '@/frontend/data/CacheService';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { Field, FieldValue } from './program';

const CACHE_KEY = 'chat.interactive_inputs';
const MAX_CARDS = 64;

/** Only declared, validated edits cross the renderer boundary. Defaults come from the message. */
export function inputState(
  scope: string,
  source: string,
  fields: Field[],
  cache: Pick<CacheService, 'getPersist' | 'setPersist'> = cacheService,
) {
  const id = sha256HexOfText(JSON.stringify([scope, source]));
  const entries = () => {
    const stored = cache.getPersist(CACHE_KEY);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  };
  function edits(snapshot: Record<string, unknown>) {
    const changes: Record<string, FieldValue> = {};
    for (const field of fields) {
      const value = snapshot[field.key];
      if (field.accepts(value) && JSON.stringify(value) !== JSON.stringify(field.initial))
        changes[field.key] = value;
    }
    return changes;
  }
  const initialState = edits(entries()[id] ?? {});
  let currentEdits = initialState;
  return {
    initialState,
    read: () =>
      fields.map(({ key, label, initial, options }) => ({
        label,
        options,
        value: currentEdits[key] ?? initial,
      })),
    save(snapshot: Record<string, unknown>) {
      currentEdits = edits(snapshot);
      const current = { ...entries() };
      delete current[id];
      if (Object.keys(currentEdits).length) current[id] = currentEdits;
      cache.setPersist(CACHE_KEY, Object.fromEntries(Object.entries(current).slice(-MAX_CARDS)));
    },
  };
}
