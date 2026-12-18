import type { SpeakSystemLabels } from '@/shared/contracts/voice';
import type { ActionApprovalChoice, ActionRiskLevel } from '@/shared/utils/actionRiskPolicy';

export type PhoneControlMode = 'foreground_accessibility' | 'virtual_display';

export type PhoneControlTaskStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_user'
  | 'confirming'
  | 'completed'
  | 'stopped'
  | 'error';

export type PhoneControlTakeoverReason =
  | 'login'
  | 'captcha'
  | 'payment'
  | 'system_dialog'
  | 'user_interrupt'
  | 'app_conflict'
  | 'shell_disconnected'
  | 'sensitive_action'
  | 'confirmation_timeout'
  | 'manual'
  | 'unknown';

export type PhoneControlPauseDetail =
  | 'accessibility_required'
  | 'screen_unavailable'
  | 'keep_alive_failed'
  | 'return_to_app'
  | 'virtual_display_conflict';

export type PhoneControlPipState = 'collapsed' | 'expanded' | 'closed';
export type PhoneControlCapsuleState = 'hidden' | 'edge' | 'ball' | 'pill' | 'card';

export type PhoneControlSensitiveActionKind =
  | 'send'
  | 'pay'
  | 'order'
  | 'delete'
  | 'publish'
  | 'other';

export type PhoneControlOemFamily =
  | 'xiaomi'
  | 'oppo'
  | 'vivo'
  | 'samsung'
  | 'honor'
  | 'huawei'
  | 'google'
  | 'other';

export type PhoneControlBlockedReason = 'system_dialog' | 'protected_app' | 'keyguard';

export type PhoneControlAccessibilityStatus = 'on' | 'enabled_not_running' | 'off';

type PhoneControlHelperStatus = 'connected' | 'disconnected' | 'unavailable';

export function isHelperConnected(
  check: Pick<PhoneControlSelfCheck, 'helperConnected' | 'helperStatus'> | null,
) {
  return check?.helperConnected === true && check.helperStatus === 'connected';
}

export interface PhoneControlSelfCheck {
  platformSupported: boolean;
  androidApiLevel: number | null;
  manufacturer: string | null;
  model: string | null;
  oemFamily: PhoneControlOemFamily;
  accessibilityEnabled: boolean;
  accessibilityStatus?: PhoneControlAccessibilityStatus;
  overlayPermissionGranted: boolean;
  systemOverlayPermissionGranted?: boolean;
  batteryOptimizationIgnored: boolean;
  supportsRestrictedSettingsUnlock: boolean;
  wirelessDebuggingSettingsAvailable: boolean;
  developerOptionsEnabled?: boolean;
  usbDebuggingEnabled?: boolean;
  wirelessDebuggingEnabled?: boolean | null;
  wifiConnected?: boolean;
  writeSecureSettingsGranted?: boolean;
  helperConnected: boolean;
  helperStatus: PhoneControlHelperStatus;
  canCreateVirtualDisplay: boolean;
  canCaptureScreen: boolean;
  canDispatchTouch: boolean;
  touchSlopPx?: number;
  /** Device capabilities. Active display state is reported by getVirtualDisplayStatus. */
  supportsIndependentFocus: boolean | null;
  supportsImeIsolation: boolean | null;
  needsXiaomiSecuritySetting: boolean;
  needsOemShellSecuritySetting: boolean;
  recommendedMode: PhoneControlMode;
  issues: string[];
  checkedAt: number;
}

export interface PhoneControlAppInfo {
  packageName: string;
  label: string;
  isSystemApp?: boolean;
}

type PhoneControlPoint = { x: number; y: number };

type PhoneControlBounds = { left: number; top: number; right: number; bottom: number };

export interface PhoneControlUiTreeNode {
  index: number;
  ref?: string;
  className?: string;
  text?: string;
  contentDescription?: string;
  hintText?: string;
  isShowingHintText?: boolean;
  resourceId?: string;
  bounds: PhoneControlBounds;
  center: PhoneControlPoint;
  clickable: boolean;
  longClickable?: boolean;
  editable: boolean;
  scrollable: boolean;
  enabled?: boolean;
  checked?: boolean;
  focused?: boolean;
  searchAction?: boolean;
}

