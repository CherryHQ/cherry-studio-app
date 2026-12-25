import { useAlert, useToast } from '@cherrystudio/ui/components';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { PermissionStatuses } from '@/shared/contracts/permissions';

import {
  getPermissionAction,
  getPermissionStatus,
  type PermissionKind,
  permissionConfig,
} from './permissionConfig';
import { useDeviceAccess } from './useDeviceAccess';

/** The existing settings action, shared without its presentation. */
export function useDevicePermissionAction({
  kind,
  statuses,
  refresh,
}: {
  kind: PermissionKind;
  statuses: PermissionStatuses;
  refresh: () => Promise<void>;
}) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const permissions = useDeviceAccess();
  const { run, isRunning: pending } = useAsyncAction({ resetKey: kind });
  const config = permissionConfig[kind];
  const status = getPermissionStatus(kind, statuses);
  // An add-only calendar grant can still be upgraded by a system request.
  const action = getPermissionAction(kind === 'calendar' ? statuses['calendar.read'] : status);

  const handlePress = async () => {
    if (pending || !action) return;
    const outcome = await run(async ({ isCurrent }) => {
      if (action === 'request') {
        await permissions.requestScopes(config.requestScopes);
      } else if (action === 'open-settings') {
        if (kind === 'health') {
          alert.show({
            title: t('settings.permissions.health.manage'),
            description: t('settings.permissions.health.appleInstructions'),
          });
        } else {
          await permissions.openSettings(config.permission);
        }
      }
      if (isCurrent()) await refresh();
    });
    if (outcome.status === 'failed') {
      toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
    }
  };

  return { status, action, pending, handlePress };
}
