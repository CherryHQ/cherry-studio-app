import type { PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';

import { getPhoneControlReadiness, needsOemSecurityGuidance } from '../phoneControlReadiness';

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
  recommendedMode: 'virtual_display',
  issues: [],
  checkedAt: 1,
};

describe.each(['virtual_display', 'foreground_accessibility'] as const)('%s', (mode) => {
  test('switching off takes precedence over missing capabilities', () => {
    expect(getPhoneControlReadiness(false, mode, true, null)).toBe('off');
    expect(getPhoneControlReadiness(false, mode, false, ready)).toBe('off');
  });

  test('requires a supported platform and a completed self-check', () => {
    expect(getPhoneControlReadiness(true, mode, false, null)).toBe('setup');
    expect(
      getPhoneControlReadiness(true, mode, false, { ...ready, platformSupported: false }),
    ).toBe('setup');
  });

  test('requires accessibility even with a connected helper', () => {
    expect(
      getPhoneControlReadiness(true, mode, false, {
        ...ready,
        accessibilityEnabled: false,
        canCaptureScreen: false,
        recommendedMode: 'foreground_accessibility',
      }),
    ).toBe('setup');
  });

  test('overlay permission is required only when the capsule is enabled', () => {
    const check = { ...ready, overlayPermissionGranted: false };
    expect(getPhoneControlReadiness(true, mode, true, check)).toBe('setup');
    expect(getPhoneControlReadiness(true, mode, false, check)).toBe(
      mode === 'virtual_display' ? 'background' : 'foreground',
    );
  });
});

test('an accessible display can use the helper for touch input', () => {
  const check = { ...ready, canDispatchTouch: false };
  expect(getPhoneControlReadiness(true, 'virtual_display', true, check)).toBe('background');
  expect(
    getPhoneControlReadiness(true, 'virtual_display', true, {
      ...check,
      canCreateVirtualDisplay: false,
    }),
  ).toBe('setup');
});

test.each(['disconnected', 'unavailable'] as const)(
  'background setup is incomplete when the helper is %s',
  (helperStatus) => {
    expect(
      getPhoneControlReadiness(true, 'virtual_display', true, { ...ready, helperStatus }),
    ).toBe('setup');
  },
);

test('a stale connected label cannot make a disconnected helper ready', () => {
  expect(
    getPhoneControlReadiness(true, 'virtual_display', false, { ...ready, helperConnected: false }),
  ).toBe('setup');
});

test.each(['xiaomi', 'oppo'] as const)(
  'keeps %s guidance available with a connected helper',
  (oemFamily) => {
    const check = { ...ready, oemFamily };
    expect(needsOemSecurityGuidance(check)).toBe(true);
    expect(getPhoneControlReadiness(true, 'virtual_display', true, check)).toBe('background');
  },
);

test('does not show vendor security instructions on other phones', () => {
  expect(needsOemSecurityGuidance(ready)).toBe(false);
  expect(needsOemSecurityGuidance(null)).toBe(false);
});

test('on-screen tasks require accessibility and touch, independently of background pairing', () => {
  const check = {
    ...ready,
    helperConnected: false,
    helperStatus: 'disconnected' as const,
    canCreateVirtualDisplay: false,
  };
  expect(getPhoneControlReadiness(true, 'foreground_accessibility', true, check)).toBe(
    'foreground',
  );
  expect(
    getPhoneControlReadiness(true, 'foreground_accessibility', true, {
      ...check,
      accessibilityEnabled: false,
    }),
  ).toBe('setup');
  expect(
    getPhoneControlReadiness(true, 'foreground_accessibility', true, {
      ...check,
      canDispatchTouch: false,
    }),
  ).toBe('setup');
});
