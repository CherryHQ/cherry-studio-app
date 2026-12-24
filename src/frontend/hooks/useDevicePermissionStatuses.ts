import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { DevicePermissionScope, PermissionStatuses } from '@/shared/contracts/permissions';

/**
 * Current OS permission state for the given scopes.
 *
 * Refreshed on focus and on foreground because the user can grant or revoke
 * access in system Settings while the app is backgrounded, and a stale
 * "granted" would offer a capability that no longer works.
 *
 * `scopes` must be stable across renders; an inline array literal would
 * re-subscribe every render.
 */
export function useDevicePermissionStatuses(scopes: readonly DevicePermissionScope[]) {
  const permissions = useBackendModule('permissions');
  const [statuses, setStatuses] = useState<PermissionStatuses>({});
  const { run, cancel } = useAsyncAction({ mode: 'replace', resetKey: scopes });

  const refresh = useCallback(async () => {
    await run(async ({ isCurrent }) => {
      const nextStatuses = await permissions
        .getStatuses(scopes)
        .catch(
          () =>
            Object.fromEntries(
              scopes.map((scope) => [scope, { state: 'error', canAskAgain: false }]),
            ) as PermissionStatuses,
        );
      if (isCurrent()) setStatuses(nextStatuses);
    });
  }, [permissions, scopes, run]);

  useFocusEffect(
    useCallback(() => {
      void refresh();

      const subscription = observeAppLifecycle({ onActive: () => void refresh() });

      return () => {
        cancel();
        subscription.remove();
      };
    }, [refresh, cancel]),
  );

  return { refresh, statuses };
}
