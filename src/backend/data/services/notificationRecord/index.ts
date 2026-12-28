import * as z from 'zod';

import {
  NotificationItemSchema,
  type NotificationItem,
  type NotificationListItem,
} from '@/shared/data/api/schemas/notifications';
import { deepEqual } from '@/shared/utils/deepEqual';

import type { CacheService } from '../../cache';
import { publishDataApiChanges } from '../../dataApiChanges';

const FeedSchema = z.object({
  items: z.array(NotificationItemSchema),
  cursor: z.string().min(1).optional(),
});
type Feed = z.infer<typeof FeedSchema>;
type Source = NotificationItem['source'];
const SOURCES = ['announcement', 'cloud', 'app_update'] as const;
const CLOUD_HISTORY_MS = 30 * 24 * 60 * 60 * 1000;

function retained(item: NotificationItem, now: number) {
  return item.source !== 'cloud' || item.createdAt > now - CLOUD_HISTORY_MS;
}

function highlighted(item: NotificationItem, now: number) {
  if (item.source === 'app_update' && !item.appUpdate?.active) return false;
  return !item.read && (item.expiresAt === undefined || item.expiresAt > now);
}

/** A feed and its resume cursor are persisted together. Only the active audience is queryable. */
export class NotificationRecordService {
  private scope = '';
  private checkedAt = 0;
  private keys: Partial<Record<Source, string>> = {};
  private feeds: Partial<Record<Source, Feed>> = {};

  constructor(private readonly cache: Pick<CacheService, 'getPersist' | 'setPersist'>) {}

  select(scope: string, keys: Partial<Record<Source, string>>) {
    this.scope = scope;
    this.checkedAt = Date.now();
    this.keys = keys;
    this.feeds = {};
    const saved = this.cache.getPersist('notifications.feeds');
    for (const source of SOURCES) {
      const key = keys[source];
      if (!key) continue;
      const parsed = FeedSchema.safeParse(saved?.[key]);
      if (parsed.success && parsed.data.items.every((item) => item.source === source)) {
        this.feeds[source] = parsed.data;
      }
    }
  }

  get cursor() {
    return this.feeds.cloud?.cursor;
  }

  itemsFor(scope: string, source: Source): readonly NotificationItem[] {
    return scope && scope === this.scope ? (this.feeds[source]?.items ?? []) : [];
  }

  /** Foregrounding may cross a reminder deadline even when offline or receiving an empty page. */
  refreshTime() {
    const before = this.checkedAt;
    const now = Date.now();
    this.checkedAt = now;
    if (
      this.feeds.cloud?.items.some(
        (item) =>
          retained(item, before) !== retained(item, now) ||
          highlighted(item, before) !== highlighted(item, now),
      )
    )
      this.publish();
  }

  list(scope: string): NotificationListItem[] {
    if (!scope || scope !== this.scope) return [];
    const now = Date.now();
    return Object.values(this.feeds)
      .flatMap((feed) => feed.items)
      .filter((item) => retained(item, now))
      .map((item) => ({ ...item, highlighted: highlighted(item, now) }))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  unreadCount(scope: string) {
    if (!scope || scope !== this.scope) return 0;
    const now = Date.now();
    let count = 0;
    for (const feed of Object.values(this.feeds)) {
      for (const item of feed.items) {
        if (retained(item, now) && highlighted(item, now)) count++;
      }
    }
    return count;
  }

  /** A public listing is authoritative. A cursor page only extends its account's saved history. */
  apply(scope: string, source: Source, page: Feed, append = false) {
    if (this.scope !== scope || !this.keys[source]) return;
    const previous = this.feeds[source]?.items ?? [];
    const now = Date.now();
    const items = new Map<string, NotificationItem>();
    const read = new Set<string>();
    for (const item of previous) {
      if (item.read) read.add(item.id);
      if (append && retained(item, now)) items.set(item.id, item);
    }
    for (const item of page.items) {
      if (retained(item, now))
        items.set(item.id, read.has(item.id) ? { ...item, read: true } : item);
    }
    this.save({ [source]: { ...page, items: [...items.values()] } });
  }

  /** A disabled region cannot serve the inbox. Preserve its local receipts for reactivation. */
  hideCloud(scope: string) {
    if (scope !== this.scope || !this.feeds.cloud) return;
    delete this.feeds.cloud;
    this.publish();
  }

  markRead(scope: string, ids: readonly string[]) {
    if (!scope || scope !== this.scope) return;
    const requested = new Set(ids);
    const updates: Partial<Record<Source, Feed>> = {};
    for (const source of SOURCES) {
      const feed = this.feeds[source];
      if (!feed) continue;
      updates[source] = {
        ...feed,
        items: feed.items.map((item) =>
          !item.read && requested.has(item.id) ? { ...item, read: true } : item,
        ),
      };
    }
    this.save(updates);
  }

  private save(updates: Partial<Record<Source, Feed>>) {
    const next = { ...this.cache.getPersist('notifications.feeds') };
    let changed = false;
    let visibleChanged = false;
    for (const source of SOURCES) {
      const key = this.keys[source];
      const feed = updates[source];
      if (!key || !feed) continue;
      const previous = this.feeds[source];
      const sameItems = deepEqual(feed.items, previous?.items);
      if (sameItems && feed.cursor === previous?.cursor) continue;
      visibleChanged ||= !sameItems;
      next[key] = feed;
      this.feeds[source] = feed;
      changed = true;
    }
    if (changed) this.cache.setPersist('notifications.feeds', next);
    if (visibleChanged) this.publish();
  }

  private publish() {
    publishDataApiChanges(['/notifications', '/notifications/unread-count']);
  }
}
