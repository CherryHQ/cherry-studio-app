import { buildMessage, parseMessage } from '@openuidev/lang-core';

import { cacheService, type CacheService } from '@/frontend/data/CacheService';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { Field, FieldValue } from './program';

const CACHE_KEY = 'chat.interactive_inputs';
const MAX_CARDS = 64;
type Cache = Pick<CacheService, 'getPersist' | 'setPersist'>;
export type CardSource = { scope: string; source: string };

function key({ scope, source }: CardSource) {
  return sha256HexOfText(JSON.stringify([scope, source]));
}

// The folded reader can stay mounted behind an expanded answer. Observe only
// its own persisted blocks, including eviction and restoration to defaults.
export function observeCardInputs<T>(cards: CardSource[], project: () => T) {
  const keys = cards.map(key);
  let previous: { values: unknown[]; result: T } | undefined;
  return {
    subscribe: (notify: () => void) => cacheService.subscribe(CACHE_KEY, notify),
    getSnapshot() {
      const inputs = cacheService.getPersist(CACHE_KEY);
      const values = keys.map((id) => inputs[id]);
      if (previous && values.every((value, i) => value === previous?.values[i])) {
        return previous.result;
      }
      previous = { values, result: project() };
      return previous.result;
    },
  };
}

export function savedCard(card: CardSource, cache: Cache = cacheService) {
  const saved = cache.getPersist(CACHE_KEY)?.[key(card)];
  // Older profiles stored the field values directly.
  const message = typeof saved === 'string' ? parseMessage(saved) : undefined;
  const context = message?.context ?? saved;
  return {
    content: message?.content ?? card.source,
    state: context && typeof context === 'object' ? (context as Record<string, unknown>) : {},
    saved: !!saved,
  };
}

export function inputState(
  scope: string,
  source: string,
  fields: Field[],
  cache: Cache = cacheService,
  revision?: { patch: string; inherited: Record<string, unknown> },
  defaults: Record<string, unknown> = {},
) {
  const card = { scope, source: revision?.patch ?? source };
  const id = key(card);
  function edits(snapshot: Record<string, unknown>) {
    const changes: Record<string, FieldValue> = {};
    for (const field of fields) {
      const value = snapshot[field.key];
      if (field.accepts(value) && JSON.stringify(value) !== JSON.stringify(field.initial))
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
  const saved = savedCard(card, cache);
  const initialState = edits(saved.saved ? saved.state : (revision?.inherited ?? {}));
  function save(snapshot: Record<string, unknown>) {
    const currentEdits = edits(snapshot);
    const current = { ...cache.getPersist(CACHE_KEY) };
    delete current[id];
    if (revision || Object.keys(currentEdits).length) {
      // The SDK treats an inline content marker as a generation retry. A JSON
      // escape keeps pasted text in the context; parseMessage decodes it back.
      const context = JSON.stringify(currentEdits).replaceAll('>', '\\u003e');
      current[id] = buildMessage({ content: source, context, end: true });
    }
    cache.setPersist(CACHE_KEY, Object.fromEntries(Object.entries(current).slice(-MAX_CARDS)));
  }
  return {
    initialState,
    save,
    persistRevision:
      revision && !saved.saved
        ? () => {
            if (!cache.getPersist(CACHE_KEY)?.[id]) save(initialState);
          }
        : undefined,
  };
}
