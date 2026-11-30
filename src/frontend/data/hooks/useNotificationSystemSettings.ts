import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getPermissionsAsync } from 'expo-notifications';

import type { NotificationPermissionStatusLike } from '@/shared/notifications/notificationPermission';

import { useBackendModule } from '../BackendProvider';

const PERMISSION_QUERY_KEY = ['notification-permission'] as const;
const SYSTEM_QUERY_OPTIONS = {
  gcTime: 0,
  networkMode: 'always',
  refetchOnReconnect: false,
  refetchOnWindowFocus: 'always',
  retry: false,
  staleTime: 0,
} as const;

/** Device reads refresh through QueryProvider when the app returns from system settings. */
export function useNotificationSystemSettings() {
  const execution = useBackendModule('backgroundExecution');
  const queryClient = useQueryClient();
  const settings = useQuery({
    ...SYSTEM_QUERY_OPTIONS,
    queryKey: ['background-device-settings'],
    queryFn: () => execution.getSettings(),
  });
  const { data: permission } = useQuery<NotificationPermissionStatusLike>({
    ...SYSTEM_QUERY_OPTIONS,
    queryKey: PERMISSION_QUERY_KEY,
    queryFn: getPermissionsAsync,
  });
  const recordPermission = (status: NotificationPermissionStatusLike) => {
    // A permission prompt confirms a newer value than a read started before it resolved.
    void queryClient.cancelQueries({ queryKey: PERMISSION_QUERY_KEY });
    queryClient.setQueryData(PERMISSION_QUERY_KEY, status);
  };

  return { settings, permission, recordPermission };
}
