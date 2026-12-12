import { useCallback, useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { usePersistCache } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { createDebouncedAction } from '@/frontend/utils/scheduling';
import type { RemoteModelOption } from '@/shared/contracts/remoteAgent';
import type { PersistCacheSchema } from '@/shared/data/cache/cacheSchemas';

import type { RemoteConversationSource } from './remoteContracts';

type PendingDraftWrite = {
  flush: () => void;
  flushTextOnly: () => void;
  cancel: () => void;
};
const DRAFT_PERSIST_DELAY_MS = 500;
const pendingWrites = new Map<string, PendingDraftWrite>();

type DraftSource = Pick<RemoteConversationSource, 'draftScope' | 'ref'>;
type ActiveDraft = PersistCacheSchema['remote_agent.active_drafts'][string];

function draftSourceKey(source: DraftSource) {
  return `${source.draftScope}:${source.ref.connectionId}`;
}

export function remoteDraftKey(source: DraftSource, identity: string) {
  return `${draftSourceKey(source)}:${identity}`;
}

export function readActiveRemoteDraft(source: DraftSource): ActiveDraft | undefined {
  const saved = cacheService.getPersist('remote_agent.active_drafts')[draftSourceKey(source)];
  if (saved && readRemoteDraft(remoteDraftKey(source, `draft:${saved.draftId}`)).length > 0)
    return saved;
}

export function writeActiveRemoteDraft(source: DraftSource, { draftId, agentId }: ActiveDraft) {
  const current = cacheService.getPersist('remote_agent.active_drafts');
  const key = draftSourceKey(source);
  if (current[key]?.draftId === draftId && current[key].agentId === agentId) return;
  cacheService.setPersist('remote_agent.active_drafts', {
    ...current,
    [key]: agentId === undefined ? { draftId } : { draftId, agentId },
  });
}

export function clearActiveRemoteDraft(source: DraftSource, draftId?: string) {
  const key = draftSourceKey(source);
  const saved = cacheService.getPersist('remote_agent.active_drafts')[key];
  const departingId = draftId ?? saved?.draftId;
  // A navigation action can precede unmount. Drain its edit without invoking onPersist so
  // the departing writer saves its text without clobbering or republishing the active pointer.
  if (departingId !== undefined) {
    pendingWrites.get(remoteDraftKey(source, `draft:${departingId}`))?.flushTextOnly();
  }
  const current = cacheService.getPersist('remote_agent.active_drafts');
  if (!current[key] || (draftId !== undefined && current[key].draftId !== draftId)) return;
  const next = { ...current };
  delete next[key];
  cacheService.setPersist('remote_agent.active_drafts', next);
}

export function writeRemoteDraftModel(key: string, agentId: string, model?: RemoteModelOption) {
  const current = cacheService.getPersist('remote_agent.draft_models');
  if (!model && current[key]?.agentId !== agentId) return;
  const next = { ...current };
  if (model) next[key] = { agentId, model };
  else delete next[key];
  cacheService.setPersist('remote_agent.draft_models', next);
}

export function useRemoteDraftModel(key: string, agentId?: string) {
  const [selections] = usePersistCache('remote_agent.draft_models');
  const saved = selections[key];
  const setModel = useCallback(
    (model?: RemoteModelOption) => {
      if (agentId) writeRemoteDraftModel(key, agentId, model);
    },
    [key, agentId],
  );
  return { model: saved && saved.agentId === agentId ? saved.model : undefined, setModel };
}

/** Reads a saved draft without subscribing, so typing does not re-render the chat screen. */
export function readRemoteDraft(key: string): string {
  return cacheService.getPersist('remote_agent.drafts')[key] ?? '';
}

function writeRemoteDraft(key: string, text: string) {
  const drafts = cacheService.getPersist('remote_agent.drafts');
  if (drafts[key] !== text)
    cacheService.setPersist('remote_agent.drafts', { ...drafts, [key]: text });
}

type DraftPersistenceOptions = {
  getLatestText?: () => string;
  onPersist?: (key: string, text: string) => void;
};

function createDraftWriter(key: string) {
  let latestText = readRemoteDraft(key);
  let options: DraftPersistenceOptions | undefined;
  const persist = (text: string, notify = true) => {
    pendingWrites.get(key)?.cancel();
    pendingWrites.delete(key);
    latestText = text;
    writeRemoteDraft(key, text);
    if (notify) options?.onPersist?.(key, text);
  };
  const action = createDebouncedAction(() => persist(latestText), DRAFT_PERSIST_DELAY_MS);
  const pendingWrite: PendingDraftWrite = {
    flush: action.flush,
    flushTextOnly: () => persist(options?.getLatestText?.() ?? latestText, false),
    cancel: action.cancel,
  };
  return {
    key,
    flush: action.flush,
    update(text: string, nextOptions?: DraftPersistenceOptions) {
      options = nextOptions;
      if (text === latestText) return;
      latestText = text;
      if (AppState.currentState !== 'active') {
        persist(text);
      } else {
        pendingWrites.get(key)?.cancel();
        pendingWrites.set(key, pendingWrite);
        action.schedule();
      }
    },
    flushLatest() {
      const text = options?.getLatestText?.() ?? latestText;
      const isDirty = text !== latestText || pendingWrites.get(key) === pendingWrite;
      // A clean mount may be observing an older snapshot of another editor's draft.
      if (isDirty) persist(text);
    },
  };
}

/**
 * Saves the composer text once typing pauses: each save serializes every draft into the store.
 * Leaving the draft, switching to another key, or backgrounding the app saves pending text at once.
 */
export function useRemoteDraftPersistence(
  key: string,
  text: string,
  options?: DraftPersistenceOptions,
) {
  const writer = useRef<ReturnType<typeof createDraftWriter> | null>(null);
  useLayoutEffect(() => {
    if (writer.current?.key !== key) {
      // The synchronous reader may already point at the incoming composer.
      writer.current?.flush();
      writer.current = createDraftWriter(key);
    }
    writer.current.update(text, options);
  }, [key, text, options]);
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') writer.current?.flushLatest();
    });
    return () => {
      subscription.remove();
      writer.current?.flushLatest();
      writer.current = null;
    };
  }, []);
}
