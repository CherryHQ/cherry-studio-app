import { cacheService, type CacheService } from '@/frontend/data/CacheService';
import { openCardDraft, trackCardWrite, type CardIdentity } from '@/frontend/data/cardDrafts';
import { createDebouncedAction } from '@/frontend/utils/scheduling';
import type { CardTextSnapshots } from '@/shared/contracts/storage';
import type { Field, FieldValue } from '@/shared/utils/interactive';
import { sha256HexOfText } from '@/shared/utils/sha256';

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

export function inputState(
  scope: string,
  source: string,
  fields: Field[],
  {
    cache = cacheService,
    identity,
    snapshots,
    revision,
    defaults = {},
  }: {
    cache?: CacheService;
    identity?: CardIdentity;
    snapshots?: CardTextSnapshots;
    revision?: CardRevision;
    defaults?: Record<string, unknown>;
  } = {},
) {
  const id = key({ scope, source: revision?.patch ?? source });
  const cached = cache.get(id);
  const device = identity
    ? openCardDraft(identity, source, fields, { cache, snapshots })
    : undefined;
  const samePart = !identity || !cached?.owner || cached.owner.partId === identity.partId;
  const hot =
    cached && samePart && (!revision || cached.content === source) ? cached.state : undefined;
  const initialState = acceptedEdits(
    fields,
    defaults,
    hot ?? device?.values ?? revision?.inherited,
  );
  let last = initialState;
  const pending = new Set<string>();
  const owner = identity
    ? { sessionId: identity.sessionId, messageId: identity.messageId, partId: identity.partId }
    : undefined;
  let textChanged: (() => void) | undefined;
  const sliderWrite = createDebouncedAction(flush, 180);
  let notify: ((ok: boolean) => void) | undefined;
  let untrack: (() => void) | undefined;
  function unschedule() {
    sliderWrite.cancel();
    untrack?.();
    untrack = undefined;
  }
  function cancel() {
    unschedule();
    pending.clear();
  }
  function flush() {
    unschedule();
    if (!device || !pending.size) return;
    const ok = device.write(last, 'auto', pending);
    if (ok) pending.clear();
    notify?.(ok);
  }
  function remember(state: Record<string, FieldValue>) {
    if (revision) cache.set(id, { content: source, state, owner });
    else if (Object.keys(state).length) cache.set(id, { state, owner });
    else cache.delete(id);
  }
  function save(snapshot: Record<string, unknown>) {
    const state = acceptedEdits(fields, defaults, snapshot);
    remember(state);
    if (device) {
      let immediate = false;
      for (const field of fields) {
        if (
          field.inspection ||
          JSON.stringify(state[field.key]) === JSON.stringify(last[field.key])
        )
          continue;
        if (field.control === 'TextField') {
          textChanged?.();
          continue;
        }
        pending.add(field.key);
        if (field.control !== 'Slider') immediate = true;
      }
      last = state;
      if (immediate) flush();
      else if (pending.size) {
        if (identity && !untrack) untrack = trackCardWrite({ identity, cache, flush, cancel });
        sliderWrite.schedule();
      }
    }
  }
  let initialized = false;
  return {
    initialState,
    save,
    flush,
    device,
    listen(callback?: (ok: boolean) => void, changed?: () => void) {
      notify = callback;
      textChanged = changed;
    },
    change(mode: 'memory' | 'device' | 'text' | 'reset') {
      cancel();
      if (mode === 'reset') {
        last = {};
        remember(last);
      }
      return device?.write(last, mode) ?? true;
    },
    rememberRevision:
      revision || device
        ? () => {
            if (initialized) return;
            initialized = true;
            if (!samePart || !cache.get(id) || (identity && !cached?.owner)) remember(initialState);
            if (device && (device.initialize || (hot && !cached?.owner))) {
              const ok = device.write(last);
              notify?.(ok);
            }
          }
        : undefined,
  };
}
