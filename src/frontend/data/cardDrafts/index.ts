import type { CardTextSnapshots } from '@/shared/contracts/storage';
import type { CardDraftRecord } from '@/shared/data/cache/cacheSchemas';
import type { SavedCardRevision } from '@/shared/data/types/cardRevision';
import type { Field, FieldValue } from '@/shared/utils/interactive';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { cacheService, type CacheService } from '../CacheService';

export type CardIdentity = {
  sessionId: string;
  messageId: string;
  partId: string;
  blockKey: string;
  revision?: SavedCardRevision | null;
};
const drafts = 'chat.card_drafts_v1';
function draftId({ sessionId, messageId, partId, blockKey }: CardIdentity) {
  return sha256HexOfText(JSON.stringify([sessionId, messageId, partId, blockKey]));
}

// A slider can still be settling when an answer arrives or its session
// disappears. Publish it before inheritance, and discard it before deletion.
type PendingWrite = {
  identity: CardIdentity;
  cache: CacheService;
  flush: () => void;
  cancel: () => void;
};
const pendingWrites = new Set<PendingWrite>();
export function trackCardWrite(write: PendingWrite) {
  pendingWrites.add(write);
  return () => pendingWrites.delete(write);
}

export async function removeCardDrafts(
  snapshots: CardTextSnapshots,
  {
    sessionId,
    messageIds,
    cache = cacheService,
  }: { sessionId?: string; messageIds?: readonly string[]; cache?: CacheService } = {},
) {
  for (const write of pendingWrites) {
    if (
      write.cache !== cache ||
      (sessionId && write.identity.sessionId !== sessionId) ||
      (messageIds && !messageIds.includes(write.identity.messageId))
    )
      continue;
    write.cancel();
  }
  for (const key of cache.memoryKeysWithPrefix('chat.interactive_inputs.')) {
    const owner = cache.get(key)?.owner;
    if (
      !sessionId ||
      (owner?.sessionId === sessionId && (!messageIds || messageIds.includes(owner.messageId)))
    )
      cache.delete(key);
  }
  const all = cache.getPersist(drafts);
  const next = { ...all };
  const removals: Promise<boolean>[] = [];
  let changed = false;
  for (const [id, draft] of Object.entries(next)) {
    if (
      !draft ||
      (sessionId && draft.sessionId !== sessionId) ||
      (messageIds && !messageIds.includes(draft.messageId))
    )
      continue;
    if (draft.privateRef) removals.push(snapshots.removeCardTextSnapshot(id, draft.privateRef));
    delete next[id];
    changed = true;
  }
  if (changed) cache.setPersist(drafts, next);
  const removed = await Promise.all(removals);
  return !cache.hasPersistFailure(drafts) && removed.every(Boolean);
}

function inheritedValue(field: Field, parent: CardDraftRecord) {
  const value = parent.values[field.key];
  if (!field.optionKeys) return value;
  const prior = parent.optionKeys?.[field.key];
  if (!Array.isArray(prior)) return;
  const map = (index: unknown) =>
    typeof index === 'number' ? field.optionKeys!.indexOf(prior[index]) : -1;
  return Array.isArray(value) ? value.map(map) : map(value);
}

