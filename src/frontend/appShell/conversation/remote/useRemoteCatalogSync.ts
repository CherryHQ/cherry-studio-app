import { useEffect, useRef, useState } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { RemoteAttentionItem, RemoteAttentionSummary } from '@/shared/contracts/remoteAgent';

import type { CatalogCursor } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import { useRemoteConversationSource } from './useRemoteConversationSource';

const CATALOG_SYNC_INTERVAL_MS = 8_000;
const MAX_ATTENTION_SYNC_PAGES = 5;

/**
 * Lightweight foreground `agent.catalog.sync` driver. Runs non-reentrant sequential polls while
 * enabled and the app is foregrounded, projecting attention items into live sidebar status badges
 * and silently disabling itself on older v0.14.1 hosts.
 */
export function useRemoteCatalogSync(enabled: boolean) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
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
    let inFlight = false;
    let isForeground = getAppState() === 'active';
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled || !isForeground) return;
      timer = setTimeout(() => {
        timer = undefined;
        void run();
      }, CATALOG_SYNC_INTERVAL_MS);
    };

    const refreshAttentionStatuses = async (signal: AbortSignal) => {
      if (!source.catalog.listAttention) return;
      const collected: RemoteAttentionItem[] = [];
      let pageCursor: CatalogCursor | undefined;
      for (let pageIndex = 0; pageIndex < MAX_ATTENTION_SYNC_PAGES; pageIndex += 1) {
        const page = await source.catalog.listAttention({}, pageCursor, signal);
        if (cancelled || signal.aborted) return;
        collected.push(...page.items);
        if (!page.next) break;
        pageCursor = page.next;
      }
      source.catalog.reconcileAttentionStatuses?.(collected);
    };

    const run = async () => {
      if (cancelled || !isForeground || inFlight) return;
      clearTimer();
      inFlight = true;
      controller = new AbortController();
      const { signal } = controller;
      try {
        const result = await source.catalog.syncCatalog!(
          {
            catalogEpoch: cursorRef.current.catalogEpoch,
            sinceRevision: cursorRef.current.sinceRevision,
          },
          signal,
        );
        if (cancelled || signal.aborted) return;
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
          previousAttentionRevision !== undefined &&
          previousAttentionRevision !== result.attentionRevision;

        if (!hasAttentionActivity) {
          if (attentionChanged || previousAttentionRevision === undefined) {
            source.catalog.reconcileAttentionStatuses?.([]);
          }
        } else if (attentionChanged || previousAttentionRevision === undefined) {
          await refreshAttentionStatuses(signal);
          if (cancelled || signal.aborted) return;
        }

        if (hadBaseline && result.changed) {
          source.catalog.notifyCatalogChanged?.(result.domains);
        }
      } catch (error) {
        if (cancelled || signal.aborted) return;
        if (
          error instanceof ConversationReadError &&
          (error.failure.code === 'upgrade-required' || error.failure.code === 'unsupported')
        ) {
          setUnsupportedScope(source.scope);
          return;
        }
      } finally {
        inFlight = false;
        if (!cancelled && isForeground) {
          scheduleNext();
        }
      }
    };

    const appLifecycleSubscription = observeAppLifecycle({
      onActive: () => {
        if (isForeground) return;
        isForeground = true;
        void run();
      },
      onInactive: () => {
        if (!isForeground) return;
        isForeground = false;
        clearTimer();
        controller?.abort();
      },
    });

    if (isForeground) {
      void run();
    }

    return () => {
      cancelled = true;
      clearTimer();
      controller?.abort();
      appLifecycleSubscription.remove();
    };
  }, [active, source]);

  const summary =
    summaryState.scope === source.scope
      ? summaryState.summary
      : { pendingInteractionCount: 0, activeExecutionCount: 0 };

  return {
    summary,
    supported: maySupport,
  };
}
