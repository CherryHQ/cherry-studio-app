import { useEffect, useSyncExternalStore } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { RemoteAttentionItem, RemoteAttentionSummary } from '@/shared/contracts/remoteAgent';

import type { CatalogCursor } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import type { RemoteConversationSource } from './remoteContracts';
import { useRemoteConversationSource } from './useRemoteConversationSource';

const CATALOG_SYNC_INTERVAL_MS = 8_000;
const MAX_ATTENTION_SYNC_PAGES = 5;

const EMPTY_SUMMARY: RemoteAttentionSummary = {
  pendingInteractionCount: 0,
  activeExecutionCount: 0,
};

type SyncCoordinatorState = {
  summary: RemoteAttentionSummary;
  unsupported: boolean;
};

class RemoteCatalogSyncCoordinator {
  private readonly listeners = new Set<() => void>();
  private activeSubscribers = 0;
  private inFlight = false;
  private isForeground = false;
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private appLifecycleSubscription?: { remove(): void };
  private cursor: {
    catalogEpoch?: string;
    sinceRevision?: string;
    attentionEpoch?: string;
    attentionRevision?: string;
  } = {};
  private state: SyncCoordinatorState = {
    summary: EMPTY_SUMMARY,
    unsupported: false,
  };

  constructor(private readonly source: RemoteConversationSource) {}

  getSnapshot = (): SyncCoordinatorState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  retain(): () => void {
    this.activeSubscribers += 1;
    if (this.activeSubscribers === 1) {
      this.start();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
      if (this.activeSubscribers === 0) {
        this.stop();
      }
    };
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private scheduleNext() {
    this.clearTimer();
    if (this.activeSubscribers === 0 || !this.isForeground || this.state.unsupported) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, CATALOG_SYNC_INTERVAL_MS);
  }

  private start() {
    if (this.state.unsupported || !this.source.catalog.syncCatalog) return;
    this.isForeground = getAppState() === 'active';
    this.appLifecycleSubscription = observeAppLifecycle({
      onActive: () => {
        if (this.isForeground) return;
        this.isForeground = true;
        void this.run();
      },
      onInactive: () => {
        if (!this.isForeground) return;
        this.isForeground = false;
        this.clearTimer();
        this.controller?.abort();
      },
    });
    if (this.isForeground) {
      void this.run();
    }
  }

  private stop() {
    this.clearTimer();
    this.controller?.abort();
    this.controller = undefined;
    this.appLifecycleSubscription?.remove();
    this.appLifecycleSubscription = undefined;
    this.isForeground = false;
  }

  private async refreshAttentionStatuses(signal: AbortSignal): Promise<boolean> {
    if (!this.source.catalog.listAttention) return true;
    const collected: RemoteAttentionItem[] = [];
    let pageCursor: CatalogCursor | undefined;
    for (let pageIndex = 0; pageIndex < MAX_ATTENTION_SYNC_PAGES; pageIndex += 1) {
      const page = await this.source.catalog.listAttention({}, pageCursor, signal);
      if (this.activeSubscribers === 0 || signal.aborted) return false;
      collected.push(...page.items);
      if (!page.next) break;
      pageCursor = page.next;
    }
    this.source.catalog.reconcileAttentionStatuses?.(collected);
    return true;
  }

