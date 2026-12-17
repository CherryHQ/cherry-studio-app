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

const androidRoot = join(__dirname, '../android');
const android = join(androidRoot, 'src/main');
const gradle = readFileSync(join(androidRoot, 'build.gradle'), 'utf8');
const proguard = readFileSync(join(androidRoot, 'proguard-rules.pro'), 'utf8');
const aidl = readFileSync(
  join(android, 'aidl/expo/modules/phonecontrol/IPhoneControlShell.aidl'),
  'utf8',
);
const manifest = readFileSync(join(android, 'AndroidManifest.xml'), 'utf8');
const config = readFileSync(
  join(android, 'res/xml/phone_control_accessibility_service.xml'),
  'utf8',
);
const kotlin = join(android, 'java/expo/modules/phonecontrol');
const kotlinSource = (name: string) => readFileSync(join(kotlin, `${name}.kt`), 'utf8');
const bridge = kotlinSource('PhoneControlModule');
const oemSetup = kotlinSource('AndroidOemSetup');
const virtualDisplay = kotlinSource('VirtualDisplayShellBridge');
const service = kotlinSource('PhoneControlAccessibilityService');
const pairingScreen = kotlinSource('PhoneControlPairingScreen');
const shell = kotlinSource('PhoneControlShellService');
const helper = kotlinSource('PhoneControlHelperProcess');
const hub = kotlinSource('HelperHub');
const provider = kotlinSource('HelperHandoffProvider');
const frames = kotlinSource('AgentDisplay');

