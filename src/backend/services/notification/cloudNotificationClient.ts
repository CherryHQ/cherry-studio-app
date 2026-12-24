import * as z from 'zod';

import { isHttpError } from '@/backend/services/http';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';

const subscriptionEvents = new Set([
  'subscription.activated',
  'subscription.renewed',
  'subscription.auto_renew_disabled',
  'subscription.auto_renew_enabled',
  'subscription.renewal_reminder',
  'subscription.expired',
  'subscription.entitlement_revoked',
  'subscription.entitlement_restored',
]);
const PageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      body: z.string().min(1),
      type: z.string(),
      created_at: z.iso.datetime({ offset: true }),
      expires_at: z.iso.datetime({ offset: true }),
      action: z.string().optional(),
      refresh: z.array(z.string()).optional(),
    }),
  ),
  next_cursor: z.string().min(1),
  has_more: z.boolean(),
});

export type NotificationAccount = {
  scope: string;
  signal: AbortSignal;
  list(after?: string): Promise<unknown>;
};

/** No cursor returns the account's 30-day history, oldest first. A cursor is never a receipt. */
export async function getAccountNotifications(
  account: NotificationAccount,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  let after = cursor;
  let append = Boolean(cursor);
  const items: NotificationItem[] = [];
  let refreshAccount = false;
  for (;;) {
    signal.throwIfAborted();
    account.signal.throwIfAborted();
    let data: unknown;
    try {
      data = await account.list(after);
    } catch (error) {
      if (!isHttpError(error)) throw error;
      if (error.status === 404) return null;
      if (
        append &&
        ((error.status === 400 && error.code === 'INVALID_CURSOR') ||
          (error.status === 410 && error.code === 'RESYNC_REQUIRED'))
      ) {
        after = undefined;
        append = false;
        items.length = 0;
        refreshAccount = true;
        continue;
      }
      throw error;
    }
    const page = PageSchema.parse(data);
    for (const item of page.items) {
      refreshAccount ||= Boolean(
        item.refresh?.some((key) => key === 'account' || key === 'models'),
      );
      items.push({
        id: `cloud:${item.id}`,
        source: 'cloud',
        title: item.title,
        body: item.body,
        createdAt: Date.parse(item.created_at),
        expiresAt: Date.parse(item.expires_at),
        read: false,
        ...(subscriptionEvents.has(item.type) && item.action === 'open_subscription'
          ? { action: 'open_subscription' as const }
          : {}),
      });
    }
    if (!page.has_more) {
      return { feed: { items, cursor: page.next_cursor }, append, refreshAccount };
    }
    if (!page.items.length || after === page.next_cursor)
      throw new Error('Notification page did not advance');
    after = page.next_cursor;
  }
}