export interface PhoneControlObservation {
  displayId: number;
  /** Dimensions and node bounds use display pixels. A screenshot can be smaller. */
  width: number;
  height: number;
  touchSlopPx?: number;
  packageName?: string;
  activityName?: string;
  appLabel?: string;
  uiTree: PhoneControlUiTreeNode[];
  /** A blocked window must omit its UI content and screenshot. */
  blockedReason?: PhoneControlBlockedReason;
  hasPasswordField?: boolean;
  keyboardVisible?: boolean;
  screenshotBase64?: string;
  /** Row-major 16×16 mean luma, two lowercase hex digits per cell, before JPEG encoding. */
  visualGrid?: string;
  mimeType?: 'image/jpeg' | 'image/png';
  capturedAt: number;
}

export type PhoneControlKeyName =
  | 'back'
  | 'home'
  | 'enter'
  | 'search'
  | 'del'
  | 'forward_del'
  | 'tab'
  | 'escape'
  | 'dpad_up'
  | 'dpad_down'
  | 'dpad_left'
  | 'dpad_right'
  | 'dpad_center';

type PhoneControlAction =
  | {
      type: 'tap' | 'double_tap' | 'long_press';
      x: number;
      y: number;
      durationMs?: number;
      coordSpace?: 'display' | 'normalized';
    }
  | {
      type: 'tap_ref';
      ref: string;
      refAction?: 'click' | 'long_click' | 'scroll_forward' | 'scroll_backward';
    }
  | {
      type: 'swipe';
      from: PhoneControlPoint;
      to: PhoneControlPoint;
      durationMs?: number;
      coordSpace?: 'display' | 'normalized';
    }
  | { type: 'input_text'; text: string }
  | { type: 'clear_text' }
  | { type: 'press_key'; key: PhoneControlKeyName }
  | { type: 'launch_app'; packageName: string }
  | { type: 'wait'; durationMs: number }
  | { type: 'back' | 'home' | 'recents' };

export type PhoneControlActionRequest = PhoneControlAction & {
  displayId?: number;
  /** If provided, the current window must belong to this package before input is dispatched. */
  expectedPackageName?: string;
  expectedActivityName?: string;
  requireSearchAction?: boolean;
  requireKeyboardVisible?: boolean;
  /** One-time approval nonce. Native validates the current target and consumes it before dispatch. */
  confirmationToken?: string;
  expectedTargetBounds?: PhoneControlBounds;
  /** A swipe may end on a different control than the one where it starts. */
  expectedSwipeEndBounds?: PhoneControlBounds;
};

export interface PhoneControlActionResult {
  ok: boolean;
  message?: string;
}

export type PhoneControlTransactionContext = {
  summary: string;
  amounts: string[];
  details: string[];
};

export interface PhoneControlPendingConfirmation {
  id: string;
  actionKind: PhoneControlSensitiveActionKind;
  riskLevel: ActionRiskLevel;
  isPayment: boolean;
  allowTaskWide: boolean;
  title: string;
  summary: string;
  appLabel?: string;
  packageName?: string;
  targetDescription?: string;
  transactionContext?: PhoneControlTransactionContext;
  transactionSummary?: string;
  /** Bound to this approval, never filled from a previous preview. */
  screenshotBase64?: string;
  targetPoint?: PhoneControlPoint & { displayWidth: number; displayHeight: number };
  /** Swipe destination in the same display pixels as targetPoint. */
  targetEndPoint?: PhoneControlPoint;
  createdAt: number;
}

export interface PhoneControlTaskStep {
  stepIndex: number;
  action: PhoneControlAction['type'];
  detail?: string;
  failed?: boolean;
  timestamp: number;
}

export interface PhoneControlPairingOptions {
  /** The six-digit code entered by the device owner. Preserve leading zeros. */
  pairingCode?: string;
  pairingPort?: number;
  connectPort?: number;
  resetPairing?: boolean;
}

export type PhoneControlPairingPhase =
  | 'idle'
  | 'searching'
  | 'code_ready'
  | 'pairing'
  | 'connecting'
  | 'connected'
  | 'cancelled'
  | 'error'
  | 'failed';