// Only a confirmed message has an identity. Memory entries, query results,
// inspection state and unbound state variables are never written wholesale.
export function openCardDraft(
  identity: CardIdentity,
  content: string,
  fields: Field[],
  {
    cache = cacheService,
    snapshots,
    readText = true,
  }: { cache?: CacheService; snapshots?: CardTextSnapshots; readText?: boolean } = {},
) {
  const { sessionId, messageId, revision } = identity;
  const id = draftId(identity);
  const digest = sha256HexOfText(content);
  const current = () => cache.getPersist(drafts)?.[id];
  const existing = current();
  const saved = existing?.digest === digest ? existing : undefined;
  const base = revision?.base;
  const parent =
    !saved && base ? cache.getPersist(drafts)?.[draftId({ sessionId, ...base })] : undefined;
  const inherit = !!parent && parent.digest === base?.digest && !!parent.values;
  const structured = fields.filter((f) => !f.inspection && f.control !== 'TextField');
  const text = fields.filter((f) => f.control === 'TextField');
  const values: Record<string, FieldValue> = {};
  let failed = cache.hasPersistFailure(drafts);
  let dropped = !!saved?.dropped;
  if (inherit) {
    dropped = Object.keys(parent.values).some((key) => !revision?.inherit.includes(key));
  }
  for (const field of structured) {
    const value =
      inherit && revision?.inherit.includes(field.key)
        ? inheritedValue(field, parent)
        : saved?.values?.[field.key];
    if (field.accepts(value)) values[field.key] = value;
    else if (value !== undefined) dropped = true;
  }
  if (readText && snapshots && saved?.privateRef && text.length) {
    const snapshot = snapshots.readCardTextSnapshot(id, saved.privateRef);
    if (snapshot) {
      for (const field of text) {
        const value = snapshot[field.key];
        if (field.accepts(value)) values[field.key] = value;
      }
    } else failed = true;
  }
  const optionKeys = Object.fromEntries(
    structured.flatMap((field) => (field.optionKeys ? [[field.key, field.optionKeys]] : [])),
  );
  function write(
    state: Record<string, FieldValue>,
    mode: 'auto' | 'text' | 'reset' | 'memory' | 'device' = 'auto',
    changed?: Set<string>,
  ) {
    const prior = current();
    const record = prior?.digest === digest ? prior : undefined;
    if (mode === 'auto' && record?.memoryOnly) return true;
    if (mode === 'auto' && prior && !record && prior !== existing) return false;
    let ref = record?.privateRef;
    const memoryOnly = mode === 'memory' || (mode === 'reset' && record?.memoryOnly);
    const next: CardDraftRecord = { sessionId, messageId, digest, values: {} };
    if (memoryOnly) next.memoryOnly = true;
    if (mode === 'auto' && dropped && !changed) next.dropped = true;
    if (!memoryOnly && mode !== 'reset') {
      if (changed && record) next.values = { ...record.values };
      for (const field of structured) {
        if (changed && record && !changed.has(field.key)) continue;
        const value = state[field.key];
        if (field.accepts(value)) next.values[field.key] = value;
        else delete next.values[field.key];
      }
      if (Object.keys(optionKeys).length) next.optionKeys = optionKeys;
      if (mode === 'text') {
        const snapshot: Record<string, string> = {};
        for (const field of text) {
          const value = state[field.key];
          if (typeof value === 'string' && field.accepts(value)) snapshot[field.key] = value;
        }
        ref = undefined;
        if (Object.keys(snapshot).length) {
          const savedRef = snapshots?.saveCardTextSnapshot(id, snapshot);
          if (!savedRef) return false;
          ref = savedRef;
        }
      }
      if (ref) next.privateRef = ref;
    }
    const previous = cache.getPersist(drafts);
    const all = { ...previous };
    // An empty snapshot on a revision is intentional. Reset must not inherit again.
    if (revision || next.memoryOnly || next.privateRef || Object.keys(next.values).length)
      all[id] = next;
    else delete all[id];
    cache.setPersist(drafts, all);
    // The cache updates memory before writing to disk. Keep the old snapshot reachable
    // if the replacement reference could not be persisted.
    if (mode === 'text' && cache.hasPersistFailure(drafts)) {
      cache.setPersist(drafts, previous);
      if (next.privateRef) void snapshots?.removeCardTextSnapshot(id, next.privateRef);
      return false;
    }
    if (prior?.privateRef && prior.privateRef !== next.privateRef)
      void snapshots?.removeCardTextSnapshot(id, prior.privateRef);
    return !cache.hasPersistFailure(drafts);
  }
  return {
    values,
    write,
    failed,
    dropped,
    hasText: !!text.length,
    memoryOnly: !!saved?.memoryOnly,
    initialize: (!!revision && !saved) || (!!existing && !saved),
  };
}

// Capture the parent's edits when the revision arrives, including offscreen
// answers. Opening an old branch later must not re-read a now-edited parent.
export function captureCardRevision(
  sessionId: string,
  messageId: string,
  revision: SavedCardRevision,
  snapshots: CardTextSnapshots,
  cache = cacheService,
) {
  const { partId, blockKey } = revision.patch;
  if (revision.base) {
    const parentId = draftId({ sessionId, ...revision.base });
    for (const write of pendingWrites)
      if (write.cache === cache && draftId(write.identity) === parentId) write.flush();
  }
  const identity = { sessionId, messageId, partId, blockKey, revision };
  const validation =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- only revisions need the parser
    require('@/shared/utils/interactive') as typeof import('@/shared/utils/interactive');
  const definition = validation.readValidatedStatic(revision.content);
  if (!definition) return;
  const draft = openCardDraft(identity, revision.content, definition.program.fields, {
    cache,
    snapshots,
    readText: false,
  });
  if (draft.initialize) draft.write(draft.values);
}
