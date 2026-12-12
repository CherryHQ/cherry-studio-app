import type { PhoneControlMode, PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';

export const PHONE_CONTROL_READINESS_KEYS = {
  off: 'phoneControl.readiness.off',
  setup: 'phoneControl.readiness.setup',
  foreground: 'phoneControl.readiness.foreground',
  background: 'phoneControl.readiness.background',
} as const;

export function isHelperConnected(check: PhoneControlSelfCheck | null) {
  return check?.helperConnected === true && check.helperStatus === 'connected';
}

export function needsOemSecurityGuidance(check: PhoneControlSelfCheck | null) {
  // Older native modules clear the hint after pairing, even when the vendor still blocks input.
  return (
    check?.needsOemShellSecuritySetting === true ||
    check?.oemFamily === 'xiaomi' ||
    check?.oemFamily === 'oppo'
  );
}

export function getPhoneControlReadiness(
  enabled: boolean,
  mode: PhoneControlMode,
  floatingCapsule: boolean,
  check: PhoneControlSelfCheck | null,
): keyof typeof PHONE_CONTROL_READINESS_KEYS {
  if (!enabled) return 'off';
  if (!check?.platformSupported || (floatingCapsule && !check.overlayPermissionGranted)) {
    return 'setup';
  }
  if (mode === 'virtual_display') {
    return check.canCreateVirtualDisplay && isHelperConnected(check) ? 'background' : 'setup';
  }
  return check.accessibilityEnabled && check.canDispatchTouch ? 'foreground' : 'setup';
}
