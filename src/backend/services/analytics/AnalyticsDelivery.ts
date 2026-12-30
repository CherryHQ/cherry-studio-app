import type { AnalyticsClient } from '@cherrystudio/analytics-client';
import { loggerService } from '@logger';

import type { CacheService } from '@/backend/data/cache';
import type { DbService } from '@/backend/data/db/DbService';
import { analyticsHistory } from '@/backend/data/services/analyticsHistory';
import { getStorageBoot } from '@/backend/data/storage/storagePaths';
import {
  type AnalyticsDeliveryState,
  AnalyticsDeliveryStateSchema,
  PendingUsageSchema,
} from '@/shared/data/cache/analyticsDelivery';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import { resolveClientId } from './analyticsIdentity';

const logger = loggerService.withContext('AnalyticsService');
const MAX_PENDING = 1000;
const MAX_AGE_MS = 35 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
type Cache = Pick<CacheService, 'getPersist' | 'setPersist' | 'ensurePersisted'>;

function isPermanentRejection(error: unknown): boolean {
  if (!(error instanceof Error) || !('status' in error)) return false;
  const status = error.status;
  return (
    typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
  );
}

function isSendable({ data, occurredAt }: AnalyticsDeliveryState['pending'][number]) {
  const age = Date.now() - occurredAt;
  return (
    age <= MAX_AGE_MS &&
    age >= -MAX_FUTURE_SKEW_MS &&
    (data.input_tokens > 0 || data.output_tokens > 0) &&
    data.provider.trim().toLowerCase() !== 'local-embedding'
  );
}

function alreadyActivated(value: ReturnType<typeof readState>) {
  return (
    value === 'closed' || value?.activation === 'closed' || typeof value?.activation === 'number'
  );
}

function readState(cache: Cache): AnalyticsDeliveryState | 'closed' | undefined {
  const value = cache.getPersist('analytics.delivery');
  return value === 'closed' ? value : AnalyticsDeliveryStateSchema.safeParse(value).data;
}

/** A short-lived observer for one consent period. No transaction spans a network call. */
export class AnalyticsDelivery {
  private phase: 'active' | 'draining' | 'stopped' = 'active';
  private ready = false;
  private checkpoint?: AnalyticsDeliveryState;
  private firstRequestId?: string;

  constructor(
    private readonly client: Pick<AnalyticsClient, 'sendImmediate'>,
    private readonly clientId: string,
    private readonly startedAt: number,
    private readonly cache: Cache,
    private readonly db: Pick<DbService, 'withRead'>,
  ) {}

  // First accessed inside the retryable worker. A cache failure must not disable
  // launch and daily activity for a client whose identity is already saved.
  private get state(): AnalyticsDeliveryState {
    return (this.checkpoint ??= AnalyticsDelivery.prepare(
      this.cache,
      this.clientId,
      this.startedAt,
    ));
  }

  // Reserve the observation window before either the identity write or the database read
  // can fail. Activation and usage reports require both to succeed.
  static prepare(cache: Cache, storedId: string, since: number): AnalyticsDeliveryState {
    cache.ensurePersisted('analytics.delivery');
    const previous = readState(cache);
    const saved = previous === 'closed' ? undefined : previous;
    const clientId = resolveClientId(
      storedId,
      saved?.revision === null ? saved.clientId : undefined,
    );
    const policyVersion = LATEST_PRIVACY_POLICY_VERSION;
    if (saved?.clientId === clientId && saved.policyVersion === policyVersion) return saved;

    const initial: AnalyticsDeliveryState = {
      clientId,
      policyVersion,
      storageId: getStorageBoot().storageId,
      since,
      revision: null,
      lastUsageId: null,
      pending: [],
      activation: alreadyActivated(previous) ? 'closed' : 'unverified',
    };
    cache.setPersist('analytics.delivery', initial);
    cache.ensurePersisted('analytics.delivery');
    return initial;
  }

  static revoke(cache: Cache) {
    if (!cache.getPersist('analytics.delivery')) cache.ensurePersisted('analytics.delivery');
    cache.setPersist('analytics.delivery', alreadyActivated(readState(cache)) ? 'closed' : null);
    cache.ensurePersisted('analytics.delivery');
  }

  private get active() {
    return this.phase === 'active';
  }

  drain(): void {
    this.phase = 'draining';
  }

  stop(): void {
    const draining = this.phase === 'draining';
    this.phase = 'stopped';
    if (draining) {
      try {
        this.cache.ensurePersisted('analytics.delivery');
      } catch (error) {
        logger.warn('Could not save analytics progress on shutdown', error as Error);
      }
    }
  }

  wake(event?: 'activation' | 'usage', firstRequestId?: string) {
    if (!this.ready) {
      this.firstRequestId ??= firstRequestId;
      void this.open();
      return;
    }
    if (event !== 'usage') void this.activation();
    if (event !== 'activation') void this.usage();
  }