export interface PhoneControlPairingStatus {
  phase: PhoneControlPairingPhase;
  message?: string;
  pairingPort?: number;
  updatedAt: number;
}

export interface PhoneControlPairingResult {
  ok: boolean;
  paired: boolean;
  connected: boolean;
  method?: 'auto_dialog' | 'manual_code' | 'existing_shell';
  message?: string;
}

export interface PhoneControlShellGrantResult {
  ok: boolean;
  accessibilityGranted: boolean;
  batteryWhitelisted: boolean;
  writeSecureSettingsGranted?: boolean;
  message?: string;
}

export interface PhoneControlState {
  pairingStatus?: PhoneControlPairingStatus | null;
  status: PhoneControlTaskStatus;
  mode: PhoneControlMode;
  taskId: string | null;
  conversationId: string | null;
  goal: string | null;
  targetPackageName: string | null;
  targetAppLabel: string | null;
  displayId: number | null;
  stepCount: number;
  maxSteps: number | null;
  currentActionLabel: string | null;
  recentSteps: readonly PhoneControlTaskStep[];
  latestScreenshotBase64: string | null;
  latestScreenshotUpdatedAt: number | null;
  manualControl?: boolean;
  handedOffToMain?: boolean;
  audioMuted?: boolean;
  previewRedacted?: boolean;
  completedAt?: number | null;
  pauseReason: PhoneControlTakeoverReason | null;
  pauseDetail: PhoneControlPauseDetail | null;
  pendingConfirmation: PhoneControlPendingConfirmation | null;
  pipState: PhoneControlPipState;
  capsuleState: PhoneControlCapsuleState;
  voiceResult?: { summary: string; agentId: string } | null;
  operatorPhase?: 'thinking' | 'searching' | 'running';
  errorMessage: string | null;
  lastSelfCheck: PhoneControlSelfCheck | null;
}

export interface PhoneCompanionContext {
  agentId: string;
  conversationId?: string;
  avatar: string | null;
  dark: boolean;
  model: string | null;
  labels: {
    prompt: string;
    unavailable: string;
    missingApp: string;
    missingModel: string;
    failed: string;
    speech: SpeakSystemLabels;
  };
}

export interface PhoneControlModule {
  setCompanionContext(context: PhoneCompanionContext | null): void;
  getSnapshot(): PhoneControlState;
  subscribe(listener: () => void): () => void;
  subscribeOpenConversation(
    listener: (conversationId: string, draftAgentId?: string) => void,
  ): () => void;
  reconnectHelper(): Promise<boolean>;
  repairAccessibility?(): Promise<boolean>;
  setBootRestoreEnabled?(enabled: boolean): Promise<void>;
  runSelfCheck(): Promise<PhoneControlSelfCheck>;
  listInstalledApps(): Promise<PhoneControlAppInfo[]>;
  openAccessibilitySettings(): Promise<boolean>;
  openOverlaySettings(): Promise<boolean>;
  openWirelessDebuggingSettings(): Promise<boolean>;
  getHelperLaunchCommand(): Promise<string | null>;
  openAppDetailsSettings(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  openOemBackgroundSettings(): Promise<boolean>;
  openOemDeveloperSecuritySettings(): Promise<boolean>;
  pairAndConnectWirelessShell(
    options?: PhoneControlPairingOptions,
  ): Promise<PhoneControlPairingResult>;
  grantRecommendedPermissions(): Promise<PhoneControlShellGrantResult>;
  startGuidedPairing?(): Promise<boolean>;
  stopGuidedPairing?(): Promise<void>;
  pauseTask(): Promise<void>;
  resumeTask(): Promise<boolean>;
  resumeOnMainScreen(): Promise<boolean>;
  stopTask(): Promise<void>;
  setPipState(state: PhoneControlPipState): void;
  beginManualControl?(): Promise<boolean>;
  endManualControl?(options?: { resume?: boolean }): Promise<void>;
  toggleAudioMute?(): Promise<boolean>;
  sendVirtualBackKey?(): Promise<boolean>;
  respondToConfirmation(id: string, choice: ActionApprovalChoice | boolean): Promise<void>;
  bringTargetAppToForeground(): Promise<boolean>;
}
