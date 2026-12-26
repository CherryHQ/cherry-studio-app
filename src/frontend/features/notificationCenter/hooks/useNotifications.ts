import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useSyncExternalStore } from 'react';

import { useBackendModule, useMutation, useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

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

  const { isError, refetch } = list;
  const refresh = useCallback(() => {
    if (scope && isError) void refetch();
    return notifications.refresh();
  }, [scope, isError, refetch, notifications]);

  const markRead = useCallback(
    (ids: string[]) => {
      void trigger({ body: { scope, ids } }).catch(() => {
        toast.show({ label: t('notificationCenter.readFailed'), variant: 'danger' });
      });
    },
    [scope, trigger, toast, t],
  );

  return {
    scope,
    items: list.data,
    loading: !scope || list.isPending,
    refreshing: state.refreshing,
    failed: state.failed || list.isError,
    refresh,
    markRead,
  };
}
