import type { AnalyticsClient } from '@cherrystudio/analytics-client';
import { loggerService } from '@logger';

import type { DbService } from '@/backend/data/db/DbService';
import {
  closeActivationTx,
  EVENT_MAX_AGE_MS,
  nextUsage,
  pendingActivation,
  retireUsageTx,
} from '@/backend/data/services/analyticsOutbox';

const logger = loggerService.withContext('AnalyticsService');

function isPermanentRejection(error: unknown): boolean {
  if (!(error instanceof Error) || !('status' in error)) return false;
  const status = error.status;
  return (
    typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
  );
}

/** One sender per event kind. Never hold a database transaction across a network request. */
export class AnalyticsDelivery {
  private stopped = false;

  constructor(
    private readonly client: Pick<AnalyticsClient, 'sendImmediate'>,
    readonly consentId: string,
    private readonly db: DbService,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  // An insert can commit while a previous read is returning an empty queue.
  private sender(send: () => Promise<boolean>) {
    let running = false;
    let requested = false;
    return async () => {
      if (this.stopped) return;
      requested = true;
      if (running) return;
      running = true;
      try {
        while (!this.stopped && requested) {
          requested = false;
          if (await send()) requested = true;
        }
      } catch (error) {
        if (!this.stopped) logger.warn('Could not deliver pending analytics', error as Error);
      } finally {
        running = false;
      }
    };
  }

  readonly activation = this.sender(async () => {
    const at = await this.db.withReadDb((db) => pendingActivation(db, this.consentId));
    if (!at || this.stopped) return false;
    if (Date.now() - at <= EVENT_MAX_AGE_MS) {
      const result = await this.client.sendImmediate('activated', {}, new Date(at));
      if (!result.success || result.count !== 1) throw new Error('Activation was not acknowledged');
    }
    await this.db.withWriteTx((tx) => closeActivationTx(tx, this.consentId, at));
    return false;
  });

  readonly usage = this.sender(async () => {
    const next = await this.db.withReadDb((db) => nextUsage(db, this.consentId));
    if (!next || this.stopped) return false;
    if (next.item) {
      try {
        const result = await this.client.sendImmediate(
          'token_usage',
          next.item.data,
          new Date(next.item.occurredAt),
        );
        if (!result.success || result.count !== 1) throw new Error('Usage was not acknowledged');
      } catch (error) {
        if (!isPermanentRejection(error)) throw error;
        logger.warn('Analytics service rejected a usage event');
      }
    }
    await this.db.withWriteTx((tx) => retireUsageTx(tx, this.consentId, next.key));
    return true;
  });
}
