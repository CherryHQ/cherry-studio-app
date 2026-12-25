import {
  createContext,
  type PropsWithChildren,
  use,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export type ChatRealtimeHeaderAvailability = 'hidden' | 'ready' | 'disabled';

export type ChatRealtimeHeaderTrigger = {
  disabled: boolean;
  ensureSession: () => Promise<string | undefined>;
};

type ChatRealtimeHeaderStore = {
  getAvailability: () => ChatRealtimeHeaderAvailability;
  ensureSession: () => Promise<string | undefined>;
  setTrigger: (
    nextAvailability: ChatRealtimeHeaderAvailability,
    nextEnsureSession: (() => Promise<string | undefined>) | null,
  ) => void;
  subscribe: (listener: () => void) => () => void;
};

function createChatRealtimeHeaderStore(): ChatRealtimeHeaderStore {
  let availability: ChatRealtimeHeaderAvailability = 'hidden';
  let ensureSessionFn: (() => Promise<string | undefined>) | null = null;
  const listeners = new Set<() => void>();
  return {
    getAvailability: () => availability,
    ensureSession: () => ensureSessionFn?.() ?? Promise.resolve(undefined),
    setTrigger: (nextAvailability, nextEnsureSession) => {
      ensureSessionFn = nextEnsureSession;
      if (nextAvailability === availability) return;
      availability = nextAvailability;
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

const EMPTY_STORE = createChatRealtimeHeaderStore();
const ChatRealtimeHeaderStoreContext = createContext<ChatRealtimeHeaderStore | null>(null);

/** Scopes the Realtime Voice trigger between the chat composer and its sibling header. */
export function ChatRealtimeHeaderScope({ children }: PropsWithChildren) {
  const [store] = useState(createChatRealtimeHeaderStore);
  return <ChatRealtimeHeaderStoreContext value={store}>{children}</ChatRealtimeHeaderStoreContext>;
}

/** Publishes the active chat's Realtime Voice trigger synchronously before paint without re-rendering the frame. */
export function usePublishChatRealtimeTrigger(trigger: ChatRealtimeHeaderTrigger | null) {
  const store = use(ChatRealtimeHeaderStoreContext);
  const availability: ChatRealtimeHeaderAvailability = !trigger
    ? 'hidden'
    : trigger.disabled
      ? 'disabled'
      : 'ready';
  const ensureSession = trigger?.ensureSession ?? null;
  useLayoutEffect(() => {
    store?.setTrigger(availability, ensureSession);
  }, [availability, ensureSession, store]);
  useLayoutEffect(() => {
    if (!store) return;
    return () => store.setTrigger('hidden', null);
  }, [store]);
}

export function useChatRealtimeHeaderAvailability(): ChatRealtimeHeaderAvailability {
  const store = use(ChatRealtimeHeaderStoreContext) ?? EMPTY_STORE;
  return useSyncExternalStore(store.subscribe, store.getAvailability, store.getAvailability);
}

export function useChatRealtimeHeaderStore() {
  return use(ChatRealtimeHeaderStoreContext) ?? EMPTY_STORE;
}
