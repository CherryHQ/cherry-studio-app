import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getPhoneControl, isPhoneControlAvailable, type PhoneControlNativeModule } from '..';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { androidPhoneControl: true } } },
}));

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  Constants.expoConfig!.extra!.androidPhoneControl = true;
  jest.mocked(requireOptionalNativeModule).mockReset();
});
afterEach(() => jest.restoreAllMocks());

const android = join(__dirname, '../android/src/main');
const manifest = readFileSync(join(android, 'AndroidManifest.xml'), 'utf8');
const config = readFileSync(
  join(android, 'res/xml/phone_control_accessibility_service.xml'),
  'utf8',
);
const kotlin = join(android, 'java/expo/modules/phonecontrol');
const bridge = readFileSync(join(kotlin, 'PhoneControlModule.kt'), 'utf8');
const oemSetup = readFileSync(join(kotlin, 'AndroidOemSetup.kt'), 'utf8');
const virtualDisplay = readFileSync(join(kotlin, 'VirtualDisplayShellBridge.kt'), 'utf8');
const service = readFileSync(join(kotlin, 'PhoneControlAccessibilityService.kt'), 'utf8');

test('declares the Android capabilities and binds the configured accessibility service', () => {
  const permissions = [
    ...manifest.matchAll(/<uses-permission\b[^>]*android:name="android\.permission\.([^"]+)"/g),
  ].map(([, name]) => name);
  expect(permissions).toEqual(
    expect.arrayContaining([
      'SYSTEM_ALERT_WINDOW',
      'QUERY_ALL_PACKAGES',
      'FOREGROUND_SERVICE',
      'INTERNET',
      'WAKE_LOCK',
      'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    ]),
  );
  const declaration = manifest.match(/<service\b[^>]*>[\s\S]*?<\/service>/)?.[0];
  expect(declaration).toContain('android:name=".PhoneControlAccessibilityService"');
  expect(declaration).toContain(
    'android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"',
  );
  expect(declaration).toContain('android:exported="true"');
  expect(declaration).toMatch(
    /<action\b[^>]*android:name="android\.accessibilityservice\.AccessibilityService"/,
  );
  expect(declaration).toMatch(
    /<meta-data\b[^>]*android:name="android\.accessibilityservice"[^>]*android:resource="@xml\/phone_control_accessibility_service"/,
  );
  expect(service).toMatch(/class PhoneControlAccessibilityService\s*:\s*AccessibilityService\(/);
  expect(config).toContain('android:canRetrieveWindowContent="true"');
  expect(config).toContain('android:canPerformGestures="true"');
  expect(config).toContain('android:canTakeScreenshot="true"');
  expect(config).toContain('flagReportViewIds');
  expect(config).toContain('typeTouchInteractionStart');
});

test('keeps touch exploration disabled in XML and all phone-control Kotlin sources', () => {
  const touchExploration = /flagRequestTouchExplorationMode|FLAG_REQUEST_TOUCH_EXPLORATION_MODE/;
  expect(manifest).not.toMatch(touchExploration);
  expect(config).not.toMatch(touchExploration);
  const sourceFiles = readdirSync(kotlin, { recursive: true, encoding: 'utf8' }).filter((name) =>
    name.endsWith('.kt'),
  );
  expect(sourceFiles).toContain('PhoneControlAccessibilityService.kt');
  for (const name of sourceFiles) {
    expect({
      name,
      requestsTouchExploration: touchExploration.test(readFileSync(join(kotlin, name), 'utf8')),
    }).toEqual({ name, requestsTouchExploration: false });
  }
});

// Methods implemented by the current Kotlin bridge. Phase B adds the two methods below.
const methods = [
  'getSelfCheck',
  'listInstalledApps',
  'launchApp',
  'captureState',
  'performAction',
  'createVirtualDisplay',
  'destroyVirtualDisplay',
  'getVirtualDisplayStatus',
  'pairAndConnectWirelessShell',
  'startPairingCodeWatch',
  'stopPairingCodeWatch',
  'updateCapsule',
  'hideCapsule',
  'openAccessibilitySettings',
  'openOverlaySettings',
  'openWirelessDebuggingSettings',
  'openXiaomiAutostartSettings',
  'openXiaomiSecuritySettings',
  'openAppDetailsSettings',
  'openBatteryOptimizationSettings',
  'openOemBackgroundSettings',
  'openOemDeveloperSecuritySettings',
  'bringAppToForeground',
] as const satisfies readonly Exclude<keyof PhoneControlNativeModule, 'addListener'>[];

test('registers the methods and event names used by the JavaScript bridge', () => {
  expect(bridge).toMatch(/Name\("PhoneControl"\)/);
  const registered = [...bridge.matchAll(/\b(?:Async)?Function\("([^"]+)"\)/g)].map(
    ([, name]) => name,
  );
  expect(registered).toEqual(expect.arrayContaining(methods));
  const events = bridge.match(/\bEvents\(([\s\S]*?)\)/)?.[1];
  expect(events?.match(/"[^"]+"/g)?.map((name) => name.slice(1, -1))).toEqual(
    expect.arrayContaining([
      'onPhoneControlCapsuleAction',
      'onUserTouchInterrupt',
      'onWindowStateEvent',
      'onPairingCodeDetected',
    ]),
  );
  expect(service).toMatch(/emit\("onUserTouchInterrupt"/);
  expect(service).toMatch(/emit\("onWindowStateEvent"/);
  expect(bridge).toMatch(/sendEvent\("onPhoneControlCapsuleAction"/);
  expect(bridge).toMatch(/sendEvent\("onPairingCodeDetected"/);
});

test('lists distinct launchable apps and filters protected packages before producing app records', () => {
  const listing = bridge.match(/private fun listInstalledApps\(\)[\s\S]*?(?=\n  private )/)?.[0];
  expect(listing).toMatch(
    /Intent\(Intent\.ACTION_MAIN\)\.addCategory\(Intent\.CATEGORY_LAUNCHER\)/,
  );
  expect(listing).toMatch(
    /queryIntentActivities\(launcher, 0\)[\s\S]*?distinctBy\s*\{ it\.packageName \}[\s\S]*?filterNot\s*\{ isProtectedPhoneControlPackage\(it\.packageName\) \}[\s\S]*?mapOf\(/,
  );
  expect(listing).toMatch(/"packageName" to application\.packageName/);
  expect(listing).toMatch(/"label" to application\.loadLabel/);
  expect(listing).toMatch(/"isSystemApp" to/);
  expect(service).toMatch(
    /isProtectedPhoneControlPackage\(packageName: String\): Boolean = packageName in PROTECTED_PACKAGES/,
  );
  const protectedPackages = service.match(/PROTECTED_PACKAGES = setOf\(([\s\S]*?)\)/)?.[1];
  expect(protectedPackages).toContain('"com.android.settings"');
  expect(protectedPackages).toContain('"com.android.systemui"');
  expect(protectedPackages).toContain('"com.android.permissioncontroller"');
});

test('detects each OEM family and falls back to accessible Android settings', () => {
  const detection = oemSetup.match(/fun detectOemFamily\(\)[\s\S]*/)?.[0] ?? '';
  expect(detection).toContain('listOf(Build.MANUFACTURER, Build.BRAND)');
  expect(detection).toMatch(/"xiaomi", "redmi", "poco" -> "xiaomi"/);
  expect(detection).toMatch(/"oppo", "oneplus", "realme" -> "oppo"/);
  expect(detection).toMatch(/"vivo", "iqoo" -> "vivo"/);
  expect(detection).toMatch(/"samsung" -> "samsung"/);
  expect(detection).toMatch(/"huawei", "honor" -> "huawei"/);
  expect(detection).toMatch(/"google" -> "google"/);
  expect(detection).toMatch(/\?: "other"/);
  expect(oemSetup).toMatch(/supportsRestrictedSettingsUnlock\(\).*SDK_INT >= 33/);
  expect(oemSetup).toMatch(
    /fun openBatteryOptimization\(\)[\s\S]*?ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS[\s\S]*?ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS\)\) \|\| openAppDetails\(\)/,
  );
  expect(oemSetup).toMatch(/open\(\*backgroundSettings\(\)\) \|\| openBatteryOptimization\(\)/);
  expect(oemSetup).toMatch(
    /fun openWirelessDebugging\(\)[\s\S]*?Intent\(WIFI_DEBUGGING_SETTINGS\),\s*Intent\(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS\),\s*Intent\(Settings.ACTION_SETTINGS\)/,
  );
  expect(oemSetup).toMatch(
    /fun openOemDeveloperSecuritySettings\(\)[\s\S]*?ACTION_APPLICATION_DEVELOPMENT_SETTINGS\)\) \|\| openAppDetails\(\)/,
  );
  expect(oemSetup).toMatch(
    /resolveActivity\(intent, PackageManager.MATCH_DEFAULT_ONLY\) == null\) continue/,
  );
  expect(oemSetup).toContain('catch (_: SecurityException)');
  expect(oemSetup).toContain('catch (_: ActivityNotFoundException)');
});

test('supports Android 12 virtual displays and attempts trusted focus flags on Android 14+', () => {
  expect(virtualDisplay).toMatch(
    /val supportsVirtualDisplay: Boolean\s+get\(\) = Build.VERSION.SDK_INT >= 31/,
  );
  expect(virtualDisplay).toMatch(
    /val trustedDisplay = if \(Build.VERSION.SDK_INT >= 34\) \{[\s\S]*?val trustedFlags = baseFlags or VIRTUAL_DISPLAY_FLAG_TRUSTED or\s+VIRTUAL_DISPLAY_FLAG_OWN_FOCUS/,
  );
  expect(virtualDisplay).toMatch(
    /val display = trustedDisplay \?: displayManager\.createVirtualDisplay\([\s\S]*?target\.surface, baseFlags/,
  );
});

test('accepts explicit loopback ports and can recover from rejected pairing authorization', () => {
  expect(bridge).toContain('requestedPairingPort = requestedPort(options["pairingPort"])');
  expect(bridge).toContain('requestedConnectPort = requestedPort(options["connectPort"])');
  expect(bridge).toContain('resetPairing = options["resetPairing"] == true');
  expect(virtualDisplay).toMatch(
    /discoverLocalPort\(PAIRING_SERVICE, [\d_]+, requestedPairingPort\) \?: requestedPairingPort/,
  );
  expect(virtualDisplay).toContain('it.pair(LOOPBACK, port, code)');
  expect(virtualDisplay).toMatch(/requestedConnectPort \?: discoverLocalPort\(CONNECT_SERVICE/);
  expect(virtualDisplay).toContain('client.connect(LOOPBACK, port)');
  expect(virtualDisplay).toContain('if (resetPairing && !clearPairing())');
  expect(virtualDisplay).toMatch(
    /fun clearPairing\(\)[\s\S]*?disconnect\(\)[\s\S]*?remove\("paired"\)\.remove\("lastConnectPort"\)[\s\S]*?KeyStore\.getInstance\("AndroidKeyStore"\)[^\n]*?\.deleteEntry\(KEY_ALIAS\)/,
  );
  expect(virtualDisplay).toMatch(
    /ShellConnection\.UNAUTHORIZED -> \{[\s\S]*?putBoolean\("paired", false\)[\s\S]*?"pairing_unauthorized"/,
  );
});

test('rejects blank display frames and omits screenshots when a password field is present', () => {
  expect(virtualDisplay).toContain(
    'if (isBlankFrame(bitmap)) null else encodePhoneControlJpeg(bitmap)',
  );
  const capture = bridge.match(/private suspend fun capture\([\s\S]*?(?=\n  private )/)?.[0];
  expect(capture).toContain('if (includeScreenshot && !screen.hasPasswordField)');
  expect(capture).toContain('put("hasPasswordField", screen.hasPasswordField)');
});

test.each([
  ['sendTap', 'tap'],
  ['sendSwipe', 'swipe'],
  ['sendHome', 'keyevent KEYCODE_HOME'],
] as const)('%s sends shell input only to the owned secondary display', (method, command) => {
  const action = virtualDisplay.split(`suspend fun ${method}(`)[1]?.split('\n  }')[0];
  expect(action).toContain('requestedDisplay != displayId');
  expect(action).toContain(`input -d $requestedDisplay ${command}`);
  expect(bridge).toMatch(new RegExp(`\\b${method}\\(`));
});

test('returns a stable inert bridge when the Expo native module is unavailable', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  const fallback = getPhoneControl();
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('PhoneControl');
  expect(getPhoneControl()).toBe(fallback);
  expect(isPhoneControlAvailable()).toBe(false);
  for (const method of methods) expect(fallback[method]).toEqual(expect.any(Function));

  await expect(fallback.getSelfCheck()).resolves.toMatchObject({
    platformSupported: false,
    oemFamily: 'other',
    accessibilityEnabled: false,
    overlayPermissionGranted: false,
    batteryOptimizationIgnored: false,
    supportsRestrictedSettingsUnlock: false,
    wirelessDebuggingSettingsAvailable: false,
    helperConnected: false,
    helperStatus: 'unavailable',
    supportsIndependentFocus: null,
    supportsImeIsolation: null,
    canCaptureScreen: false,
    canDispatchTouch: false,
    needsOemShellSecuritySetting: false,
    recommendedMode: 'foreground_accessibility',
    issues: ['platform_unsupported'],
  });
  await expect(fallback.listInstalledApps()).resolves.toEqual([]);
  await expect(fallback.captureState(0, true)).resolves.toBeNull();
  await expect(fallback.performAction({ type: 'home' })).resolves.toEqual({
    ok: false,
    message: 'platform_unsupported',
  });
  await expect(fallback.createVirtualDisplay({})).resolves.toEqual({
    displayId: null,
    independentFocusSupported: false,
    imeIsolationSupported: false,
  });
  await expect(fallback.pairAndConnectWirelessShell({})).resolves.toEqual({
    ok: false,
    paired: false,
    connected: false,
    message: 'platform_unsupported',
  });
  await expect(fallback.updateCapsule({ state: 'pill' })).resolves.toBe(false);
  await expect(fallback.openAccessibilitySettings()).resolves.toBe(false);
  await expect(fallback.openAppDetailsSettings()).resolves.toBe(false);
  await expect(fallback.openBatteryOptimizationSettings()).resolves.toBe(false);
  await expect(fallback.openOemBackgroundSettings()).resolves.toBe(false);
  await expect(fallback.openOemDeveloperSecuritySettings()).resolves.toBe(false);
  await expect(fallback.bringCherryToForeground()).resolves.toBe(false);
  await expect(fallback.getHelperLaunchCommand()).resolves.toBeNull();
  const listener = jest.fn();
  fallback.addListener('onUserTouchInterrupt', listener).remove();
  expect(listener).not.toHaveBeenCalled();
});

test.each([
  ['android', true, true],
  ['android', false, false],
  ['android', 'true', false],
  ['ios', true, false],
  ['web', true, false],
] as const)(
  'uses the native bridge only for an enabled Android APK (%s, %s)',
  (os, flag, expected) => {
    jest.replaceProperty(Platform, 'OS', os);
    Constants.expoConfig!.extra!.androidPhoneControl = flag;
    const native = { getSelfCheck: jest.fn() };
    jest.mocked(requireOptionalNativeModule).mockReturnValue(native);
    expect(isPhoneControlAvailable()).toBe(expected);
    if (expected) expect(getPhoneControl()).toBe(native);
    else expect(requireOptionalNativeModule).not.toHaveBeenCalled();
  },
);
