import { type EventEmitter, requireOptionalNativeModule } from 'expo';

import type {
  PhoneControlActionRequest,
  PhoneControlActionResult,
  PhoneControlAppInfo,
  PhoneControlCapsuleState,
  PhoneControlPairingOptions,
  PhoneControlPairingResult,
  PhoneControlScreenSnapshot,
  PhoneControlSelfCheck,
} from '@/shared/contracts/phoneControl';

export type * from '@/shared/contracts/phoneControl';

export type PhoneControlVirtualDisplayStatus = {
  displayId: number | null;
  independentFocusSupported: boolean;
  imeIsolationSupported: boolean;
};

export type PhoneControlVirtualDisplayOptions = {
  width?: number;
  height?: number;
  densityDpi?: number;
  keepScreenAwake?: boolean;
};

export type PhoneControlCapsuleUpdate = {
  state: PhoneControlCapsuleState;
  detail?: string;
  busy?: boolean;
  needUser?: boolean;
};

type PhoneControlNativeEvents = {
  onPhoneControlCapsuleAction: (event: { action: 'open' | 'stop' | 'user_done' }) => void;
  onUserTouchInterrupt: (event: {
    displayId: number;
    reason: 'user_interrupt' | 'app_conflict';
  }) => void;
  onWindowStateEvent: (event: {
    displayId: number;
    packageName?: string;
    activityName?: string;
  }) => void;
  onPairingCodeDetected: (event: { manualEntryRequired: true }) => void;
};

export interface PhoneControlNativeModule extends Pick<
  EventEmitter<PhoneControlNativeEvents>,
  'addListener'
> {
  getSelfCheck(): Promise<PhoneControlSelfCheck>;
  listInstalledApps(): Promise<PhoneControlAppInfo[]>;
  launchApp(packageName: string, displayId: number): Promise<boolean>;
  captureState(
    displayId: number,
    includeScreenshot: boolean,
  ): Promise<PhoneControlScreenSnapshot | null>;
  performAction(request: PhoneControlActionRequest): Promise<PhoneControlActionResult>;
  createVirtualDisplay(
    options: PhoneControlVirtualDisplayOptions,
  ): Promise<PhoneControlVirtualDisplayStatus>;
  destroyVirtualDisplay(): Promise<void>;
  getVirtualDisplayStatus(): Promise<PhoneControlVirtualDisplayStatus>;
  pairAndConnectWirelessShell(
    options: PhoneControlPairingOptions,
  ): Promise<PhoneControlPairingResult>;
  startPairingCodeWatch(): Promise<boolean>;
  stopPairingCodeWatch(): Promise<void>;
  updateCapsule(update: PhoneControlCapsuleUpdate): Promise<boolean>;
  hideCapsule(): Promise<void>;
  openAccessibilitySettings(): Promise<boolean>;
  openOverlaySettings(): Promise<boolean>;
  openWirelessDebuggingSettings(): Promise<boolean>;
  openXiaomiAutostartSettings(): Promise<boolean>;
  openXiaomiSecuritySettings(): Promise<boolean>;
  openAppDetailsSettings(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  openOemBackgroundSettings(): Promise<boolean>;
  openOemDeveloperSecuritySettings(): Promise<boolean>;
  bringAppToForeground(packageName: string): Promise<boolean>;
}

function unsupportedSelfCheck(): PhoneControlSelfCheck {
  return {
    platformSupported: false,
    androidApiLevel: null,
    manufacturer: null,
    model: null,
    oemFamily: 'other',
    accessibilityEnabled: false,
    overlayPermissionGranted: false,
    batteryOptimizationIgnored: false,
    supportsRestrictedSettingsUnlock: false,
    wirelessDebuggingSettingsAvailable: false,
    wirelessShellConnected: false,
    canCreateVirtualDisplay: false,
    canCaptureScreen: false,
    canDispatchTouch: false,
    independentFocusSupported: false,
    imeIsolationSupported: false,
    needsXiaomiSecuritySetting: false,
    needsOemShellSecuritySetting: false,
    recommendedMode: 'foreground_accessibility',
    issues: ['platform_unsupported'],
    checkedAt: Date.now(),
  };
}

function inactiveDisplay(): PhoneControlVirtualDisplayStatus {
  return { displayId: null, independentFocusSupported: false, imeIsolationSupported: false };
}

const unsupported = async () => false;
const noOperation = async () => {};
const fallback: PhoneControlNativeModule = {
  getSelfCheck: async () => unsupportedSelfCheck(),
  listInstalledApps: async () => [],
  launchApp: unsupported,
  captureState: async () => null,
  performAction: async () => ({ ok: false, message: 'platform_unsupported' }),
  createVirtualDisplay: async () => inactiveDisplay(),
  destroyVirtualDisplay: noOperation,
  getVirtualDisplayStatus: async () => inactiveDisplay(),
  pairAndConnectWirelessShell: async () => ({
    ok: false,
    paired: false,
    connected: false,
    message: 'platform_unsupported',
  }),
  startPairingCodeWatch: unsupported,
  stopPairingCodeWatch: noOperation,
  updateCapsule: unsupported,
  hideCapsule: noOperation,
  openAccessibilitySettings: unsupported,
  openOverlaySettings: unsupported,
  openWirelessDebuggingSettings: unsupported,
  openXiaomiAutostartSettings: unsupported,
  openXiaomiSecuritySettings: unsupported,
  openAppDetailsSettings: unsupported,
  openBatteryOptimizationSettings: unsupported,
  openOemBackgroundSettings: unsupported,
  openOemDeveloperSecuritySettings: unsupported,
  bringAppToForeground: unsupported,
  addListener: () => ({ remove: () => {} }),
};

/** Expo modules expose the EventEmitter subscription on the native instance. */
export function getPhoneControl(): PhoneControlNativeModule {
  return requireOptionalNativeModule<PhoneControlNativeModule>('PhoneControl') ?? fallback;
}
