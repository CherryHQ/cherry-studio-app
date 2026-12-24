import { useIsFocused } from 'expo-router';
import { useSyncExternalStore } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';

function subscribe(listener: () => void) {
  return observeAppLifecycle({ onChange: listener }).remove;
}

export function usePageVisibility() {
  const isFocused = useIsFocused();
  const state = useSyncExternalStore(subscribe, getAppState);
  return { isFocused, isVisible: isFocused && state === 'active' };
}
