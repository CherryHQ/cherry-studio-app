import { useCallback } from 'react';

import { useActionFeedback } from '@/frontend/hooks/useActionFeedback';
import type { DevicePermission } from '@/shared/contracts/permissions';

import { useDeviceAccess } from './useDeviceAccess';

export function useOpenPermissionSettings(failure: string) {
  const access = useDeviceAccess();
  const feedback = useActionFeedback();
  return useCallback(
    async (permission?: DevicePermission) => {
      await feedback(() => access.openSettings(permission), { failure });
    },
    [access, feedback, failure],
  );
}
