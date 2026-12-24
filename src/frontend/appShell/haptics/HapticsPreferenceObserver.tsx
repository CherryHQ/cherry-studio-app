import { cancelHaptics, setHapticsEnabled } from '@cherrystudio/ui/haptics';
import { useEffect } from 'react';

import { usePreference } from '@/frontend/data/hooks';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';

/**
 * Synchronizes the persisted `ui.haptics.enabled` preference into CherryUI's haptics
 * controller and cancels any in-flight multi-beat pattern when the app leaves foreground.
 */
export function HapticsPreferenceObserver() {
  const [enabled] = usePreference('ui.haptics.enabled');

  useEffect(() => {
    setHapticsEnabled(enabled);
  }, [enabled]);

  useEffect(() => {
    const subscription = observeAppLifecycle({ onInactive: cancelHaptics });
    return () => subscription.remove();
  }, []);

  return null;
}
