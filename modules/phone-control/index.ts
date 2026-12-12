import { type EventEmitter, requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type {
  PhoneControlActionRequest,
  PhoneControlActionResult,
  PhoneControlAppInfo,
  PhoneControlCapsuleState,
  PhoneControlBlockedReason,
  PhoneControlObservation,
  PhoneControlPairingOptions,
  PhoneControlPairingResult,
  PhoneControlPairingStatus,
  PhoneControlSelfCheck,
  PhoneControlShellGrantResult,
} from '@/shared/contracts/phoneControl';
import { isAndroidApkPhoneControlEnabled } from '@/shared/utils/distributionCapabilities';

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
  confirming?: boolean;
};

type PhoneControlNativeEvents = {
  onPairingStatusChanged: (event: PhoneControlPairingStatus) => void;
  onPhoneControlCapsuleAction: (event: {
    action: 'open' | 'review_confirm' | 'open_confirmation' | 'stop' | 'user_done';
  }) => void;
  onUserTouchInterrupt: (event: {
    displayId: number;
    reason: 'user_interrupt' | 'app_conflict';
  }) => void;
  onWindowStateEvent: (event: {
    displayId: number;
    packageName?: string;
    activityName?: string;
    blockedReason?: PhoneControlBlockedReason;
  }) => void;
  onPairingCodeDetected: (event: { manualEntryRequired: true }) => void;
};

export interface PhoneControlNativeModule extends Pick<
  EventEmitter<PhoneControlNativeEvents>,
  'addListener'
> {
  reconnectHelper(): Promise<boolean>;
  getSelfCheck(): Promise<PhoneControlSelfCheck>;
  listInstalledApps(): Promise<PhoneControlAppInfo[]>;
  setBlockedPackages(packages: string[]): Promise<void>;
  launchApp(packageName: string, displayId: number): Promise<boolean>;
  captureState(
    displayId: number,
    includeScreenshot: boolean,
  ): Promise<PhoneControlObservation | null>;
  performAction(request: PhoneControlActionRequest): Promise<PhoneControlActionResult>;
  createVirtualDisplay(
    options: PhoneControlVirtualDisplayOptions,
  ): Promise<PhoneControlVirtualDisplayStatus>;
  destroyVirtualDisplay(): Promise<void>;
  getVirtualDisplayStatus(): Promise<PhoneControlVirtualDisplayStatus>;
  pairAndConnectWirelessShell(
    options: PhoneControlPairingOptions,
  ): Promise<PhoneControlPairingResult>;
  /** Optional until the linked APK implements permission recovery. */
  grantRecommendedPermissions?(): Promise<PhoneControlShellGrantResult>;
  startPairingCodeWatch(): Promise<boolean>;
  startGuidedPairing(): Promise<boolean>;
  stopGuidedPairing(): Promise<void>;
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
  bringCherryToForeground(): Promise<boolean>;
  getHelperLaunchCommand(): Promise<string | null>;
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
    helperConnected: false,
    helperStatus: 'unavailable',
    canCreateVirtualDisplay: false,
    canCaptureScreen: false,
    canDispatchTouch: false,
    supportsIndependentFocus: null,
    supportsImeIsolation: null,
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
  reconnectHelper: unsupported,
  getSelfCheck: async () => unsupportedSelfCheck(),
  listInstalledApps: async () => [],
  setBlockedPackages: noOperation,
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
  startGuidedPairing: unsupported,
  stopGuidedPairing: noOperation,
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
  bringCherryToForeground: unsupported,
  getHelperLaunchCommand: async () => null,
  addListener: () => ({ remove: () => {} }),
};

function getLinkedPhoneControl() {
  if (isAndroidApkPhoneControlEnabled(Platform.OS, Constants.expoConfig?.extra)) {
    return requireOptionalNativeModule<PhoneControlNativeModule>('PhoneControl');
  }
  return null;
}

export function isPhoneControlAvailable(): boolean {
  return getLinkedPhoneControl() != null;
}

/** Expo modules expose the EventEmitter subscription on the native instance. */
export function getPhoneControl(): PhoneControlNativeModule {
  return getLinkedPhoneControl() ?? fallback;
}
