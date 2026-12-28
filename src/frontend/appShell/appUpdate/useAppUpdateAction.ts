import { useCallback } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

import { useAppUpdateActions } from './AppUpdateProvider';
import { useAppUpdateDownload } from './appUpdateQueries';

/**
 * Narrow update-action adapter for external surfaces such as Notification Center.
 * Keeps channel checks and APK transfer states inside `appShell/appUpdate`.
 */
export function useAppUpdateAction(targetId?: string) {
  const { t } = useI18n();
  const appUpdate = useBackendModule('appUpdate');
  const { check } = useAppUpdateActions();
  const download = useAppUpdateDownload(appUpdate);

  const sameRelease =
    Boolean(targetId) && download.status !== 'idle' && download.release.id === targetId;
  const statusLabel =
    sameRelease && download.status === 'ready'
      ? t('appUpdate.install')
      : sameRelease && (download.status === 'downloading' || download.status === 'verifying')
        ? t(download.status === 'verifying' ? 'appUpdate.verifying' : 'appUpdate.downloading')
        : null;

  const openUpdate = useCallback(() => {
    void check();
  }, [check]);

  return {
    isAvailable: appUpdate.isEnabled,
    statusLabel,
    openUpdate,
  };
}
