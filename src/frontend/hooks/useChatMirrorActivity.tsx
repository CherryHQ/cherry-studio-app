import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import {
  createContext,
  type PropsWithChildren,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

type ChatMirrorActivityStore = {
  getSnapshot: () => CherryIpState;
  setState: (next: CherryIpState) => void;
  subscribe: (listener: () => void) => () => void;
};

function createChatMirrorActivityStore(): ChatMirrorActivityStore {
  let state: CherryIpState = 'idle';
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    setState: (next) => {
      if (next === state) return;
      state = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const EMPTY_MIRROR_ACTIVITY_STORE = createChatMirrorActivityStore();
const ChatMirrorActivityStoreContext = createContext<ChatMirrorActivityStore | null>(null);

/** Scopes live conversation activity between the chat transcript and its sibling header mirror. */
export function ChatMirrorActivityScope({ children }: PropsWithChildren) {
  const [store] = useState(createChatMirrorActivityStore);
  return <ChatMirrorActivityStoreContext value={store}>{children}</ChatMirrorActivityStoreContext>;
}

/** Publishes live conversation activity to the floating header mirror without re-rendering the frame. */
export function usePublishChatMirrorActivity(state: CherryIpState) {
  const store = use(ChatMirrorActivityStoreContext);
  useEffect(() => {
    store?.setState(state);
  }, [state, store]);
  useEffect(() => {
    if (!store) return;
    return () => store.setState('idle');
  }, [store]);
}

export function useChatMirrorActivity(): CherryIpState {
  const store = use(ChatMirrorActivityStoreContext) ?? EMPTY_MIRROR_ACTIVITY_STORE;
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
