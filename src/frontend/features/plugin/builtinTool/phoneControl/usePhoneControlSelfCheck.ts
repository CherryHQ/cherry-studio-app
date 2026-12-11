import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlModule } from '@/shared/contracts/phoneControl';

export function usePhoneControlSelfCheck(runSelfCheck: PhoneControlModule['runSelfCheck']) {
  const { getState, isRunning, run } = useAsyncAction();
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
          await runSelfCheck();
        } catch {
          if (isCurrent()) setFailed(true);
        }
        // Pairing or returning from Settings can invalidate a check already in flight.
      } while (isCurrent() && refreshRequested.current);
    });
  }, [getState, run, runSelfCheck]);

  useFocusEffect(
    useCallback(() => {
      refresh();
      const subscription = AppState.addEventListener('change', (status) => {
        if (status === 'active') refresh();
      });
      return () => subscription.remove();
    }, [refresh]),
  );

  return { failed, isChecking: isRunning, refresh };
}