test('declares the Android capabilities and binds the configured accessibility service', () => {
  const permissions = [
    ...manifest.matchAll(/<uses-permission\b[^>]*android:name="android\.permission\.([^"]+)"/g),
  ].map(([, name]) => name);
  expect(permissions).toEqual(
    expect.arrayContaining([
      'SYSTEM_ALERT_WINDOW',
      'FOREGROUND_SERVICE',
      'INTERNET',
      'CHANGE_WIFI_MULTICAST_STATE',
      'POST_NOTIFICATIONS',
      'WAKE_LOCK',
      'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    ]),
  );
  expect(permissions).not.toContain('QUERY_ALL_PACKAGES');
  expect(manifest).toMatch(
    /<receiver\b[^>]*android:name="\.PairingCodeReceiver"[^>]*android:exported="false"/,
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

test('declares narrow visibility for launchable apps and OEM setup', () => {
  const queries = manifest.match(/<queries>([\s\S]*?)<\/queries>/)?.[1];
  expect(queries).toMatch(
    /<intent>\s*<action android:name="android\.intent\.action\.MAIN" \/>\s*<category android:name="android\.intent\.category\.LAUNCHER" \/>\s*<\/intent>/,
  );
  for (const action of [
    'SETTINGS',
    'WIFI_DEBUGGING_SETTINGS',
    'APPLICATION_DEVELOPMENT_SETTINGS',
  ]) {
    expect(queries).toContain(`<action android:name="android.settings.${action}" />`);
  }
  const oemPackages = new Set(
    [
      ...oemSetup.matchAll(/(?:activity|samsungSleepingApps|setPackage)\("(com\.[a-zA-Z0-9_.]+)"/g),
    ].map(([, name]) => name),
  );
  expect(
    [...queries!.matchAll(/<package android:name="([^"]+)"/g)].map(([, name]) => name).sort(),
  ).toEqual([...oemPackages].sort());
});

test('gates the helper handoff on shell identity, the installed APK and a single-use nonce', () => {
  const declaration = manifest.match(/<provider\b[^>]*\/>/)?.[0];
  expect(declaration).toContain('android:name=".HelperHandoffProvider"');
  expect(declaration).toContain('android:authorities="${applicationId}.phonecontrol.handoff"');
  expect(declaration).toContain('android:exported="true"');
  expect(declaration).toContain('android:permission="android.permission.DUMP"');
  expect(provider).toContain('Binder.getCallingUid() != Process.SHELL_UID');
  expect(provider).toContain('app.applicationInfo.sourceDir');
  expect(provider).toContain('archive.signerFingerprint() != fingerprint');
  expect(hub).toMatch(/ByteArray\(32\)\.also\(random::nextBytes\)/);
  expect(hub).toMatch(
    /@Synchronized\s+fun attach[\s\S]*?pending\.remove\(nonce\)[\s\S]*?elapsedRealtime\(\) >= expires/,
  );
  expect(helper).toMatch(
    /Os\.setgid\(Process\.SHELL_UID\)[\s\S]*?Os\.setuid\(Process\.SHELL_UID\)[\s\S]*?ProcessBuilder/,
  );
  expect(helper).toContain('val nonce = readNonce()');
  expect(helper).toContain('service.watchClient(token)');
  expect(shell).toContain('token.linkToDeath(clientDeath, 0)');
  expect(shell).toMatch(
    /clientDeath = IBinder\.DeathRecipient[\s\S]*?releaseAll\(\)[\s\S]*?exitProcess\(0\)/,
  );
  expect(hub).toMatch(/binder\.linkToDeath[\s\S]*?connection\.value = null/);
});

test('ships the AIDL protocol and retains all runtime entry points under R8', () => {
  expect(gradle).toMatch(/buildFeatures\s*\{\s*aidl true/);
  expect(gradle).toContain("consumerProguardFiles 'proguard-rules.pro'");
  expect(
    aidl
      .split('interface IPhoneControlShell {')[1]
      ?.match(/[^\n{}]+;/g)
      ?.map((line) => line.trim()),
  ).toEqual([
    'int getVersion();',
    'Bundle getCapabilities();',
    'int createDisplay(in Surface surface, int width, int height, int densityDpi, boolean trusted);',
    'void destroyDisplay(int displayId);',
    'boolean launchApp(int displayId, String packageName, String componentName);',
    'boolean bringToFront(String packageName);',
    'boolean injectTap(int displayId, int x, int y);',
    'boolean injectSwipe(int displayId, int x1, int y1, int x2, int y2, int durationMs);',
    'boolean injectKey(int displayId, int keyCode);',
    'boolean setImePolicy(int displayId, int policy);',
    'boolean pokeDisplay(int displayId);',
    'Bundle grantRecommendedPermissions(String packageName, String accessibilityComponent);',
    'String topPackage(int displayId);',
    'String topActivity(int displayId);',
    'int setClipText(String text);',
    'boolean restoreClip();',
    'boolean injectCtrlKey(int displayId, int keyCode);',
    'oneway void shutdown();',
  ]);
  for (const name of [
    'IPhoneControlShell',
    'IPhoneControlShell$Stub',
    'IPhoneControlShell$Stub$Proxy',
    'HelperHandoffProvider',
    'PhoneControlModule',
    'PhoneControlAccessibilityService',
    'PairingCodeReceiver',
  ]) {
    expect(proguard).toContain(`expo.modules.phonecontrol.${name} {`);
  }
  expect(proguard).toMatch(
    /class expo\.modules\.phonecontrol\.PhoneControlHelperProcess\s*\{\s*public static void main\(java\.lang\.String\[\]\);/,
  );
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

const methods = [
  'getSelfCheck',
  'reconnectHelper',
  'listInstalledApps',
  'setBlockedPackages',
  'launchApp',
  'captureState',
  'performAction',
  'createVirtualDisplay',
  'destroyVirtualDisplay',
  'getVirtualDisplayStatus',
  'pairAndConnectWirelessShell',
  'startGuidedPairing',
  'stopGuidedPairing',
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
  'bringCherryToForeground',
  'getHelperLaunchCommand',
  'grantRecommendedPermissions',
] as const satisfies readonly NativeMethod[];

type NativeMethod = Exclude<keyof PhoneControlNativeModule, 'addListener'>;
const contractIsExhaustive: Exclude<NativeMethod, (typeof methods)[number]> extends never
  ? true
  : false = true;

test('registers the methods and event names used by the JavaScript bridge', () => {
  expect(bridge).toMatch(/Name\("PhoneControl"\)/);
  const registered = [...bridge.matchAll(/\b(?:Async)?Function\("([^"]+)"\)/g)].map(
    ([, name]) => name,
  );
  expect(contractIsExhaustive).toBe(true);
  expect(registered.sort()).toEqual([...methods].sort());
  const events = bridge.match(/\bEvents\(([\s\S]*?)\)/)?.[1];
  expect(events?.match(/"[^"]+"/g)?.map((name) => name.slice(1, -1))).toEqual(
    expect.arrayContaining([
      'onPhoneControlCapsuleAction',
      'onUserTouchInterrupt',
      'onWindowStateEvent',
      'onPairingCodeDetected',
      'onPairingStatusChanged',
    ]),
  );
  expect(service).toMatch(/emit\("onUserTouchInterrupt"/);
  expect(service).toMatch(/emit\("onWindowStateEvent"/);
  expect(bridge).toMatch(/sendEvent\("onPhoneControlCapsuleAction"/);
  expect(bridge).toMatch(/sendEvent\("onPairingCodeDetected"/);
  expect(bridge).toMatch(/sendEvent\("onPairingStatusChanged"/);
});

test('scopes direct replies to the current pairing session and releases the broadcast', () => {
  const notifier = kotlinSource('PhoneControlPairingNotifier');
  const receiver = kotlinSource('PairingCodeReceiver');
  expect(notifier).toMatch(/show\(R\.string\.phone_control_pairing_searching\)[\s\S]*?search\(\)/);
  expect(notifier).toContain('intent.data != session');
  expect(notifier).toMatch(
    /Intent\(context, PairingCodeReceiver::class.java\)[\s\S]*?putExtra\(PORT/,
  );
  expect(notifier).toContain('RemoteInput.getResultsFromIntent(intent)');
  expect(notifier).toContain('Manifest.permission.POST_NOTIFICATIONS');
  expect(notifier).toMatch(
    /postNotification\(message, alert\)\s*\} catch \(_: SecurityException\)/,
  );
  expect(notifier).toMatch(/manager.notify\(id, builder.build\(\)\)\s*readyNotification = ready/);
  expect(notifier).toMatch(
    /bridge\.pairAndConnect\(\s*code,\s*null,\s*null,\s*resetPairing = false,\s*observedPairingPorts = candidateObserved/,
  );
  expect(notifier).toContain('setAllowFreeFormInput(true)');
  expect(notifier).toContain('SEMANTIC_ACTION_REPLY');
  expect(notifier).toMatch(
    /fun stop\([\s\S]*?pairingWindowListener = null[\s\S]*?discovery\?\.cancel\(\)[\s\S]*?manager\.cancel\(READY_ID\)/,
  );
  expect(notifier).toMatch(
    /isSettingsInForeground\(\) == true[\s\S]*?accessibility\.returnToCherry\(\)/,
  );
  expect(pairingScreen).toContain('codes.singleOrNull()');
  expect(pairingScreen).toContain('ports.singleOrNull()');
  expect(pairingScreen).not.toMatch(/\bLog\./);
  expect(config).toContain('typeWindowContentChanged');
  expect(service).toMatch(
    /pairingWindowListener[\s\S]*?TYPE_WINDOW_CONTENT_CHANGED[\s\S]*?event\.eventType == AccessibilityEvent\.TYPE_WINDOW_CONTENT_CHANGED\) return/,
  );
  expect(notifier).toContain('MAX_ALERTS = 3');
  expect(receiver).toMatch(
    /goAsync\(\)[\s\S]*?withTimeoutOrNull\(8_000\)[\s\S]*?session.submit\(intent\)[\s\S]*?finally\s*\{\s*pending.finish\(\)/,
  );
  expect(receiver).toMatch(/if \(session == null\)[\s\S]*?notifyExpiredReply\(context, intent\)/);
  const retry = notifier.split('fun notifyExpiredReply(')[1]!.split('private const val')[0]!;
  expect(retry).toContain('if (intent.action != REPLY) return');
  expect(retry).not.toMatch(/RemoteInput|pairAndConnect/);
  expect(retry).toMatch(
    /pairingRetryIntent\(context\)[\s\S]*?PendingIntent.getActivity[\s\S]*?FLAG_IMMUTABLE[\s\S]*?phone_control_pairing_retry[\s\S]*?setContentIntent\(retry\)[\s\S]*?notify\(READY_ID/,
  );
  expect(bridge).toMatch(
    /Intent.ACTION_VIEW[\s\S]*?\/tools\/phone-control\?pairing=retry[\s\S]*?setComponent\(launch.component\)/,
  );
  const keys = [
    ...new Set(
      [...notifier.matchAll(/R\.string\.(phone_control_pairing_\w+)/g)].map(([, key]) => key),
    ),
  ];
  const locales = readdirSync(join(android, 'res')).filter((name) => /^values(?:-|$)/.test(name));
  expect(locales).toHaveLength(13);
  const stringKeys = (source: string) =>
    [...source.matchAll(/<string name="([^"]+)">[^<]+<\/string>/g)].map(([, key]) => key).sort();
  const expected = stringKeys(readFileSync(join(android, 'res/values/strings.xml'), 'utf8'));
  expect(expected).toEqual(
    expect.arrayContaining(['phone_control_capsule_label', 'phone_control_pairing_retry', ...keys]),
  );
  for (const locale of locales) {
    const strings = readFileSync(join(android, 'res', locale, 'strings.xml'), 'utf8');
    expect({ locale, keys: stringKeys(strings) }).toEqual({ locale, keys: expected });
  }
});

test('publishes code readiness only after the alert posts and replaces stale discovery on restart', () => {
  const notifier = kotlinSource('PhoneControlPairingNotifier');
  const search = notifier.split('private fun search(')[1]?.split('fun submit(')[0];
  expect(search).toMatch(/delay\(AUTO_READ_GRACE_MS\)/);
  expect(search).toMatch(
    /if \(!show\(prompt, alert = true\)\) \{[^}]*status\("failed", "notifications_unavailable"\)[^}]*return@launch\s*\}\s*manager.cancel\(QUIET_ID\)\s*status\("code_ready"\)/,
  );
  expect(virtualDisplay).toMatch(
    /fun startGuidedPairing\([\s\S]*?stopGuidedPairing\([\s\S]*?PhoneControlPairingNotifier\([\s\S]*?\.start\(\)/,
  );
  expect(bridge).toMatch(
    /AsyncFunction\("openWirelessDebuggingSettings"\)[\s\S]*?prepareWirelessSettings\(\)[\s\S]*?openSetup\(AndroidOemSetup::openWirelessDebugging\)/,
  );
  expect(virtualDisplay).toContain('if (settingsOpened) startGuidedPairing()');
  expect(notifier).toMatch(/intent.action == DISMISS\) \{\s*stop\(\)/);
  expect(search).toMatch(
    /delay\(NOTIFICATION_TIMEOUT_MS\)[\s\S]*?status\("failed", "pairing_timeout"\)\s*stop\(emitIdle = false\)/,
  );
});

test('lists distinct launchable apps and filters protected packages before producing app records', () => {
  const listing = bridge.match(/private fun listInstalledApps\(\)[\s\S]*?(?=\n  private )/)?.[0];
  expect(listing).toMatch(
    /Intent\(Intent\.ACTION_MAIN\)\.addCategory\(Intent\.CATEGORY_LAUNCHER\)/,
  );
  expect(listing).toMatch(
    /queryIntentActivities\(launcher, 0\)[\s\S]*?distinctBy\s*\{ it\.packageName \}/,
  );
  expect(listing).toMatch(
    /filterNot\s*\{[\s\S]*?it\.packageName == app\.packageName[\s\S]*?isProtectedPhoneControlPackage\(it\.packageName\)/,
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

test('creates displays through the helper and gates input on the owned display', () => {
  expect(virtualDisplay).toMatch(
    /val supportsVirtualDisplay: Boolean\s+get\(\) = Build.VERSION.SDK_INT >= 31/,
  );
  expect(virtualDisplay).not.toMatch(/\.createVirtualDisplay\(/);
  expect(frames).toContain('owner.createDisplay(reader.surface, width, height, dpi, trusted)');
  expect(shell).toContain('Binder.getCallingUid() != allowedUid');
  expect(shell).toMatch(
    /if \(trusted && Build.VERSION.SDK_INT >= 34\)[\s\S]*?VIRTUAL_DISPLAY_FLAG_OWN_FOCUS/,
  );
  expect(shell).toContain('trustedDisplay ?: create(baseFlags)');
  expect(shell).toMatch(/putBoolean\("independentFocus"[\s\S]*?DISPLAY_FLAG_OWN_FOCUS/);
  expect(shell).toContain('applyImePolicy(displayId, DISPLAY_IME_POLICY_HIDE)');
  for (const method of ['injectTap', 'injectSwipe', 'injectKey']) {
    expect(shell.split(`override fun ${method}(`)[1]?.split('override fun')[0]).toContain(
      'owned(displayId)',
    );
  }
  expect(shell).toContain('val display = displays[displayId] ?: return@synchronized false');
  expect(shell).toContain('"/system/bin/input", "-d", displayId.toString()');
});

test('reports helper connectivity and actual display capabilities independently of ADB', () => {
  const check = bridge.split('private suspend fun selfCheck()')[1]?.split('private fun')[0];
  expect(check).toContain('bridge?.helperCapabilities()');
  expect(check).toContain('"helperConnected" to helperConnected');
  expect(check).toContain('"helperStatus" to when');
  // The setup UI must remain reachable before the first helper handoff.
  expect(check).toContain('"canCreateVirtualDisplay" to displaySupported');
  expect(check).toContain('"supportsIndependentFocus" to independentFocus');
  expect(check).toContain('"supportsImeIsolation" to imeIsolation');
  expect(check).toContain('"canCaptureScreen" to (canCapture || (displayReady && accessibility))');
  expect(check).toContain('"canDispatchTouch" to (canDispatch || displayReady)');
  expect(check).toContain(
    '"recommendedMode" to if (displayReady && accessibility) "virtual_display"',
  );
  expect(check).not.toMatch(/"wirelessShellConnected"|"independentFocusSupported" to/);
});

test('keeps unverified display capabilities unknown and OEM guidance available after pairing', () => {
  const check = bridge.split('private suspend fun selfCheck()')[1]?.split('private fun')[0];
  for (const key of ['supportsTrustedDisplay', 'supportsImeIsolation']) {
    expect(check).toContain('getBoolean("' + key + '", true) == false');
  }
  expect(check).not.toContain('!displaySupported || helper');
  expect(check).toContain('active && helper?.containsKey("independentFocus")');
  expect(check).toContain('active && helper?.containsKey("imeIsolation")');
  expect(oemSetup).toMatch(
    /fun needsOemShellSecuritySetting\(\): Boolean =\s*oemFamily in setOf\("xiaomi", "oppo"\)/,
  );
  expect(check).toContain('setup?.needsOemShellSecuritySetting()');
});

test('discovers only on-device ADB endpoints and probes the TLS greeting before connecting', () => {
  expect(virtualDisplay).toContain('nsd.registerServiceInfoCallback');
  expect(virtualDisplay).toContain('nsd.unregisterServiceInfoCallback');
  expect(virtualDisplay).toContain('nsd.resolveService(');
  expect(virtualDisplay).toContain('it.isLoopbackAddress || it in addresses');
  expect(virtualDisplay).toMatch(
    /getInt\("lastConnectPort"[\s\S]*?LocalAdbPortProbe\.findConnectPort\([\s\S]*?discoverLocalPorts\(CONNECT_SERVICE,[\s\S]*?LocalAdbPortProbe\.scanLocalConnectPorts\(/,
  );
  const probe = kotlinSource('LocalAdbPortProbe');
  expect(probe).not.toContain('/proc/net/tcp');
  expect(probe).toContain('android.os.SystemProperties');
  expect(probe).toContain('"/system/bin/getprop", "service.adb.tls.port"');
  expect(probe).toMatch(/publishedPort\(\)\?\.takeIf \{ it !in excluded && offersAdbTls\(it\)/);
  expect(probe).toContain('fun scanLocalConnectPorts(');
  expect(probe).toContain('NetworkCapabilities.TRANSPORT_WIFI');
  expect(probe).toContain('NetworkInterface.getNetworkInterfaces()');
  expect(probe).toMatch(/if \(parsed\.isLoopbackAddress\) return parsed/);
  const discovery = virtualDisplay.split('private suspend fun discoverLocalPorts(')[1]!;
  expect(discovery).toMatch(
    /requestedPort != null\) return listOf\(requestedPort\)[\s\S]*?discoveryLock\.withLock[\s\S]*?createMulticastLock[\s\S]*?try \{[\s\S]*?multicastLock\?\.acquire\(\)[\s\S]*?nsd.discoverServices[\s\S]*?finally \{[\s\S]*?multicastLock.release\(\)/,
  );
  expect(probe).toContain('SocketChannel.open()');
  expect(probe.match(/InetSocketAddress\(([^,]+),/g)).toEqual([
    'InetSocketAddress(address,',
    'InetSocketAddress(address,',
  ]);
  expect(probe).toContain('reply.getInt(0) == stls');
  expect(probe).toContain('reply.getInt(20) == stls.inv()');
});

test('settles local discovery, drops lost services and tries other ports before revoking pairing', () => {
  const discovery = virtualDisplay.split('private suspend fun discoverLocalPorts(')[1];
  expect(discovery).toContain('DISCOVERY_SETTLE_MS');
  expect(discovery).toMatch(
    /onServiceLost\(service: NsdServiceInfo\)[\s\S]*?resolved.remove\(key\)/,
  );
  expect(discovery).toContain('resolved.values.reversed().distinct()');
  expect(virtualDisplay).toMatch(/fun pairPort\([\s\S]*?client\.pair\(LOOPBACK, port, code\)/);
  expect(virtualDisplay).toMatch(/for \(port in ports\)[\s\S]*?pairPort\(port, code\)/);
  expect(virtualDisplay).toContain('HELPER_HANDOFF_TIMEOUT_MS = 15_000L');
  const connect = virtualDisplay
    .split('private suspend fun connectCandidates(')[1]
    ?.split('private suspend fun')[0];
  expect(connect).toContain('delay(TLS_RETRY_DELAY_MS)');
  expect(connect).toMatch(/ShellConnection\.UNAUTHORIZED -> unauthorized = true/);
  expect(connect).toMatch(
    /scanLocalConnectPorts\([\s\S]*?if \(unauthorized\) \{[^}]*putBoolean\("paired", false\)/,
  );
  expect(connect).toContain('return ShellConnection.CONNECTED');
});

test('checks the virtual display task owner independently of the accessibility window', () => {
  expect(shell).toContain('getAllRootTaskInfosOnDisplay');
  expect(shell).toMatch(
    /displays\[displayId\][\s\S]*?rootTasksOnDisplay.invoke\(taskManager, displayId\)/,
  );
  for (const method of [
    'topPackage',
    'topActivity',
    'setClipText',
    'restoreClip',
    'injectCtrlKey',
  ]) {
    expect(shell).toContain(`override fun ${method}(`);
  }
  expect(shell).toContain('ClipDescription.EXTRA_IS_SENSITIVE');
  expect(shell).toContain('keyCode == KeyEvent.KEYCODE_A || keyCode == KeyEvent.KEYCODE_V');
  expect(shell).toContain('"-f", "0x10000000"');
  const capture = bridge.split('private suspend fun captureVirtual(')[1]?.split('@Suppress')[0];
  expect(capture).toMatch(/!hasUnlockedDevice\(\)[\s\S]*?accessibility\?\.readScreen\(id\)/);
  expect(capture).toMatch(
    /bridge.topPackage\(id\)[\s\S]*?protectedPackage\(it\)[\s\S]*?blocked\("protected_app", it\)[\s\S]*?bridge.capture\(id,/,
  );
  expect(capture).toContain('includeScreenshot && !sensitive');
  expect(capture).toContain('currentOwner != shellPackage');
  expect(bridge).toContain('if (accessibility == null)');
  expect(bridge).toContain('if (virtual) Rect(0, 0, size.x, size.y)');
  expect(bridge).toContain(
    'displayBridge?.inputTextViaClipboard(id, text, currentPackage, ::canPaste)',
  );
  expect(virtualDisplay).toMatch(
    /finally\s*\{\s*restored = withContext\(NonCancellable\)[^\n]*restoreClip\(\)/,
  );
});

test('injects display-scoped Ctrl shortcuts with modifiers and releases both keys on failure', () => {
  const shortcut = shell
    .split('override fun injectCtrlKey(')[1]
    ?.split('override fun injectTap(')[0];
  expect(shortcut).toContain('KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON');
  expect(shortcut).toContain('InputEvent::class.java.getMethod("setDisplayId", Integer.TYPE)');
  expect(shortcut).toContain('getMethod("getInstance")');
  expect(shortcut).toContain('getMethod("injectInputEvent", InputEvent::class.java, Integer.TYPE)');
  expect(shortcut).toContain('setDisplayId.invoke(it, displayId)');
  expect(shell).toContain('INJECT_INPUT_EVENT_MODE_WAIT_FOR_FINISH = 2');
  expect(shortcut).toMatch(
    /ACTION_DOWN, KeyEvent.KEYCODE_CTRL_LEFT, ctrl[\s\S]*?ACTION_DOWN, keyCode, ctrl[\s\S]*?ACTION_UP, keyCode, ctrl[\s\S]*?ACTION_UP, KeyEvent.KEYCODE_CTRL_LEFT, 0/,
  );
  expect(shortcut).toMatch(
    /"keycombination"[\s\S]*?inject.invoke\(manager, event, INJECT_INPUT_EVENT_MODE_WAIT_FOR_FINISH\)[\s\S]*?send\(ctrlDown\)[\s\S]*?send\(keyDown\)[\s\S]*?send\(keyUp\)[\s\S]*?send\(ctrlUp\)/,
  );
  expect(shortcut?.split('inject.invoke')[1]).not.toContain('keycombination');
});

test('blocks focused system dialogs while ignoring system chrome and post-launch touch events', () => {
  const blockers = service.split('for (blocker in displayWindows)')[1]?.split('val apps =')[0];
  expect(blockers).toContain('blocker.type != AccessibilityWindowInfo.TYPE_SYSTEM');
  expect(blockers).toMatch(/isSystemDialogPackage\(owner\)[\s\S]*?"system_dialog"/);
  expect(blockers).not.toMatch(/owner != packageName|com\.android\.systemui/);
  expect(service).toContain('time <= suppressUserTouchUntilMs');
  for (const name of ['launchApp', 'bringCherryToForeground', 'bringAppToForeground']) {
    expect(bridge.split(`fun ${name}(`)[1]?.split('\n  private ')[0]).toContain(
      'service?.suppressLaunchTouch()',
    );
  }
});

test('accepts explicit loopback ports and rotates the TLS identity in process', () => {
  expect(bridge).toContain('requestedPairingPort = requestedPort(options["pairingPort"])');
  expect(bridge).toContain('requestedConnectPort = requestedPort(options["connectPort"])');
  expect(bridge).toContain('resetPairing = options["resetPairing"] == true');
  expect(virtualDisplay).toMatch(
    /discoverLocalPorts\(PAIRING_SERVICE, [^,]+, requestedPairingPort\)/,
  );
  expect(virtualDisplay).toContain('client.pair(LOOPBACK, port, code)');
  expect(virtualDisplay).toMatch(
    /discoverLocalPorts\(CONNECT_SERVICE, [^,]+, requestedConnectPort\)/,
  );
  expect(virtualDisplay).toContain('client.connect(LOOPBACK, port)');
  expect(virtualDisplay).toContain('if (resetPairing && !clearPairing())');
  expect(virtualDisplay).toMatch(
    /fun clearPairing\(\)[\s\S]*?disconnectLocked\(\)[\s\S]*?clearTlsIdentity\(\)[\s\S]*?identity\.reset\(\)/,
  );
  expect(virtualDisplay).toMatch(/getDeclaredField\("sslContext"\)[\s\S]*?field.set\(null, null\)/);
  expect(virtualDisplay).toContain('"pairing_unauthorized"');
  const keys = kotlinSource('LocalAdbKeyStore');
  expect(keys).toContain('context.noBackupFilesDir');
  expect(keys).toContain('initialize(2048, random)');
  expect(keys).toContain('AES/GCM/NoPadding');
  expect(keys).toContain('cipher.doFinal(privateBytes)');
});

test('detaches both launches from ADB and retains the verified Binder after closing the launcher', () => {
  expect(hub).toMatch(
    /IFS= read -r nonce[\s\S]*?printf [^\n]*\| \$classpath \/system\/bin\/setsid \$invoke\) <\/dev\/null >\/dev\/null 2>&1 &/,
  );
  expect(hub).toContain('adb shell -T');
  const launch = virtualDisplay
    .split('private suspend fun launchHelper(')[1]
    ?.split('private suspend fun')[0];
  expect(launch).toMatch(
    /openStream\("exec:sh -c [\s\S]*?launch.detached[\s\S]*?openOutputStream\(\)[\s\S]*?"\$nonce\\n"[\s\S]*?HelperHub.connections.first[\s\S]*?helperCapabilities\(\) != null[\s\S]*?launcher\?\.close\(\)/,
  );
  expect(launch).not.toMatch(/openOutputStream\(\)\.use/);
  expect(launch).toContain('if (!attached) HelperHub.resetHelper(nonce)');
  expect(
    virtualDisplay.split('private fun disconnectLocked()')[1]?.split('private fun')[0],
  ).not.toContain('detach');
});

test('bounds paired helper recovery at setup boundaries without retrying agent actions', () => {
  const check = bridge.split('private suspend fun selfCheck()')[1]!.split('private fun')[0]!;
  expect(check).not.toContain('reconnectHelper');
  expect(bridge).toMatch(
    /AsyncFunction\("reconnectHelper"\)[\s\S]*?getBridge\(\)\?\.reconnectHelperIfPaired\(\) == true/,
  );
  expect(virtualDisplay.match(/\breconnectHelperIfPaired\(\)/g)).toHaveLength(1);
  expect(virtualDisplay).toMatch(/fun afterAdbConnect\([\s\S]*?reconnectHelperIfPaired/);
  expect(virtualDisplay).toContain(
    'identity.hasIdentity && pairingPreferences.getBoolean("paired", false)',
  );
  expect(virtualDisplay).toContain('RECONNECT_ATTEMPTS = 2');
  expect(virtualDisplay).toMatch(
    /connectionLock\.withLock[\s\S]*?repeat\(RECONNECT_ATTEMPTS\)[\s\S]*?withTimeoutOrNull\(RECONNECT_TIMEOUT_MS\)/,
  );
  expect(virtualDisplay).toMatch(
    /elapsedRealtime\(\) < nextReconnectAt[\s\S]*?elapsedRealtime\(\) \+ RECONNECT_COOLDOWN_MS/,
  );
  expect(bridge.split('private suspend fun performAction(')[1]).not.toContain('reconnectHelper');
});

test('validates both frame deadlines again after a bounded wait, including timeout', () => {
  expect(frames).toContain('HandlerThread("cherry-agent-display")');
  expect(frames).toContain(
    'synchronized(reader) { reader.acquireLatestImage() }?.use(::copyFrame)',
  );
  expect(frames).toContain('synchronized(reader) { reader.acquireLatestImage()?.close() }');
  expect(virtualDisplay).toMatch(
    /target.discardPendingImages\(\)[\s\S]*?freshAfterMs = SystemClock.elapsedRealtime\(\) \+ 1L/,
  );
  expect(frames).toMatch(/if \(isBlankFrame\(bitmap\)\) \{\s*invalidate\(\)\s*return null/);
  expect(frames).toMatch(
    /setOnImageAvailableListener\(\{\s*frameTimeMs = SystemClock.elapsedRealtime\(\)[\s\S]*?handler.postAtTime/,
  );
  const capture = frames.split('suspend fun capture(')[1]!.split('fun close(')[0]!;
  expect(capture).toContain('maxOf(requireFreshAfterMs ?: 0L, minimumFrameTimeMs)');
  expect(capture).toMatch(
    /withTimeoutOrNull\(500L\)[\s\S]*?frameUpdates.first[\s\S]*?frameTimeMs[^\n]*>= threshold/,
  );
  expect(capture).toMatch(
    /latest\?\.takeIf[\s\S]*?it.frameTimeMs >= threshold[\s\S]*?encodePhoneControlJpeg/,
  );
});

test('retains an unsatisfied or superseded freshness request across captures', () => {
  const capture = virtualDisplay.split('suspend fun capture(')[1]!.split('suspend fun launch(')[0]!;
  expect(capture).toMatch(/target.capture\(threshold, windowSinceMs\) \?: return null/);
  expect(capture).toMatch(
    /target !== activeDisplay[\s\S]*?freshAfterMs != threshold[\s\S]*?return null\s+freshAfterMs = null/,
  );
  expect(capture.indexOf('freshAfterMs = null')).toBeGreaterThan(capture.indexOf('target.capture'));
});

test('only falls back to clipboard on virtual displays after rechecking window sensitivity', () => {
  const input = bridge.split('"input_text" -> {')[1]!.split('"back", "home"')[0]!;
  expect(input).toMatch(/mayExposeScreenshot\(id, window, fullDisplay = false\)/);
  expect(input).toMatch(
    /!safeToType\(\)[\s\S]*?accessibility.setText\(id, window, text\)[\s\S]*?!accessibility.hasFocusedEditableNode\(id\)[\s\S]*?"no_focused_input"[\s\S]*?!virtual[\s\S]*?focusedInputSignature\(id\)[\s\S]*?inputTextViaClipboard\(id, text, currentPackage, ::canPaste\)/,
  );
  expect(input).toMatch(
    /fun canPaste\(\)[\s\S]*?safeToType\(\) && accessibility.hasFocusedEditableNode\(id\)/,
  );
  expect(input).toMatch(
    /inputTextViaClipboard[\s\S]*?!accessibility.hasFocusedEditableNode\(id\)[\s\S]*?val after = accessibility.focusedInputSignature\(id\)[\s\S]*?after == before[\s\S]*?"input_unverified"/,
  );
  const focus = service
    .split('fun <T> withFocusedEditableNode')[1]!
    .split('internal fun setText(')[0]!;
  expect(focus).toMatch(
    /FOCUS_INPUT[\s\S]*?!node.isFocused[\s\S]*?!node.isEditable[\s\S]*?isSensitiveNode\(node\)[\s\S]*?read\(node\)[\s\S]*?node.recycle\(\)/,
  );
  expect(focus).toMatch(
    /fun focusedInputSignature[\s\S]*?withFocusedEditableNode\(displayId\)[\s\S]*?isShowingHintText[\s\S]*?node.text/,
  );
  const paste = virtualDisplay
    .split('suspend fun inputTextViaClipboard(')[1]!
    .split('private suspend fun onDisplay(')[0]!;
  expect(paste).toMatch(
    /!safeToType\(\)\) return false[\s\S]*?setClipText[\s\S]*?delay\(80\)[\s\S]*?!safeToType\(\)\) return false[\s\S]*?injectCtrlKey[\s\S]*?finally[\s\S]*?restoreClip/,
  );
});

test('returns blocked windows without UI content and rejects screenshots for sensitive nodes', () => {
  expect(service).toMatch(
    /root == null\) return@withCurrentRoot Screen\(window, emptyList\(\), false\)/,
  );
  expect(service).toContain('window?.blockedReason?.let { payload["blockedReason"] = it }');
  expect(service).toContain('event.packageName?.toString() == packageName');
  expect(service).toMatch(
    /sortedByDescending \{ it.layer \}[\s\S]*?if \(displayId == Display.DEFAULT_DISPLAY\)[\s\S]*?else apps.firstOrNull\(\)/,
  );
  const capture = bridge.split('private suspend fun capture(')[1]?.split('private fun')[0];
  expect(capture).toContain('includeScreenshot && !screen.hasPasswordField');
  expect(capture).toMatch(
    /if \(current.blockedReason != null\) \{\s*put\("blockedReason", current.blockedReason\)\s*\} else \{\s*put\("uiTree", screen.nodes\)/,
  );
});

test('pairs the pre-compression luma grid with each permitted foreground or virtual screenshot', () => {
  const encode = service.split('internal fun encodePhoneControlJpeg(')[1]!;
  expect(encode).toMatch(/visualGrid\(bitmap\)[\s\S]*?\.compress\(Bitmap\.CompressFormat\.JPEG/);
  expect(service).toContain('GRID_SIZE = 16');
  expect(service).toContain('bitmap.getPixels(');
  expect(encode).toContain('if (scaled !== bitmap) scaled.recycle()');
  expect(frames).toContain('encodePhoneControlJpeg(it.bitmap)');
  expect(virtualDisplay).toMatch(/suspend fun capture\([^)]+\): PhoneControlScreenshot\?/);
  expect(bridge).toMatch(
    /screenshot\?\.let \{\s*put\("screenshotBase64", it\.base64\)\s*put\("visualGrid", it\.visualGrid\)/,
  );
  expect(bridge).toMatch(
    /snapshot\["screenshotBase64"\] = pixels\.base64\s*snapshot\["visualGrid"\] = pixels\.visualGrid/,
  );
});

test('uses the reported Android touch slop before consuming approval or injecting a gesture', () => {
  expect(bridge).toContain('ViewConfiguration.get(app).scaledTouchSlop');
  expect(bridge).toContain('put("touchSlopPx", touchSlopPx)');
  expect(bridge.match(/"touchSlopPx" to touchSlopPx/g)).toHaveLength(2);
  const gesture = bridge.split('"tap", "long_press", "swipe" ->')[1]?.split('"input_text" ->')[0];
  expect(gesture).toMatch(
    /type == "swipe"[\s\S]*?hypot\([^)]*\) <= touchSlopPx[\s\S]*?"invalid_swipe_distance"[\s\S]*?beforeDispatch\(\)[\s\S]*?dispatchTouch/,
  );
  expect(gesture).toContain('target?.contains(from.first.toInt(), from.second.toInt())');
  expect(gesture).toContain('swipeEnd?.contains(to.first.toInt(), to.second.toInt())');
});

test('checks user-blocked packages before reading the selected root or accepting a shell owner', () => {
  expect(bridge).toMatch(/AsyncFunction\("setBlockedPackages"\)[\s\S]*?packages\.toSet\(\)/);
  expect(bridge).toMatch(
    /private fun protectedPackage[\s\S]*?owner in PhoneControlAccessibilityService\.blockedPackages/,
  );
  expect(service).toMatch(
    /owner in blockedPackages[\s\S]*?isProtectedPhoneControlPackage\(owner\)/,
  );
  expect(service).toContain('root.takeIf { blocked == null }');
});

test('checks every window around full-display capture and refuses unverifiable virtual frames', () => {
  expect(service).toMatch(
    /Build\.VERSION\.SDK_INT < 34 && !mayExposeScreenshot\(displayId, window\)[\s\S]*?takeScreenshot\(displayId,/,
  );
  expect(service).toMatch(/fullDisplay: Boolean = Build\.VERSION\.SDK_INT < 34/);
  expect(service).toContain('fullDisplay && !mayCaptureDisplay(displayWindows, selected.id)');
  expect(service).toMatch(
    /TYPE_WINDOWS_CHANGED ->[\s\S]*?observedWindows\.remove\(displayId\)[\s\S]*?val window = currentWindow\(displayId\)/,
  );
  expect(service).toContain(
    'node.isPassword || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive)',
  );
  expect(service).toContain('return sensitive || !complete');
  const scan = service.split('private fun mayCaptureDisplay(')[1]?.split('\n  private ')[0];
  expect(scan).toContain('TYPE_APPLICATION');
  expect(scan).toContain('TYPE_SYSTEM');
  expect(scan).toContain('isBlockedOwner(owner)');
  expect(scan).toContain('hasSensitiveContent(root)');
  expect(scan).toContain('root.recycle()');
  const foreground = bridge.split('private suspend fun capture(')[1]?.split('private fun')[0];
  expect(foreground).toMatch(
    /accessibility\.screenshot\([\s\S]*?!accessibility\.mayExposeScreenshot\(displayId, window\)[\s\S]*?screenshot = null/,
  );
  const capture = bridge.split('private suspend fun captureVirtual(')[1]?.split('@Suppress')[0];
  expect(capture).toContain('if (sensitive || !safeDisplay) bridge.invalidateFrames(id)');
  expect(bridge).toMatch(/name == "onWindowStateEvent"[\s\S]*?invalidateFrames\(displayId\)/);
  expect(capture).toMatch(
    /mayExposeScreenshot\(id, window, fullDisplay = true\)[\s\S]*?bridge\.capture\(id,[\s\S]*?mayExposeScreenshot\(id, window, fullDisplay = true\)[\s\S]*?snapshot\["screenshotBase64"\]/,
  );
  expect(capture).not.toContain('window == null || accessibility?.mayExposeScreenshot');
});

test('binds the capsule to the default display and cleans up a failed construction or update', () => {
  const overlay = kotlinSource('FloatingCapsuleOverlay');
  expect(overlay).toMatch(
    /getDisplay\(Display.DEFAULT_DISPLAY\)[\s\S]*?createDisplayContext\(defaultDisplay\)\s*\.createWindowContext\(/,
  );
  const update = bridge
    .split('AsyncFunction("updateCapsule")')[1]
    ?.split('AsyncFunction("hideCapsule")')[0];
  expect(update).toMatch(
    /runCatching \{[\s\S]*?FloatingCapsuleOverlay\(app\)[\s\S]*?capsule.update\(update\)[\s\S]*?getOrDefault\(false\)[\s\S]*?overlay\?\.hide\(\)/,
  );
  expect(bridge).toMatch(
    /registerActivityLifecycleCallbacks[\s\S]*?unregisterActivityLifecycleCallbacks/,
  );
  expect(bridge).toContain('overlay?.setAppInForeground(');
  expect(overlay).toMatch(/fun setAppInForeground\(inForeground: Boolean\)[\s\S]*?detachView\(\)/);
  const pillBranch = overlay.split('"pill" -> {')[1]?.split('"card" -> {')[0];
  expect(pillBranch).toBeDefined();
  expect(pillBranch).not.toContain('phone_control_stop');
  expect(pillBranch).not.toContain('"stop"');
});

test('reviews a pending action in Cherry and validates one-time approval before dispatch', () => {
  const overlay = kotlinSource('FloatingCapsuleOverlay');
  expect(overlay).toMatch(/if \(update.confirming\)[\s\S]*?"review_confirm"[\s\S]*?"user_done"/);
  expect(bridge).toMatch(
    /if \(action == "open" \|\| action == "review_confirm"\) bringCherryToForeground\(\)/,
  );
  expect(bridge).toContain('request["expectedPackageName"]?.let { it != currentPackage }');
  expect(bridge).toMatch(
    /request\["expectedActivityName"\]\?\.let[\s\S]*?expected != activity\) return actionResult\(false, "app_conflict"\)/,
  );
  expect(bridge).toContain('accessibility?.matchesTarget(id, window, bounds');
  expect(bridge).toMatch(
    /synchronized\(consumedTokens\)[\s\S]*?"confirmation_token_reused"[\s\S]*?consumedTokens.add\(token\)/,
  );
  const grant = kotlinSource('PhoneControlPermissionGrant');
  expect(grant).toMatch(
    /get secure enabled_accessibility_services[\s\S]*?case[\s\S]*?put secure enabled_accessibility_services/,
  );
  expect(grant).toContain('put secure accessibility_enabled 1');
  expect(grant).toContain('cmd deviceidle whitelist');
});

test('returns a stable inert bridge when the Expo native module is unavailable', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  const fallback = getPhoneControl();
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('PhoneControl');
  expect(getPhoneControl()).toBe(fallback);
  expect(isPhoneControlAvailable()).toBe(false);
  for (const method of methods.filter((method) => method !== 'grantRecommendedPermissions')) {
    expect(fallback[method]).toEqual(expect.any(Function));
  }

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
  await expect(fallback.reconnectHelper()).resolves.toBe(false);
  await expect(fallback.listInstalledApps()).resolves.toEqual([]);
  await expect(fallback.setBlockedPackages(['com.example.private'])).resolves.toBeUndefined();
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
  await expect(fallback.startGuidedPairing()).resolves.toBe(false);
  await expect(fallback.stopGuidedPairing()).resolves.toBeUndefined();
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

test('shuts down the authenticated helper before discarding its identity or replacing the pairing', () => {
  const reset = hub.split('fun resetHelper(')[1]!.split('@Suppress')[0]!;
  expect(reset).toMatch(
    /pending.clear\(\)[\s\S]*?attachedNonce != nonce[\s\S]*?shell\?\.shutdown\(\)[\s\S]*?connection.value = null/,
  );
  expect(virtualDisplay).toMatch(
    /fun clearPairing\(\)[\s\S]*?destroy\(\)[\s\S]*?HelperHub.resetHelper\(\)[\s\S]*?identity.reset\(\)/,
  );
  expect(shell).toMatch(
    /override fun shutdown\(\) = asShell[\s\S]*?releaseAll\(\)[\s\S]*?unlinkToDeath[\s\S]*?exitProcess\(0\)/,
  );
  expect(shell).toMatch(
    /fun releaseAll\(\)[\s\S]*?releasing = true[\s\S]*?forEach\(::releaseDisplay\)/,
  );
});

test('guards accessibility callbacks and API 30 entry points on Android 8–10', () => {
  for (const [name, operation] of [
    ['onAccessibilityEvent', 'eventDisplayId(event)'],
    ['eventDisplayId', 'windowsOnAllDisplays'],
    ['currentWindow', 'withCurrentRoot(displayId)'],
    ['withCurrentRoot', 'windowsOnAllDisplays'],
    ['mayCaptureDisplay', '?.displayId'],
    ['dispatchTouch', '.setDisplayId(displayId)'],
    ['screenshot', 'takeScreenshot(displayId'],
    ['readSettingsWindowTexts', 'windowsOnAllDisplays'],
    ['isSettingsInForeground', 'windowsOnAllDisplays'],
    ['returnToCherry', 'getLaunchIntentForPackage('],
  ] as const) {
    const start = service.indexOf('fun ' + (name === 'withCurrentRoot' ? '<T> ' : '') + name + '(');
    expect(start).toBeGreaterThan(0);
    const body = service.slice(start).split(/\n  (?:private|internal|override) /)[0]!;
    expect(body).toContain(operation);
    expect(body.slice(0, body.indexOf(operation))).toMatch(
      /if \(Build.VERSION.SDK_INT < 30\) return/,
    );
  }
  expect(service).toContain('Build.VERSION.SDK_INT >= 33 && event.displayId >= 0');
  expect(service).toContain('Build.VERSION.SDK_INT >= 34) takeScreenshotOfWindow');
});

test('only passive edge decorations bypass full-display root checks, never IMEs or overlays', () => {
  const bars = service.split('fun isEdgeBar(')[1]!.split('private fun mayCaptureDisplay')[0]!;
  expect(bars).toContain('window::getBoundsInScreen');
  expect(bars).toMatch(
    /bounds.top == 0 \|\| bounds.bottom == size.y[\s\S]*?bounds.height\(\) <= maxOf\(size.y \* 0.15, 220.0\)/,
  );
  expect(bars).toMatch(
    /bounds.left == 0 \|\| bounds.right == size.x[\s\S]*?bounds.width\(\) <= maxOf\(size.x \* 0.15, 160.0\)/,
  );
  const scan = service
    .split('private fun mayCaptureDisplay(')[1]!
    .split('internal fun matchesTarget')[0]!;
  expect(scan).toMatch(/getDisplay\(displayId\)[\s\S]*?getRealSize\(size\)/);
  expect(scan).toMatch(
    /TYPE_SYSTEM -> \{\s*if \(window.isActive \|\| window.isFocused\) return false\s*if \(isEdgeBar\(window, size\)\) continue\s*\}/,
  );
  expect(scan).toContain('TYPE_ACCESSIBILITY_OVERLAY -> return false');
  expect(scan).toMatch(
    /TYPE_APPLICATION, AccessibilityWindowInfo.TYPE_INPUT_METHOD -> Unit[\s\S]*?window.root \?: return false[\s\S]*?isBlockedOwner\(owner\)[\s\S]*?hasSensitiveContent\(root\)/,
  );
  expect(service).toMatch(/isKeyguardLocked == true[\s\S]*?"keyguard"/);
});

test('invalidates queued and cached frames after input IPC, including lost replies', () => {
  const dispatch = bridge.split('fun beforeDispatch()')[1]!.split('val ok = when')[0]!;
  expect(dispatch).not.toContain('requestFreshFrame');
  expect(bridge).toMatch(
    /accessibility.setText\(id, window, text\)\s*if \(applied\) \{\s*if \(virtual\) displayBridge\?\.requestFreshFrame\(id\)/,
  );
  for (const method of ['sendTap', 'sendSwipe', 'sendBack', 'sendHome', 'inputTextViaClipboard']) {
    const body = virtualDisplay
      .split('fun ' + method + '(')[1]!
      .split(/\n  (?:private )?suspend fun /)[0]!;
    expect(body).toContain('onDisplay(id) { it.inject');
    expect(body).not.toContain('requestFreshFrame');
  }
  expect(virtualDisplay).toMatch(
    /fun onDisplay\([\s\S]*?callHelper\(target.owner, false, call\)\s*\} finally \{[\s\S]*?requestFreshFrame\(id\)/,
  );
  expect(virtualDisplay).toMatch(
    /fun requestFreshFrame\([\s\S]*?target.invalidate\(\)\s*target.discardPendingImages\(\)[\s\S]*?freshAfterMs = SystemClock.elapsedRealtime\(\) \+ 1L/,
  );
});
