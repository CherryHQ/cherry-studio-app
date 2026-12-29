import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { RemoteAttentionKind, RemoteAttentionSummary } from '@/shared/contracts/remoteAgent';

import type { CatalogCursor } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import { useRemoteConversationSource } from './useRemoteConversationSource';

const CATALOG_SYNC_INTERVAL_MS = 8_000;

export function useRemoteAttentionList(enabled: boolean, kinds?: readonly RemoteAttentionKind[]) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const maySupport = Boolean(source.catalog.supportsAttention?.() && source.catalog.listAttention);
  const active = Boolean(enabled && maySupport && availability.state === 'enabled');

  const query = useInfiniteQuery({
    queryKey: [
      'conversation-catalog',
      source.ref,
      source.catalog.cacheScope ?? source.scope,
      'attention',
      ...(kinds ?? []),
    ] as const,
    initialPageParam: undefined as CatalogCursor | undefined,
    queryFn: ({ pageParam, signal }) => source.catalog.listAttention!({ kinds }, pageParam, signal),
    getNextPageParam: (page) => page.next,
    enabled: active,
    retry: false,
    staleTime: 5_000,
  });

  const isUnsupported =
    query.error instanceof ConversationReadError &&
    (query.error.failure.code === 'upgrade-required' || query.error.failure.code === 'unsupported');
  const supported = Boolean(maySupport && !isUnsupported);
  const items = useMemo(
    () => (supported ? (query.data?.pages.flatMap((page) => page.items) ?? []) : []),
    [query.data, supported],
  );
  const summary = query.data?.pages[0]?.summary;

  return {
    ...query,
    items,
    summary,
    supported,
    isLoading: active && supported && query.isLoading,
    isError: supported && query.isError,
  };
}

/**
 * Lightweight foreground `agent.catalog.sync` driver. Polls O(1) desktop revision metadata while
 * enabled, invalidating changed domains and silently disabling itself on older v0.14.1 hosts.
 */
export function useRemoteCatalogSync(enabled: boolean) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const queryClient = useQueryClient();
  const [summaryState, setSummaryState] = useState<{
    scope: string;
    summary: RemoteAttentionSummary;
  }>(() => ({
    scope: source.scope,
    summary: { pendingInteractionCount: 0, activeExecutionCount: 0 },
  }));
  const [unsupportedScope, setUnsupportedScope] = useState<string | null>(null);
  const cursorRef = useRef<{
    scope: string;
    catalogEpoch?: string;
    sinceRevision?: string;
    attentionRevision?: string;
  }>({
    scope: source.scope,
  });

  const unsupported = unsupportedScope === source.scope;
  const maySupport = Boolean(
    !unsupported && source.catalog.supportsAttention?.() && source.catalog.syncCatalog,
  );
  const active = Boolean(enabled && maySupport && availability.state === 'enabled');

  useEffect(() => {
    if (!active || !source.catalog.syncCatalog) return;
    if (cursorRef.current.scope !== source.scope) {
      cursorRef.current = { scope: source.scope };
    }
    let cancelled = false;
    let controller: AbortController | undefined;

    const run = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const result = await source.catalog.syncCatalog!(
          {
            catalogEpoch: cursorRef.current.catalogEpoch,
            sinceRevision: cursorRef.current.sinceRevision,
          },
          controller.signal,
        );
        if (cancelled) return;
        const hadBaseline = Boolean(cursorRef.current.sinceRevision);
        const previousAttentionRevision = cursorRef.current.attentionRevision;
        cursorRef.current = {
          scope: source.scope,
          catalogEpoch: result.catalogEpoch,
          sinceRevision: result.catalogRevision,
          attentionRevision: result.attentionRevision,
        };
        setSummaryState({
          scope: source.scope,
          summary: {
            pendingInteractionCount: result.pendingInteractionCount,
            activeExecutionCount: result.activeExecutionCount,
          },
        });
        const hasAttentionActivity =
          result.pendingInteractionCount > 0 || result.activeExecutionCount > 0;
        const attentionChanged =
          (previousAttentionRevision !== undefined &&
            previousAttentionRevision !== result.attentionRevision) ||
          (previousAttentionRevision === undefined && hasAttentionActivity);
        if (attentionChanged && source.catalog.listAttention) {
          await source.catalog.listAttention({}, undefined, controller.signal);
          if (cancelled) return;
        }
        if (hadBaseline && result.changed) {
          source.catalog.notifyCatalogChanged?.(result.domains);
          if (result.domains.includes('attention')) {
            void queryClient.invalidateQueries({
              queryKey: [
                'conversation-catalog',
                source.ref,
                source.catalog.cacheScope ?? source.scope,
                'attention',
              ],
            });
          }
        }
      } catch (error) {
        if (cancelled) return;
        if (
          error instanceof ConversationReadError &&
          (error.failure.code === 'upgrade-required' || error.failure.code === 'unsupported')
        ) {
          setUnsupportedScope(source.scope);
        }
      }
    };

    void run();
    const timer = setInterval(() => void run(), CATALOG_SYNC_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, [active, queryClient, source]);

  const summary =
    summaryState.scope === source.scope
      ? summaryState.summary
      : { pendingInteractionCount: 0, activeExecutionCount: 0 };

  return {
    summary,
    supported: maySupport,
  };
}
