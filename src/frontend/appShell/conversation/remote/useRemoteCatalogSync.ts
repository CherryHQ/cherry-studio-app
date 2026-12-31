import { useEffect } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { RemoteAttentionItem } from '@/shared/contracts/remoteAgent';

import type { CatalogCursor } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import type { RemoteConversationSource } from './remoteContracts';
import { useRemoteConversationSource } from './useRemoteConversationSource';

const CATALOG_SYNC_INTERVAL_MS = 8_000;
const MAX_ATTENTION_SYNC_PAGES = 5;

export type RemoteCatalogSyncOptions = {
  /** Whether this consumer displays live session/agent attention badges. Defaults to `true`. */
  syncAttention?: boolean;
};

class RemoteCatalogSyncCoordinator {
  private activeSubscribers = 0;
  private attentionSubscribers = 0;
  private inFlight = false;
  private isForeground = false;
  private unsupported = false;
  private incrementalSyncHealthy = false;
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private appLifecycleSubscription?: { remove(): void };
  private cursor: {
    catalogEpoch?: string;
    sinceRevision?: string;
    attentionEpoch?: string;
    attentionRevision?: string;
  } = {};

  constructor(private readonly source: RemoteConversationSource) {}

  retain(syncAttention: boolean): () => void {
    const previousAttentionSubscribers = this.attentionSubscribers;
    this.activeSubscribers += 1;
    if (syncAttention) {
      this.attentionSubscribers += 1;
    }
    if (this.activeSubscribers === 1) {
      this.start();
    } else if (
      syncAttention &&
      previousAttentionSubscribers === 0 &&
      this.isForeground &&
      !this.inFlight &&
      !this.unsupported
    ) {
      void this.run();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
      if (syncAttention) {
        this.attentionSubscribers = Math.max(0, this.attentionSubscribers - 1);
      }
      if (this.activeSubscribers === 0) {
        this.stop();
      }
    };
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private scheduleNext() {
    this.clearTimer();
    if (this.activeSubscribers === 0 || !this.isForeground || this.unsupported) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, CATALOG_SYNC_INTERVAL_MS);
  }

  private start() {
    if (this.unsupported || !this.source.catalog.syncCatalog) return;
    this.isForeground = getAppState() === 'active';
    if (this.incrementalSyncHealthy && this.isForeground) {
      this.source.catalog.setIncrementalSyncActive?.(true);
    }
    this.appLifecycleSubscription = observeAppLifecycle({
      onActive: () => {
        if (this.isForeground) return;
        this.isForeground = true;
        if (this.incrementalSyncHealthy) {
          this.source.catalog.setIncrementalSyncActive?.(true);
        }
        void this.run();
      },
      onInactive: () => {
        if (!this.isForeground) return;
        this.isForeground = false;
        this.source.catalog.setIncrementalSyncActive?.(false);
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
    this.source.catalog.setIncrementalSyncActive?.(false);
  }

  private async refreshAttentionStatuses(signal: AbortSignal): Promise<boolean> {
    if (!this.source.catalog.listAttention) return true;
    const collected: RemoteAttentionItem[] = [];
    let pageCursor: CatalogCursor | undefined;
    let incomplete = false;
    for (let pageIndex = 0; pageIndex < MAX_ATTENTION_SYNC_PAGES; pageIndex += 1) {
      const page = await this.source.catalog.listAttention(
        { reconcile: false },
        pageCursor,
        signal,
      );
      if (this.activeSubscribers === 0 || this.attentionSubscribers === 0 || signal.aborted) {
        return false;
      }
      collected.push(...page.items);
      if (!page.next) break;
      if (pageIndex === MAX_ATTENTION_SYNC_PAGES - 1) {
        incomplete = true;
        break;
      }
      pageCursor = page.next;
    }
    if (incomplete) {
      // Never apply a destructive full-snapshot clear or advance attentionRevision when truncated.
      return false;
    }
    this.source.catalog.reconcileAttentionStatuses?.(collected);
    return true;
  }

  private async run() {
    if (
      this.activeSubscribers === 0 ||
      !this.isForeground ||
      this.inFlight ||
      this.unsupported ||
      !this.source.catalog.syncCatalog
    ) {
      return;
    }
    this.clearTimer();
    this.inFlight = true;
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    let catalogSynced = false;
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

      catalogSynced = true;
      this.incrementalSyncHealthy = true;
      this.source.catalog.setIncrementalSyncActive?.(true);

      // Advance catalog cursor right alongside catalog invalidation so a later attention error
      // cannot drop catalog domain notifications, nor re-emit them twice. On initial baseline,
      // notify active catalog queries once so any concurrent first read cannot miss updates that
      // landed right before baseline establishment.
      this.cursor.catalogEpoch = result.catalogEpoch;
      this.cursor.sinceRevision = result.catalogRevision;
      if (!hadBaseline) {
        this.source.catalog.notifyCatalogChanged?.(['agents', 'sessions']);
      } else if (result.changed) {
        this.source.catalog.notifyCatalogChanged?.(result.domains);
      }

      if (this.attentionSubscribers === 0) return;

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
        this.unsupported = true;
        this.incrementalSyncHealthy = false;
        this.source.catalog.setIncrementalSyncActive?.(false);
        return;
      }
      if (!catalogSynced) {
        // Restore legacy 15s session fallback polling whenever catalog sync itself fails.
        this.incrementalSyncHealthy = false;
        this.source.catalog.setIncrementalSyncActive?.(false);
      }
    } finally {
      if (this.controller === controller) {
        this.controller = undefined;
      }
      this.inFlight = false;
      if (this.activeSubscribers > 0 && this.isForeground && !this.unsupported) {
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
 * projects attention items into live sidebar status badges only when an attention consumer is
 * active, suppresses redundant 15s session-list polling once supported, and silently disables
 * itself on older v0.14.1 hosts.
 */
export function useRemoteCatalogSync(enabled: boolean, options?: RemoteCatalogSyncOptions): void {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const coordinator = getSyncCoordinator(source);
  const syncAttention = options?.syncAttention ?? true;
  const active = Boolean(
    enabled &&
    source.catalog.supportsAttention?.() &&
    source.catalog.syncCatalog &&
    availability.state === 'enabled',
  );

  useEffect(() => {
    if (!active) return;
    return coordinator.retain(syncAttention);
  }, [active, coordinator, syncAttention]);
}
