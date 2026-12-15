import { useDrawerDismissal } from '@cherrystudio/ui/layout';
import {
  type DrawerContentComponentProps,
  getDrawerStatusFromState,
  useDrawerProgress,
  useDrawerStatus,
} from 'expo-router/drawer';
import { useCallback } from 'react';

export function useCloseDrawerForNavigation(
  navigation: DrawerContentComponentProps['navigation'],
  isPermanent: boolean,
) {
  const progress = useDrawerProgress();
  const status = useDrawerStatus();
  const isClosed = useCallback(
    () =>
      getDrawerStatusFromState(
        navigation.getState() as DrawerContentComponentProps['state'],
        'closed',
      ) === 'closed',
    [navigation],
  );
  const close = useCallback(() => navigation.closeDrawer(), [navigation]);
  return useDrawerDismissal({ progress, status, isPermanent, isClosed, close });
}
