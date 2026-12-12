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
    runSelfCheck: phoneControl.runSelfCheck,
    listInstalledApps: phoneControl.listInstalledApps,
    pauseTask: phoneControl.pauseTask,
    resumeTask: phoneControl.resumeTask,
    resumeOnMainScreen: phoneControl.resumeOnMainScreen,
    stopTask: phoneControl.stopTask,
    setPipState: phoneControl.setPipState,
    respondToConfirmation: phoneControl.respondToConfirmation,
    bringTargetAppToForeground: phoneControl.bringTargetAppToForeground,
    grantRecommendedPermissions: phoneControl.grantRecommendedPermissions,
    pairAndConnectWirelessShell: phoneControl.pairAndConnectWirelessShell,
    startGuidedPairing: phoneControl.startGuidedPairing,
    stopGuidedPairing: phoneControl.stopGuidedPairing,
    openAccessibilitySettings: phoneControl.openAccessibilitySettings,
    openOverlaySettings: phoneControl.openOverlaySettings,
    openWirelessDebuggingSettings: phoneControl.openWirelessDebuggingSettings,
    getHelperLaunchCommand: phoneControl.getHelperLaunchCommand,
    openXiaomiAutostartSettings: phoneControl.openXiaomiAutostartSettings,
    openXiaomiSecuritySettings: phoneControl.openXiaomiSecuritySettings,
    openAppDetailsSettings: phoneControl.openAppDetailsSettings,
    openBatteryOptimizationSettings: phoneControl.openBatteryOptimizationSettings,
    openOemBackgroundSettings: phoneControl.openOemBackgroundSettings,
    openOemDeveloperSecuritySettings: phoneControl.openOemDeveloperSecuritySettings,
  };
}
