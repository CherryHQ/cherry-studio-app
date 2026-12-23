import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import { canRequestDevicePermission, type DevicePermissionStatus } from '@/shared/contracts';

const CAMERA_PERMISSION_SCOPES = ['camera.read'] as const;
type ScannerPermissions = {
  camera?: DevicePermissionStatus;
  isPreparing: boolean;
};

export function useScannerPermissions() {
  const permissions = useBackendModule('permissions');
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
        await permissions.requestLocalNetworkAccess(controller.signal);
        controller.signal.throwIfAborted();
        let camera = (await permissions.getStatuses(CAMERA_PERMISSION_SCOPES))['camera.read'];
        controller.signal.throwIfAborted();
        if (
          canRequestDevicePermission(camera) &&
          (requestCamera || camera?.state === 'undetermined')
        ) {
          camera = (await permissions.request(CAMERA_PERMISSION_SCOPES, controller.signal))[
            'camera.read'
          ];
        }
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
