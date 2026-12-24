import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useDeviceAccess } from '@/frontend/hooks/devicePermission/useDeviceAccess';
import { useOpenPermissionSettings } from '@/frontend/hooks/devicePermission/useOpenPermissionSettings';

/** Shared recovery for camera entry points in chat and avatars. */
export function useCameraAccess() {
  const permissions = useDeviceAccess();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { t } = useTranslation();
  const openSettings = useOpenPermissionSettings(t('settings.permissions.actionFailed'));

  return useCallback(async () => {
    try {
      const { action, status } = await permissions.access('camera.read', 'explicit');
      if (action === 'granted') return true;
      if (action === 'settings') {
        alert.confirm({
          title: t('settings.permissions.accessRequired'),
          description: t('settings.permissions.camera.denied'),
          confirmLabel: t('settings.permissions.openSystemSettings'),
          onConfirm: () => openSettings('camera'),
        });
      } else if (status?.state === 'denied') {
        toast.show({ label: t('settings.permissions.camera.notAllowed'), variant: 'danger' });
      } else {
        toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
      }
    } catch {
      toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
    }
    return false;
  }, [alert, openSettings, permissions, t, toast]);
}
