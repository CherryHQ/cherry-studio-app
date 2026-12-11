import type { PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';

import { getPhoneControlReadiness } from '../phoneControlReadiness';

const ready: PhoneControlSelfCheck = {
  platformSupported: true,
  androidApiLevel: 34,
  manufacturer: null,
  model: null,
  oemFamily: 'other',
  accessibilityEnabled: true,
  overlayPermissionGranted: true,
  batteryOptimizationIgnored: false,
  supportsRestrictedSettingsUnlock: true,
  wirelessDebuggingSettingsAvailable: true,
  helperConnected: true,
  helperStatus: 'connected',
  canCreateVirtualDisplay: true,
  canCaptureScreen: true,
  canDispatchTouch: true,
  supportsIndependentFocus: null,
  supportsImeIsolation: null,
  needsXiaomiSecuritySetting: false,
  needsOemShellSecuritySetting: false,
  recommendedMode: 'foreground_accessibility',
  issues: [],
  checkedAt: 1,
};

test('readiness reports the selected mode from permissions and capability checks', () => {
  expect(getPhoneControlReadiness(false, 'virtual_display', true, ready)).toBe('off');
  expect(getPhoneControlReadiness(true, 'foreground_accessibility', true, null)).toBe('setup');
  const noOverlay = { ...ready, overlayPermissionGranted: false };
  expect(getPhoneControlReadiness(true, 'foreground_accessibility', true, noOverlay)).toBe('setup');
  expect(getPhoneControlReadiness(true, 'foreground_accessibility', false, noOverlay)).toBe(
    'foreground',
  );
  expect(getPhoneControlReadiness(true, 'virtual_display', true, ready)).toBe('background');
  expect(
    getPhoneControlReadiness(true, 'virtual_display', true, {
      ...ready,
      helperConnected: false,
      helperStatus: 'disconnected',
    }),
  ).toBe('setup');
});
