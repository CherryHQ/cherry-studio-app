import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import { useAppUpdateNotifications } from '@/frontend/appShell/appUpdate';
import { useBackendModule, useMutation, useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { NotificationListItem } from '@/shared/data/api/schemas/notifications';

const APP_UPDATE_ID_PREFIX = 'app_update:';

export type NotificationCenterItem =
  | NotificationListItem
  | {
      id: string;
      source: 'app_update';
      title: string;
      body: string;
      markdown: boolean;
      createdAt: number;
      read: boolean;
      highlighted: boolean;
      action?: 'open_app_update';
    };

export function useNotifications() {
  const { t } = useI18n();
  const { toast } = useToast();
  const notifications = useBackendModule('notifications');
  const state = useSyncExternalStore(notifications.subscribe, notifications.getState);
  const { scope } = state;
  const list = useQuery('/notifications', { query: { scope }, enabled: !!scope });
  const { trigger } = useMutation('POST', '/notifications/read', {
    refresh: ['/notifications', '/notifications/unread-count'],
  });
  const {
    records: appUpdateRecords,
    markRead: markAppUpdateRead,
    refresh: refreshAppUpdates,
  } = useAppUpdateNotifications();
  const [refreshingUpdates, setRefreshingUpdates] = useState(false);

  const items = useMemo<NotificationCenterItem[] | undefined>(() => {
    if (!list.data && appUpdateRecords.length === 0) return list.data;
    const updates: NotificationCenterItem[] = appUpdateRecords.map((record) => ({
      id: `${APP_UPDATE_ID_PREFIX}${record.id}`,
      source: 'app_update',
      title: record.version
        ? t('appUpdate.foundVersion', { version: record.version })
        : t('appUpdate.confirmTitle'),
      body: record.notes ?? '',
      markdown: record.markdown,
      createdAt: record.discoveredAt,
      read: record.read,
      highlighted: record.active && !record.read,
      ...(record.active ? { action: 'open_app_update' as const } : {}),
    }));
    return [...(list.data ?? []), ...updates].sort(
      (a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id),
    );
  }, [appUpdateRecords, list.data, t]);

  const { isError, refetch } = list;
  const refresh = useCallback(
    async (force = false) => {
      if (scope && isError) void refetch();
      if (!force) {
        await Promise.all([notifications.refresh(), refreshAppUpdates(false)]);
        return;
      }
      setRefreshingUpdates(true);
      try {
        await Promise.all([notifications.refresh(), refreshAppUpdates(true)]);
      } finally {
        setRefreshingUpdates(false);
      }
    },
    [isError, notifications, refetch, refreshAppUpdates, scope],
  );

  const markRead = useCallback(
    (ids: string[]) => {
      const updateIds: string[] = [];
      const remoteIds: string[] = [];
      for (const id of ids) {
        if (id.startsWith(APP_UPDATE_ID_PREFIX)) {
          updateIds.push(id.slice(APP_UPDATE_ID_PREFIX.length));
        } else {
          remoteIds.push(id);
        }
      }
      if (updateIds.length > 0) markAppUpdateRead(updateIds);
      if (remoteIds.length > 0) {
        void trigger({ body: { scope, ids: remoteIds } }).catch(() => {
          toast.show({ label: t('notificationCenter.readFailed'), variant: 'danger' });
        });
      }
    },
    [markAppUpdateRead, scope, trigger, toast, t],
  );

  return {
    scope,
    items,
    loading: !scope || list.isPending,
    refreshing: state.refreshing || refreshingUpdates,
    failed: state.failed || list.isError,
    refresh,
    markRead,
  };
}