  // After a failed first read, either notification must recover both kinds of events.
  private readonly open = this.worker(async (previous) => {
    if (this.ready) return;
    const { storageId } = getStorageBoot();
    const restoring = previous.storageId !== storageId;
    // The first local commit bounds the import even when the backup's clock was ahead.
    let restore = previous.restore?.storageId === storageId ? previous.restore : undefined;
    if (restoring && !restore && this.firstRequestId !== undefined) {
      restore = { storageId, since: this.startedAt, firstRequestId: this.firstRequestId };
      this.update({ restore });
    }
    const { revision, consentAt, lastUsageId } = await analyticsHistory.baseline(
      this.db,
      restore?.firstRequestId,
    );
    if (!this.active) return;
    // A commit during the read already queued another pass with a tighter boundary.
    if (restoring && !restore && this.firstRequestId !== undefined) return;
    const restoredAt = restore?.since ?? this.startedAt;
    if (restoring && consentAt <= restoredAt) {
      this.update({
        storageId,
        revision,
        lastUsageId,
        since: restoredAt,
        restore: undefined,
      });
    } else if (restoring || previous.revision !== revision) {
      // A delayed first read may already see eligible calls. Only advance after capturing
      // them. A later consent change while stopped invalidates the old queue.
      this.update({
        storageId,
        restore: undefined,
        revision,
        lastUsageId: restoring ? lastUsageId : null,
        pending: [],
        since: Math.max(previous.revision === null ? previous.since : this.startedAt, consentAt),
        activation: alreadyActivated(previous) ? 'closed' : 'unverified',
      });
    }
    this.firstRequestId = undefined;
    this.ready = true;
    this.wake();
  });

  // Merge into the current state, including changes made by the other worker during a read.
  private update(change: Partial<AnalyticsDeliveryState>) {
    if (this.phase === 'stopped') return;
    const state = { ...this.state, ...change };
    this.cache.setPersist('analytics.delivery', state);
    this.checkpoint = state;
    this.cache.ensurePersisted('analytics.delivery');
  }

  // Coalesce overlapping wake-ups, including a commit while the previous read was in flight.
  private worker(run: (state: AnalyticsDeliveryState) => Promise<void>) {
    let running = false;
    let requested = false;
    return async () => {
      if (!this.active) return;
      requested = true;
      if (running) return;
      running = true;
      while (requested && this.active) {
        requested = false;
        try {
          if (this.checkpoint) this.cache.ensurePersisted('analytics.delivery');
          await run(this.state);
        } catch (error) {
          if (this.active) logger.warn('Could not deliver pending analytics', error as Error);
        }
      }
      running = false;
    };
  }

  private readonly activation = this.worker(async ({ activation, since }) => {
    if (activation === 'closed') return;
    if (activation === 'unverified') {
      const existing = await analyticsHistory.replyTime(this.db, since, true);
      if (!this.active) return;
      this.update({ activation: existing !== undefined ? 'closed' : 'eligible' });
      if (existing !== undefined) return;
    }
    const at =
      typeof activation === 'number'
        ? activation
        : await analyticsHistory.replyTime(this.db, since);
    if (!at || !this.active) return;
    if (Date.now() - at <= MAX_AGE_MS) {
      if (activation !== at) this.update({ activation: at });
      const result = await this.client.sendImmediate('activated', {}, new Date(at));
      if (!result.success || result.count !== 1) throw new Error('Activation was not acknowledged');
    }
    this.update({ activation: 'closed' });
  });

  // Filling the queue remains independent of an in-flight upload, including in the background.
  private readonly usage = this.worker(async ({ pending, lastUsageId, since }) => {
    const capacity = MAX_PENDING - pending.length;
    try {
      if (capacity <= 0) return;
      const rows = await analyticsHistory.usageAfter(this.db, lastUsageId, since, capacity);
      const last = rows.at(-1);
      if (!last || !this.active) return;
      const added = rows.flatMap(({ id: _id, occurredAt, ...data }) => {
        const item = PendingUsageSchema.safeParse({ occurredAt, data }).data;
        return item && isSendable(item) ? [item] : [];
      });
      this.update({ lastUsageId: last.id, pending: [...this.state.pending, ...added] });
      if (rows.length === capacity && added.length < capacity) void this.usage();
    } finally {
      void this.sendUsage();
    }
  });

  private readonly sendUsage = this.worker(async () => {
    while (this.active && this.state.pending.length) {
      const [item] = this.state.pending;
      if (item && isSendable(item)) {
        try {
          const result = await this.client.sendImmediate(
            'token_usage',
            item.data,
            new Date(item.occurredAt),
          );
          if (!result.success || result.count !== 1) throw new Error('Usage was not acknowledged');
        } catch (error) {
          if (!isPermanentRejection(error)) throw error;
          logger.warn('Analytics service rejected a usage event');
        }
      }
      if (this.phase === 'stopped') return;
      const full = this.state.pending.length >= MAX_PENDING;
      this.update({ pending: this.state.pending.slice(1) });
      if (full) void this.usage();
    }
  });
}
