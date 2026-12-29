import type { AnalyticsClient, TokenUsageData } from '@cherrystudio/analytics-client';
import { loggerService } from '@logger';
import { z } from 'zod';

import type { CacheService } from '@/backend/data/cache';

const logger = loggerService.withContext('AnalyticsService');
const KEY = 'analytics.pending_usage';
// Match the SDK's default queue capacity and the server's event timestamp window.
const MAX_PENDING = 1000;
export const EVENT_MAX_AGE_MS = 35 * 24 * 60 * 60 * 1000;
const EVENT_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

// Match /api/events' character limits before persisting an unsendable entry.
function eventText(maxLength: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.trim() !== '' && !value.includes('\0') && Array.from(value).length <= maxLength,
    );
}

const UsageSchema = z.object({
  occurredAt: z.int().positive(),
  data: z.object({
    provider: eventText(50),
    model: eventText(100),
    input_tokens: z.int32().nonnegative(),
    output_tokens: z.int32().nonnegative(),
    source: z.enum(['agent', 'chat']).default('chat'),
  }),
});
type PendingUsage = z.output<typeof UsageSchema>;

function parseUsage(value: unknown): PendingUsage | undefined {
  const result = UsageSchema.safeParse(value);
  if (!result.success) return;
  const { data, occurredAt } = result.data;
  const age = Date.now() - occurredAt;
  if (
    age > EVENT_MAX_AGE_MS ||
    age < -EVENT_MAX_FUTURE_SKEW_MS ||
    (!data.input_tokens && !data.output_tokens) ||
    data.provider.trim().toLowerCase() === 'local-embedding'
  )
    return;
  return result.data;
}

function isPermanentRejection(error: unknown): boolean {
  if (!(error instanceof Error) || !('status' in error)) return false;
  const status = error.status;
  return (
    typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
  );
}

/** Owns only committed mobile usage for one consented client identity. */
export class UsageDelivery {
  private sending = false;
  private stopped = false;

  constructor(
    private readonly client: Pick<AnalyticsClient, 'sendImmediate'>,
    private readonly clientId: string,
    private readonly cache: Pick<CacheService, 'getPersist' | 'setPersist'>,
  ) {
    const saved = cache.getPersist(KEY);
    if (!saved) return;
    const items =
      saved.clientId === clientId && Array.isArray(saved.items)
        ? saved.items
            .slice(0, MAX_PENDING)
            .map(parseUsage)
            .filter((item) => item !== undefined)
        : [];
    this.save(items);
  }

  private save(items: PendingUsage[]): void {
    this.cache.setPersist(KEY, items.length ? { clientId: this.clientId, items } : null);
  }

  enqueue(data: TokenUsageData, occurredAt = Date.now()): void {
    if (this.stopped) return;
    const item = parseUsage({ occurredAt, data });
    if (!item) return;
    const items = this.cache.getPersist(KEY)?.items ?? [];
    if (items.length < MAX_PENDING) this.save([...items, item]);
    else logger.warn('Analytics usage queue full, dropping newest event');
    void this.flush();
  }

  stop(): void {
    this.stopped = true;
  }

  async flush(): Promise<void> {
    if (this.stopped || this.sending) return;
    this.sending = true;
    try {
      while (!this.stopped) {
        const item = this.cache.getPersist(KEY)?.items[0];
        if (!item) return;
        if (Date.now() - item.occurredAt <= EVENT_MAX_AGE_MS) {
          try {
            // A batch count cannot identify which invocation was accepted. Never
            // put the same call in the SDK's automatic queue as well.
            const result = await this.client.sendImmediate(
              'token_usage',
              item.data,
              new Date(item.occurredAt),
            );
            if (!result.success || result.count !== 1)
              throw new Error('Usage was not acknowledged');
          } catch (error) {
            // Leave transient failures for the next foreground, launch or new usage.
            if (!isPermanentRejection(error)) throw error;
            logger.warn('Analytics service rejected a usage event');
          }
        }
        // The queue may have grown, been revoked or changed owners during the request.
        const current = this.cache.getPersist(KEY);
        if (current?.clientId !== this.clientId || current.items[0] !== item) return;
        this.save(current.items.slice(1));
      }
    } catch (error) {
      if (!this.stopped) logger.warn('Could not deliver analytics usage', error as Error);
    } finally {
      this.sending = false;
    }
  }
}
