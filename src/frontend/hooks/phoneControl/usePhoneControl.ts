import * as React from 'react';

import { useBackendModule } from '@/frontend/data';

export function usePhoneControl() {
  const phoneControl = useBackendModule('phoneControl');
  const state = React.useSyncExternalStore(
    phoneControl.subscribe,
    phoneControl.getSnapshot,
    phoneControl.getSnapshot,
  );

  // The runtime exposes bound methods whose identities survive snapshot updates.
  return {
    state,
    reconnectHelper: phoneControl.reconnectHelper,
    repairAccessibility: phoneControl.repairAccessibility,
    setBootRestoreEnabled: phoneControl.setBootRestoreEnabled,
    runSelfCheck: phoneControl.runSelfCheck,
    listInstalledApps: phoneControl.listInstalledApps,
    pauseTask: phoneControl.pauseTask,
    resumeTask: phoneControl.resumeTask,
    resumeOnMainScreen: phoneControl.resumeOnMainScreen,
    stopTask: phoneControl.stopTask,
    setPipState: phoneControl.setPipState,
    beginManualControl: phoneControl.beginManualControl,
    endManualControl: phoneControl.endManualControl,
    toggleAudioMute: phoneControl.toggleAudioMute,
    sendVirtualBackKey: phoneControl.sendVirtualBackKey,
    respondToConfirmation: phoneControl.respondToConfirmation,
    bringTargetAppToForeground: phoneControl.bringTargetAppToForeground,
    grantRecommendedPermissions: phoneControl.grantRecommendedPermissions,
    openAccessibilitySettings: phoneControl.openAccessibilitySettings,
    openOverlaySettings: phoneControl.openOverlaySettings,
    openAppDetailsSettings: phoneControl.openAppDetailsSettings,
    openBatteryOptimizationSettings: phoneControl.openBatteryOptimizationSettings,
    openOemBackgroundSettings: phoneControl.openOemBackgroundSettings,
    openOemDeveloperSecuritySettings: phoneControl.openOemDeveloperSecuritySettings,
  };
}

/** Releases a manual-control lease whenever the hosting overlay collapses, hides, or unmounts. */
export function useManualControlLease(active: boolean, onRelease: () => void) {
  const release = React.useEffectEvent(onRelease);

  React.useEffect(() => {
    if (!active) release();
  }, [active]);

  React.useEffect(() => () => release(), []);
}
