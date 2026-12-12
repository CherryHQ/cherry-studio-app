import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { isHelperConnected, type PhoneControlModule } from '@/shared/contracts/phoneControl';

export function usePhoneControlSelfCheck(
  runSelfCheck: PhoneControlModule['runSelfCheck'],
  reconnectHelper?: PhoneControlModule['reconnectHelper'],
) {
  const { cancel, getState, isRunning, run } = useAsyncAction();
  const [failed, setFailed] = useState(false);
  const refreshRequested = useRef(false);

  const refresh = useCallback(() => {
    refreshRequested.current = true;
    if (getState().status === 'running') return;
    void run(async ({ isCurrent }) => {
      do {
        refreshRequested.current = false;
        setFailed(false);
        try {
          const check = await runSelfCheck();
          if (
            isCurrent() &&
            reconnectHelper &&
            check.canCreateVirtualDisplay &&
            !isHelperConnected(check)
          ) {
            if ((await reconnectHelper()) && isCurrent()) await runSelfCheck();
          }
        } catch {
          if (isCurrent()) setFailed(true);
        }
        // Pairing or returning from Settings can invalidate a check already in flight.
      } while (isCurrent() && refreshRequested.current);
    });
  }, [getState, reconnectHelper, run, runSelfCheck]);

  useFocusEffect(
    useCallback(() => {
      refresh();
      const subscription = AppState.addEventListener('change', (status) => {
        if (status === 'active') refresh();
      });
      return () => {
        subscription.remove();
        cancel();
      };
    }, [cancel, refresh]),
  );

  return { failed, isChecking: isRunning, refresh };
}
