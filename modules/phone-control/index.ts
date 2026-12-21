import { type EventEmitter, requireNativeView, requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { type ComponentType, createElement } from 'react';
import { Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import type {
  PhoneControlActionRequest,
  PhoneControlActionResult,
  PhoneControlAppInfo,
  PhoneControlBlockedReason,
  PhoneControlCapsuleState,
  PhoneControlObservation,
  PhoneControlPairingOptions,
  PhoneControlPairingResult,
  PhoneControlPairingStatus,
  PhoneControlSelfCheck,
  PhoneControlShellGrantResult,
} from '@/shared/contracts/phoneControl';
import { isAndroidApkPhoneControlEnabled } from '@/shared/utils/distributionCapabilities';

type PhoneControlVirtualDisplayStatus = {
  displayId: number | null;
  independentFocusSupported: boolean;
  imeIsolationSupported: boolean;
};

type PhoneControlVirtualDisplayOptions = {
  width?: number;
  height?: number;
  densityDpi?: number;
  keepScreenAwake?: boolean;
};

export type PhoneControlCapsuleUpdate = {
  state: PhoneControlCapsuleState;
  avatar?: string;
  sleepingAvatar?: string;
  pauseOnTap?: boolean;
  resumeOnTap?: boolean;
  detail?: string;
  busy?: boolean;
  needUser?: boolean;
  confirming?: boolean;
  completed?: boolean;
};

export type PhoneControlPreviewMetricsEvent = {
  nativeEvent: {
    width: number;
    height: number;
    hasFrame: boolean;
  };
};

export type PhoneControlPreviewInteractionEvent = {
  nativeEvent: {
    active: boolean;
  };
};

export type PhoneControlPreviewViewProps = {
  displayId?: number | null;
  interactive?: boolean;
  expanded?: boolean;
  retainLastFrame?: boolean;
  tapToTakeOver?: boolean;
  redacted?: boolean;
  cornerRadius?: number;
  fallbackBase64?: string | null;
  onFrameMetrics?: (event: PhoneControlPreviewMetricsEvent) => void;
  onTapToTakeOver?: () => void;
  onInteractionChange?: (event: PhoneControlPreviewInteractionEvent) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

type PhoneControlNativeEvents = {
  onPairingStatusChanged: (event: PhoneControlPairingStatus) => void;
  onPhoneVoiceCommand: (event: { text: string }) => void;
  onPhoneControlCapsuleAction: (event: {
    action: 'pause' | 'open' | 'review_confirm' | 'open_confirmation' | 'stop' | 'user_done';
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
  repairAccessibility?(): Promise<boolean>;
  setBootRestoreEnabled?(enabled: boolean): Promise<void>;
  getSelfCheck(): Promise<PhoneControlSelfCheck>;
  listInstalledApps(): Promise<PhoneControlAppInfo[]>;
  setBlockedPackages(packages: string[]): Promise<void>;
  launchApp(packageName: string, displayId: number): Promise<boolean>;
  captureForDecision?(displayId: number): Promise<PhoneControlObservation | null>;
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
  setAudioMuted?(packageName: string, muted: boolean): Promise<boolean>;
  moveTaskToMain?(displayId: number): Promise<number>;
  returnTaskToVirtual?(taskId: number, displayId: number): Promise<boolean>;
  sendKey?(displayId: number, key: string): Promise<boolean>;
  setPreviewRedacted?(displayId: number, redacted: boolean): Promise<void>;
  pairAndConnectWirelessShell(
    options: PhoneControlPairingOptions,
  ): Promise<PhoneControlPairingResult>;
  /** Optional until the linked APK implements permission recovery. */
  grantRecommendedPermissions?(): Promise<PhoneControlShellGrantResult>;
  startPairingCodeWatch(): Promise<boolean>;
  startGuidedPairing(): Promise<boolean>;
  stopGuidedPairing(): Promise<void>;
  stopPairingCodeWatch(): Promise<void>;
  setForegroundControl?(active: boolean, completed: boolean): Promise<void>;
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
    accessibilityStatus: 'off',
    overlayPermissionGranted: false,
    systemOverlayPermissionGranted: false,
    batteryOptimizationIgnored: false,
    supportsRestrictedSettingsUnlock: false,
    wirelessDebuggingSettingsAvailable: false,
    developerOptionsEnabled: false,
    usbDebuggingEnabled: false,
    wirelessDebuggingEnabled: null,
    wifiConnected: false,
    writeSecureSettingsGranted: false,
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
  repairAccessibility: unsupported,
  setBootRestoreEnabled: noOperation,
  getSelfCheck: async () => unsupportedSelfCheck(),
  listInstalledApps: async () => [],
  setBlockedPackages: noOperation,
  launchApp: unsupported,
  captureState: async () => null,
  performAction: async () => ({ ok: false, message: 'platform_unsupported' }),
  createVirtualDisplay: async () => inactiveDisplay(),
  destroyVirtualDisplay: noOperation,
  getVirtualDisplayStatus: async () => inactiveDisplay(),
  setAudioMuted: unsupported,
  moveTaskToMain: async () => -1,
  returnTaskToVirtual: unsupported,
  sendKey: unsupported,
  setPreviewRedacted: noOperation,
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
  setForegroundControl: noOperation,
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

const previewStyles = StyleSheet.create({
  fill: { flex: 1, width: '100%', height: '100%' },
});

const NativePhoneControlPreviewView: ComponentType<PhoneControlPreviewViewProps> | null = (() => {
  if (!getLinkedPhoneControl() || Platform.OS !== 'android') return null;
  try {
    return requireNativeView<PhoneControlPreviewViewProps>(
      'PhoneControl',
      'PhoneControlPreviewView',
    );
  } catch {
    return null;
  }
})();

/**
 * Hardware-accelerated Android virtual-display preview & direct multi-touch control view.
 * Defaults to filling its container so callers do not need inline layout styles.
 */
export const PhoneControlPreviewView: ComponentType<PhoneControlPreviewViewProps> | null =
  NativePhoneControlPreviewView
    ? function PhoneControlPreviewView(props: PhoneControlPreviewViewProps) {
        return createElement(NativePhoneControlPreviewView, {
          ...props,
          style: props.style ? [previewStyles.fill, props.style] : previewStyles.fill,
        });
      }
    : null;

export function isPhoneControlAvailable(): boolean {
  return getLinkedPhoneControl() != null;
}

/** Expo modules expose the EventEmitter subscription on the native instance. */
export function getPhoneControl(): PhoneControlNativeModule {
  return getLinkedPhoneControl() ?? fallback;
}
