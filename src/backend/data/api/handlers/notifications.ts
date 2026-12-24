import type { NotificationRecordService } from '@/backend/data/services/NotificationRecordService';
import {
  NotificationScopeSchema,
  ReadNotificationsSchema,
  type NotificationSchemas,
} from '@/shared/data/api/schemas/notifications';
import type { HandlersFor } from '@/shared/data/api/types';

export function createNotificationHandlers(
  records: NotificationRecordService,
): HandlersFor<NotificationSchemas> {
  return {
    '/notifications': {
      GET: async ({ query }) => records.list(NotificationScopeSchema.parse(query).scope),
    },
    '/notifications/unread-count': {
      GET: async ({ query }) => records.unreadCount(NotificationScopeSchema.parse(query).scope),
    },
    '/notifications/read': {
      POST: async ({ body }) => {
        const { scope, ids } = ReadNotificationsSchema.parse(body);
        records.markRead(scope, ids);
      },
    },
  };
}
