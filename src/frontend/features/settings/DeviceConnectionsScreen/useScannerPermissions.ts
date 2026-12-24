import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { useDeviceAccess } from '@/frontend/hooks/devicePermission/useDeviceAccess';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { DevicePermissionStatus } from '@/shared/contracts/permissions';

type ScannerPermissions = {
  camera?: DevicePermissionStatus;
  isPreparing: boolean;
};

export function useScannerPermissions() {
  const permissions = useDeviceAccess();
  const [statuses, setStatuses] = useState<ScannerPermissions>({ isPreparing: true });
  const [isActive, setIsActive] = useState(false);
  const ready = useRef(false);
  const {
    run,
    activate,
    deactivate,
    isActive: isFocused,
  } = useAsyncAction({ autoActivate: false });

  const prepare = useCallback(
    async (requestCamera = false) => {
      const outcome = await run(async (controller) => {
        ready.current = false;
        setStatuses({ isPreparing: true });
        const camera = await permissions.scanner(requestCamera, controller.signal);
        controller.signal.throwIfAborted();
        return camera;
      });
      if (outcome.status === 'cancelled' || outcome.status === 'ignored') return;
      ready.current = true;
      setStatuses({
        camera:
          outcome.status === 'completed' ? outcome.value : { state: 'error', canAskAgain: false },
        isPreparing: false,
      });
    },
    [permissions, run],
  );

  useFocusEffect(
    useCallback(() => {
      activate();
      setIsActive(getAppState() === 'active');
      void prepare();
      const subscription = observeAppLifecycle({
        onChange: (state) => setIsActive(state === 'active'),
        onResume: () => void prepare(),
      });
      return () => {
        ready.current = false;
        deactivate();
        setIsActive(false);
        subscription.remove();
      };
    }, [activate, deactivate, prepare]),
  );

  const canSubmit = () => isFocused() && getAppState() === 'active' && ready.current;

  return { ...statuses, canSubmit, isActive, prepare };
}
