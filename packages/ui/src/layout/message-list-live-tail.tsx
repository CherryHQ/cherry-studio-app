import {
  createContext,
  type ReactNode,
  type Ref,
  use,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export type MessageListLiveTailHandle = {
  setInView: (dataKey: string | undefined, isInView: boolean) => void;
};

type LiveTailSource = Readonly<
  MessageListLiveTailHandle & {
    get: () => boolean;
    /** Records the rendered value so descendants in the same render read it. */
    record: (dataKey: string | undefined, visibleOverride: boolean | undefined) => void;
    /** Wakes subscribers that did not render with the recorded value. */
    publish: () => void;
    subscribe: (listener: () => void) => () => void;
  }
>;

function createLiveTailSource(): LiveTailSource {
  let dataKey: string | undefined;
  let visibleOverride: boolean | undefined;
  let isInView = true;
  let publishedIsVisible = true;
  const listeners = new Set<() => void>();
  const get = () => visibleOverride ?? isInView;
  const publish = () => {
    const isVisible = get();
    if (publishedIsVisible === isVisible) return;
    publishedIsVisible = isVisible;
    for (const listener of listeners) listener();
  };
  return {
    get,
    record: (key, override) => {
      if (key !== dataKey) isInView = true;
      dataKey = key;
      visibleOverride = override;
    },
    publish,
    setInView: (key, next) => {
      if (key !== dataKey || isInView === next) return;
      isInView = next;
      publish();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const MessageListLiveTailContext = createContext<LiveTailSource | null>(null);
const unsubscribeNothing = () => {};

type MessageListLiveTailProviderProps = {
  children: ReactNode;
  dataKey?: string;
  isVisible?: boolean;
  ref?: Ref<MessageListLiveTailHandle>;
};

/**
 * Publishes whether the list's growing end is on screen or about to be. Only
 * streaming content reads it, so the value lives in a source instead of the
 * context value: a flip while scrolling reaches the streaming leaf without
 * re-rendering every settled message in the list.
 */
export function MessageListLiveTailProvider({
  children,
  dataKey,
  isVisible,
  ref,
}: MessageListLiveTailProviderProps) {
  const [source] = useState(createLiveTailSource);
  // Content and visibility can change in one commit; streaming parts rendered in
  // that pass must see the new value, as a context value would provide.
  source.record(dataKey, isVisible);
  useImperativeHandle(ref, () => source, [source]);
  useLayoutEffect(() => {
    source.publish();
  }, [dataKey, isVisible, source]);

  return <MessageListLiveTailContext value={source}>{children}</MessageListLiveTailContext>;
}

/**
 * Whether the growing end is in view. Settled content passes `false` and never
 * subscribes. Outside a message list (previews, share screens) it is always shown.
 */
export function useMessageListLiveTailVisible(isStreaming: boolean) {
  const source = use(MessageListLiveTailContext);
  const isTracked = isStreaming && source !== null;
  const subscribe = useCallback(
    (listener: () => void) => (isTracked ? source.subscribe(listener) : unsubscribeNothing),
    [isTracked, source],
  );
  const getSnapshot = useCallback(() => (isTracked ? source.get() : true), [isTracked, source]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
