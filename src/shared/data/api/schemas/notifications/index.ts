import * as z from 'zod';

export const NotificationItemSchema = z.object({
  id: z.string().min(1),
  source: z.enum(['announcement', 'cloud']),
  title: z.string(),
  body: z.string(),
  createdAt: z.number(),
  read: z.boolean(),
  expiresAt: z.number().optional(),
  action: z.literal('open_subscription').optional(),
});

export type NotificationItem = z.infer<typeof NotificationItemSchema>;

/** Highlighting expires independently of the user's read receipt. */
export type NotificationListItem = NotificationItem & { highlighted: boolean };

export const NotificationScopeSchema = z.object({ scope: z.string().min(1) });
export const ReadNotificationsSchema = NotificationScopeSchema.extend({
  ids: z.array(z.string().min(1)),
});

export type NotificationSchemas = {
  '/notifications': {
    GET: { query: z.infer<typeof NotificationScopeSchema>; response: NotificationListItem[] };
  };
  '/notifications/unread-count': {
    GET: { query: z.infer<typeof NotificationScopeSchema>; response: number };
  };
  '/notifications/read': {
    POST: { body: z.infer<typeof ReadNotificationsSchema>; response: undefined };
  };
};
