import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

import { useAppUpdateActions } from './AppUpdateProvider';
import { appUpdateQueryOptions, appUpdateReleaseNotesQueryOptions } from './appUpdateQueries';
import { markAppUpdateNotificationsRead, useAppUpdateNotificationRecords } from './notifications';

/** Lightweight Notification Center adapter over the shared app-update query cache and persist history. */
export function useAppUpdateNotifications() {
  const appUpdate = useBackendModule('appUpdate');
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  const records = useAppUpdateNotificationRecords();
  const { check } = useAppUpdateActions();

  const refresh = useCallback(
    async (force = false) => {
      if (!appUpdate.isEnabled) return;
      try {
        const result = force
          ? await queryClient.fetchQuery(appUpdateQueryOptions(appUpdate, { force: true }))
          : await queryClient.ensureQueryData(appUpdateQueryOptions(appUpdate));
        if (result.status === 'available') {
          await queryClient
            .fetchQuery(appUpdateReleaseNotesQueryOptions(appUpdate, result, locale))
            .catch(() => {});
        }
      } catch {
        // Keep existing update history intact when an update check fails.
      }
    },
    [appUpdate, locale, queryClient],
  );

  return {
    records,
    isEnabled: appUpdate.isEnabled,
    markRead: markAppUpdateNotificationsRead,
    refresh,
    openUpdate: check,
  };
}
