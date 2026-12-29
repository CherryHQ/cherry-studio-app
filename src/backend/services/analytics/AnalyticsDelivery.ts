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

const logger = loggerService.withContext('AnalyticsService');
const MAX_PENDING = 1000;
const MAX_AGE_MS = 35 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
type Cache = Pick<CacheService, 'getPersist' | 'setPersist'>;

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
  private stopped = false;
  private state?: AnalyticsDeliveryState;
  private opening?: Promise<void>;
  private readonly startedAt = Date.now();

  constructor(
    private readonly client: Pick<AnalyticsClient, 'sendImmediate'>,
    private readonly clientId: string,
    private readonly cache: Cache,
    private readonly db: Pick<DbService, 'withRead'>,
  ) {}

  static revoke(cache: Cache) {
    cache.setPersist('analytics.delivery', alreadyActivated(readState(cache)) ? 'closed' : null);
  }

  stop(): void {
    this.stopped = true;
  }

  private async open() {
    const { revision, lastUsageId } = await analyticsHistory.baseline(this.db);
    if (this.stopped) return;
    const { storageId } = getStorageBoot();
    const previous = readState(this.cache);
    const policyVersion = LATEST_PRIVACY_POLICY_VERSION;
    if (
      previous &&
      previous !== 'closed' &&
      previous.clientId === this.clientId &&
      previous.policyVersion === policyVersion
    ) {
      // Restore keeps the receiving device's cache and consent, but replaces the ledger
      // and rewrites preference timestamps. Skip all records from the imported database.
      if (previous.storageId !== storageId) {
        this.save({ ...previous, storageId, revision, lastUsageId, since: this.startedAt });
        return;
      }
      if (previous.revision === revision) {
        this.state = previous;
        return;
      }
    }
    // A changed consent timestamp also catches opt-out and re-enabling while we were stopped.
    this.save({
      clientId: this.clientId,
      policyVersion,
      storageId,
      revision,
      since: this.startedAt,
      lastUsageId,
      pending: [],
      activation: alreadyActivated(previous) ? 'closed' : 'unverified',
    });
  }

  private save(state: AnalyticsDeliveryState) {
    if (this.stopped) return;
    this.cache.setPersist('analytics.delivery', state);
    this.state = state;
  }

  // A read or upload can finish after the other worker changed the queue or activation.
  private update(change: Partial<AnalyticsDeliveryState>) {
    if (this.state) this.save({ ...this.state, ...change });
  }

  // Coalesce overlapping wake-ups, including a commit while the previous read was in flight.
  private worker(run: (state: AnalyticsDeliveryState) => Promise<void>) {
    let running = false;
    let requested = false;
    return async () => {
      if (this.stopped) return;
      requested = true;
      if (running) return;
      running = true;
      try {
        while (requested && !this.stopped) {
          requested = false;
          if (!this.state)
            await (this.opening ??= this.open().finally(() => {
              this.opening = undefined;
            }));
          if (this.state && !this.stopped) await run(this.state);
        }
      } catch (error) {
        if (!this.stopped) logger.warn('Could not deliver pending analytics', error as Error);
      } finally {
        running = false;
      }
    };
  }

  readonly activation = this.worker(async ({ activation, since }) => {
    if (activation === 'closed') return;
    if (activation === 'unverified') {
      const existing = await analyticsHistory.replyTime(this.db, since, true);
      if (this.stopped) return;
      this.update({ activation: existing !== undefined ? 'closed' : 'eligible' });
      if (existing !== undefined) return;
    }
    const at =
      typeof activation === 'number'
        ? activation
        : await analyticsHistory.replyTime(this.db, since);
    if (!at || this.stopped) return;
    if (Date.now() - at <= MAX_AGE_MS) {
      if (activation !== at) this.update({ activation: at });
      const result = await this.client.sendImmediate('activated', {}, new Date(at));
      if (!result.success || result.count !== 1) throw new Error('Activation was not acknowledged');
    }
    this.update({ activation: 'closed' });
  });

  // Filling the queue remains independent of an in-flight upload, including in the background.
  readonly usage = this.worker(async ({ pending, lastUsageId, since }) => {
    const capacity = MAX_PENDING - pending.length;
    try {
      if (capacity <= 0) return;
      const rows = await analyticsHistory.usageAfter(this.db, lastUsageId, since, capacity);
      const last = rows.at(-1);
      if (!last || !this.state || this.stopped) return;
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
    while (!this.stopped && this.state?.pending.length) {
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
      if (this.stopped) return;
      const full = this.state.pending.length >= MAX_PENDING;
      this.update({ pending: this.state.pending.slice(1) });
      if (full) void this.usage();
    }
  });
}
