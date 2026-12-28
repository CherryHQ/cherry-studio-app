import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ConversationSource, ConversationSourceRef } from '../contracts';
import { useConversationSources } from '../ConversationProvider';

const SourceContext = createContext<ConversationSource | null>(null);

/** One catalog/route consumer. Retired bindings cannot carry cached rows into replacement credentials. */
export function ConversationSourceBoundary({
  source: ref,
  fallback,
  children,
}: PropsWithChildren<{
  source: ConversationSourceRef;
  fallback(state: 'loading' | 'error'): ReactNode;
}>) {
  const sources = useConversationSources();
  const key = JSON.stringify(ref);
  const [resolved, setResolved] = useState<{
    owner: typeof sources;
    key: string;
    source?: ConversationSource;
    failed?: boolean;
  }>(() => ({ owner: sources, key, source: sources.peek?.(ref) }));
  useEffect(() => {
    const lifetime = new AbortController();
    let release: (() => void) | undefined;
    let unsubscribe: (() => void) | undefined;
    let opening = false;
    const open = () => {
      if (opening || lifetime.signal.aborted) return;
      opening = true;
      unsubscribe?.();
      release?.();
      const source = sources.peek?.(ref);
      setResolved((current) =>
        current.owner === sources &&
        current.key === key &&
        current.source === source &&
        !current.failed
          ? current
          : { owner: sources, key, source },
      );
      void sources
        .open(ref, lifetime.signal)
        .then((retained) => {
          if (lifetime.signal.aborted) {
            retained.release();
            return;
          }
          release = retained.release;
          unsubscribe = retained.source.state.subscribe(() => {
            const { availability } = retained.source.state.getSnapshot();
            if (availability.state === 'disabled' && availability.reason === 'retired') open();
          });
          setResolved((current) =>
            current.owner === sources && current.key === key && current.source === retained.source
              ? current
              : { owner: sources, key, source: retained.source },
          );
        })
        .catch(() => {
          if (!lifetime.signal.aborted) setResolved({ owner: sources, key, failed: true });
        })
        .finally(() => {
          opening = false;
        });
    };
    open();
    return () => {
      lifetime.abort();
      unsubscribe?.();
      release?.();
    };
    // Equivalent source addresses retain the same observation owner.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, key]);
  const current =
    resolved.owner === sources && resolved.key === key
      ? resolved
      : { source: sources.peek?.(ref), failed: false };
  return (
    <SourceContext value={current?.source ?? null}>
      {current?.source ? children : fallback(current?.failed ? 'error' : 'loading')}
    </SourceContext>
  );
}
export function ConversationSourceScope({
  value,
  children,
}: PropsWithChildren<{ value: ConversationSource }>) {
  return <SourceContext value={value}>{children}</SourceContext>;
}
export function useOptionalConversationSource() {
  return use(SourceContext);
}
export function useConversationSource() {
  const source = use(SourceContext);
  if (!source) throw new Error('ConversationSourceBoundary is required');
  return source;
}
export function useConversationSourceState() {
  const source = useConversationSource();
  return useSyncExternalStore(
    source.state.subscribe,
    source.state.getSnapshot,
    source.state.getSnapshot,
  );
}
