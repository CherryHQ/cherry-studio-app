import * as z from 'zod';

export const NotificationAppUpdateSchema = z.object({
  releaseId: z.string().min(1),
  channel: z.enum(['apk', 'google-play', 'app-store', 'domestic-stores']),
  version: z.string().min(1).nullable(),
  bodyFormat: z.enum(['markdown', 'plain']),
  active: z.boolean(),
});

export type NotificationAppUpdate = z.infer<typeof NotificationAppUpdateSchema>;

export const NotificationItemSchema = z
  .object({
    id: z.string().min(1),
    source: z.enum(['announcement', 'cloud', 'app_update']),
    title: z.string(),
    body: z.string(),
    createdAt: z.number(),
    read: z.boolean(),
    expiresAt: z.number().optional(),
    action: z.enum(['open_subscription', 'open_app_update']).optional(),
    appUpdate: NotificationAppUpdateSchema.optional(),
  })
  .refine((item) => item.source !== 'app_update' || item.appUpdate !== undefined, {
    message: 'app_update notification must include appUpdate metadata',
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
