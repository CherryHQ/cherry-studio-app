import { createContext, useLayoutEffect, useState, useSyncExternalStore } from 'react';

import type { CherryMessagePart } from '@/shared/data/types/message';

type MessagePartsSnapshot = readonly CherryMessagePart[] | undefined;

export type MessageWebSearchStore = {
  getSnapshot: () => MessagePartsSnapshot;
  subscribe: (listener: () => void) => () => void;
};

function createStore(snapshot?: MessagePartsSnapshot) {
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (parts: MessagePartsSnapshot) => {
      if (snapshot === parts) return;
      snapshot = parts;
      for (const listener of listeners) listener();
    },
  };
}

export const MessageWebSearchContext = createContext<MessageWebSearchStore | undefined>(undefined);
const emptyStore = createStore();

export function useMessageWebSearchStore(
  parts: readonly CherryMessagePart[],
): MessageWebSearchStore {
  const [store] = useState(() => createStore(parts));
  useLayoutEffect(() => {
    store.publish(parts);
  }, [parts, store]);
  return store;
}

export function useMessageWebSearchSnapshot(store: MessageWebSearchStore = emptyStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