  private async run() {
    if (
      this.activeSubscribers === 0 ||
      !this.isForeground ||
      this.inFlight ||
      this.state.unsupported ||
      !this.source.catalog.syncCatalog
    ) {
      return;
    }
    this.clearTimer();
    this.inFlight = true;
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    try {
      const hadBaseline = Boolean(this.cursor.sinceRevision);
      const previousAttentionEpoch = this.cursor.attentionEpoch;
      const previousAttentionRevision = this.cursor.attentionRevision;
      const result = await this.source.catalog.syncCatalog(
        {
          catalogEpoch: this.cursor.catalogEpoch,
          sinceRevision: this.cursor.sinceRevision,
        },
        signal,
      );
      if (this.activeSubscribers === 0 || signal.aborted) return;

      const nextSummary: RemoteAttentionSummary = {
        pendingInteractionCount: result.pendingInteractionCount,
        activeExecutionCount: result.activeExecutionCount,
      };
      if (
        this.state.summary.pendingInteractionCount !== nextSummary.pendingInteractionCount ||
        this.state.summary.activeExecutionCount !== nextSummary.activeExecutionCount
      ) {
        this.state = { ...this.state, summary: nextSummary };
        this.emit();
      }

      // Advance catalog cursor right alongside catalog invalidation so a later attention error
      // cannot drop catalog domain notifications, nor re-emit them twice.
      this.cursor.catalogEpoch = result.catalogEpoch;
      this.cursor.sinceRevision = result.catalogRevision;
      if (hadBaseline && result.changed) {
        this.source.catalog.notifyCatalogChanged?.(result.domains);
      }

      const hasAttentionActivity =
        result.pendingInteractionCount > 0 || result.activeExecutionCount > 0;
      const attentionEpochChanged =
        previousAttentionEpoch !== undefined && previousAttentionEpoch !== result.catalogEpoch;
      const attentionChanged =
        attentionEpochChanged ||
        (previousAttentionRevision !== undefined &&
          previousAttentionRevision !== result.attentionRevision);

      if (!hasAttentionActivity) {
        if (attentionChanged || previousAttentionRevision === undefined) {
          this.source.catalog.reconcileAttentionStatuses?.([]);
        }
        this.cursor.attentionEpoch = result.catalogEpoch;
        this.cursor.attentionRevision = result.attentionRevision;
      } else if (attentionChanged || previousAttentionRevision === undefined) {
        const applied = await this.refreshAttentionStatuses(signal);
        if (!applied || this.activeSubscribers === 0 || signal.aborted) return;
        this.cursor.attentionEpoch = result.catalogEpoch;
        this.cursor.attentionRevision = result.attentionRevision;
      }
    } catch (error) {
      if (this.activeSubscribers === 0 || signal.aborted) return;
      if (
        error instanceof ConversationReadError &&
        (error.failure.code === 'upgrade-required' || error.failure.code === 'unsupported')
      ) {
        this.state = { ...this.state, unsupported: true };
        this.emit();
        return;
      }
    } finally {
      if (this.controller === controller) {
        this.controller = undefined;
      }
      this.inFlight = false;
      if (this.activeSubscribers > 0 && this.isForeground && !this.state.unsupported) {
        this.scheduleNext();
      }
    }
  }
}

const sourceCoordinators = new WeakMap<RemoteConversationSource, RemoteCatalogSyncCoordinator>();

function getSyncCoordinator(source: RemoteConversationSource): RemoteCatalogSyncCoordinator {
  let coordinator = sourceCoordinators.get(source);
  if (!coordinator) {
    coordinator = new RemoteCatalogSyncCoordinator(source);
    sourceCoordinators.set(source, coordinator);
  }
  return coordinator;
}

/**
 * Lightweight foreground `agent.catalog.sync` driver. Deduplicates polling per active
 * `RemoteConversationSource`, runs non-reentrant sequential polls while enabled and foregrounded,
 * projects attention items into live sidebar status badges, and silently disables itself on older
 * v0.14.1 hosts.
 */
export function useRemoteCatalogSync(enabled: boolean) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const coordinator = getSyncCoordinator(source);
  const state = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getSnapshot,
    coordinator.getSnapshot,
  );

  const maySupport = Boolean(
    !state.unsupported && source.catalog.supportsAttention?.() && source.catalog.syncCatalog,
  );
  const active = Boolean(enabled && maySupport && availability.state === 'enabled');

  useEffect(() => {
    if (!active) return;
    return coordinator.retain();
  }, [active, coordinator]);

  return {
    summary: state.summary,
    supported: maySupport,
  };
}
