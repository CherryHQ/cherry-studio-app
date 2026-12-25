import { cacheService, type CacheService } from '@/frontend/data/CacheService';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { Field, FieldValue } from './program';

type Cache = Pick<CacheService, 'get' | 'set' | 'delete'>;
export type CardSource = { scope: string; source: string };
export type CardRevision = { patch: string; inherited: Record<string, unknown> };

function key({ scope, source }: CardSource) {
  return `chat.interactive_inputs.${sha256HexOfText(JSON.stringify([scope, source]))}` as const;
}

// A folded reader can stay mounted behind an expanded answer. Observe only
// its own blocks, including eviction and restoration to defaults.
export function observeCardInputs<T>(cards: CardSource[], project: () => T) {
  const keys = cards.map(key);
  let previous: { values: unknown[]; result: T } | undefined;
  return {
    subscribe(notify: () => void) {
      const unsubscribe = keys.map((id) => cacheService.subscribe(id, notify));
      return () => unsubscribe.forEach((stop) => stop());
    },
    getSnapshot() {
      const values = keys.map((id) => cacheService.get(id));
      if (previous && values.every((value, i) => value === previous?.values[i])) {
        return previous.result;
      }
      previous = { values, result: project() };
      return previous.result;
    },
  };
}

export function cachedCard(card: CardSource, cache: Cache = cacheService) {
  return cache.get(key(card));
}

export function acceptedEdits(
  fields: Field[],
  defaults: Record<string, unknown>,
  snapshot: Record<string, unknown> = {},
) {
  const changes: Record<string, FieldValue> = {};
  for (const field of fields) {
    const value = snapshot[field.key];
    if (field.accepts(value, 'draft') && JSON.stringify(value) !== JSON.stringify(field.initial))
      changes[field.key] = value;
  }
  // Local step/toggle state may have no input control.
  for (const [name, initial] of Object.entries(defaults)) {
    if (fields.some((field) => field.key === name)) continue;
    const value = snapshot[name];
    if (
      typeof value === typeof initial &&
      value !== initial &&
      (typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= 512))
    )
      changes[name] = value;
  }
  return changes;
}

export function inputState(
  scope: string,
  source: string,
  fields: Field[],
  {
    cache = cacheService,
    revision,
    defaults = {},
  }: {
    cache?: Cache;
    revision?: CardRevision;
    defaults?: Record<string, unknown>;
  } = {},
) {
  const id = key({ scope, source: revision?.patch ?? source });
  const cached = cache.get(id);
  const initialState = acceptedEdits(fields, defaults, cached?.state ?? revision?.inherited);
  function save(snapshot: Record<string, unknown>) {
    const state = acceptedEdits(fields, defaults, snapshot);
    if (revision) cache.set(id, { content: source, state });
    else if (Object.keys(state).length) cache.set(id, { state });
    else cache.delete(id);
  }
  return {
    initialState,
    save,
    rememberRevision:
      revision && !cached
        ? () => {
            if (!cache.get(id)) save(initialState);
          }
        : undefined,
  };
}
