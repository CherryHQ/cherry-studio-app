import * as z from 'zod';

import { createHttpClient } from '@/backend/services/http';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';

const PageSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      content: z.string().min(1),
      published_at: z.iso.datetime({ offset: true }),
      product: z.literal('mobile'),
      platforms: z.array(z.enum(['ios', 'android'])),
      language: z.enum(['zh', 'en']),
    }),
  ),
});

const http = createHttpClient({
  baseUrl: 'https://api.cherry-ai.com',
  serviceName: 'Notifications',
  operation: 'mobile.announcements',
  timeoutMs: 15_000,
});

export type Audience = {
  platform: 'ios' | 'android';
  language: 'zh' | 'en';
  clientId?: string;
};

/** Replace the published set only after every page for this audience has succeeded. */
export async function getAnnouncements(audience: Audience, signal: AbortSignal) {
  const { language, platform, clientId } = audience;
  const items: NotificationItem[] = [];
  for (;;) {
    const { data } = await http.request<unknown>({
      method: 'GET',
      path: '/api/announcements',
      query: { product: 'mobile', platform, language, offset: items.length, limit: 20 },
      headers: clientId ? { 'Client-Id': clientId } : undefined,
      credentials: 'omit',
      redirect: 'error',
      maxResponseBytes: 2 * 1024 * 1024,
      signal,
    });
    const page = PageSchema.parse(data);
    for (const item of page.items) {
      if (!item.platforms.includes(platform) || item.language !== language) {
        throw new Error('Unexpected announcement audience');
      }
      const createdAt = Date.parse(item.published_at);
      items.push({
        id: `announcement:${createdAt}:${item.id}`,
        source: 'announcement',
        title: item.title,
        body: item.content,
        bodyFormat: 'markdown',
        createdAt,
        read: false,
      });
    }
    if (page.items.length === 0 || items.length >= page.total) return { items };
  }
}
