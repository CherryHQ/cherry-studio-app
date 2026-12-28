import * as z from 'zod';

export const NOTIFICATION_SOURCES = ['announcement', 'cloud', 'app_update'] as const;
export type NotificationSource = (typeof NOTIFICATION_SOURCES)[number];

export const NotificationItemSchema = z.object({
  id: z.string().min(1),
  source: z.enum(NOTIFICATION_SOURCES),
  title: z.string(),
  body: z.string(),
  bodyFormat: z.enum(['markdown', 'plain']).optional(),
  createdAt: z.number(),
  read: z.boolean(),
  expiresAt: z.number().optional(),
  action: z.enum(['open_subscription', 'open_app_update']).optional(),
  actionTarget: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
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
