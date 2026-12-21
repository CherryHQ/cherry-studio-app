import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getPhoneControl, isPhoneControlAvailable, type PhoneControlNativeModule } from '..';

jest.mock('expo', () => ({
  requireOptionalNativeModule: jest.fn(),
  requireNativeView: jest.fn(() => 'NativePreview'),
}));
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
const shellHelpers = kotlinSource('PhoneControlShellHelpers');
const helper = kotlinSource('PhoneControlHelperProcess');
const hub = kotlinSource('HelperHub');
const provider = kotlinSource('HelperHandoffProvider');
const frames = kotlinSource('AgentDisplay');
const previewView = kotlinSource('PhoneControlPreviewView');
const appConfigTs = readFileSync(join(__dirname, '../../../app.config.ts'), 'utf8');
const permissionGrant = kotlinSource('PhoneControlPermissionGrant');
const bootReceiver = kotlinSource('PhoneControlBootReceiver');

test('declares the Android capabilities, boot receiver, and configured accessibility service', () => {
  const permissions = [
    ...manifest.matchAll(/<uses-permission\b[^>]*android:name="android\.permission\.([^"]+)"/g),
  ].map(([, name]) => name);
  expect(permissions).toEqual(
    expect.arrayContaining([
      'SYSTEM_ALERT_WINDOW',
      'FOREGROUND_SERVICE',
      'INTERNET',
      'ACCESS_NETWORK_STATE',
      'CHANGE_WIFI_MULTICAST_STATE',
      'POST_NOTIFICATIONS',
      'WAKE_LOCK',
      'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
      'RECEIVE_BOOT_COMPLETED',
      'WRITE_SECURE_SETTINGS',
    ]),
  );
  expect(manifest).toContain('tools:ignore="ProtectedPermissions"');
  expect(permissionGrant).toContain(
    'context.packageManager.checkPermission(Manifest.permission.WRITE_SECURE_SETTINGS, packageName)',
  );
  expect(permissions).not.toContain('QUERY_ALL_PACKAGES');
  expect(manifest).toMatch(
    /<receiver\b[^>]*android:name="\.PairingCodeReceiver"[^>]*android:exported="false"/,
  );
  expect(manifest).toMatch(/<receiver\b[^>]*android:name="\.PhoneControlBootReceiver"/);
  expect(bootReceiver).toContain('Intent.ACTION_BOOT_COMPLETED');
  expect(appConfigTs).toContain("permission !== 'android.permission.RECEIVE_BOOT_COMPLETED'");
  expect(shell).toContain('@SuppressLint("NewApi")');
  expect(shellHelpers).toContain('if (it == null) manager.primaryClip else call(it)');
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
  expect(queries).toMatch(
    /<intent>\s*<action android:name="android\.intent\.action\.MAIN" \/>\s*<category android:name="android\.intent\.category\.HOME" \/>\s*<\/intent>/,
  );
  for (const action of ['SETTINGS', 'APPLICATION_DEVELOPMENT_SETTINGS']) {
    expect(queries).toContain(`<action android:name="android.settings.${action}" />`);
  }
  expect(queries).not.toContain('WIFI_DEBUGGING_SETTINGS');
  const oemPackages = new Set(
    [
      ...oemSetup.matchAll(/(?:activity|samsungSleepingApps|setPackage)\("(com\.[a-zA-Z0-9_.]+)"/g),
    ].map(([, name]) => name),
  );
  expect(
    [...queries!.matchAll(/<package android:name="([^"]+)"/g)].map(([, name]) => name).sort(),
  ).toEqual([...oemPackages].sort());
});

test('gates the persistent shell helper handoff on shell UID, PID attestation, signer pin, and rotating nonces', () => {
  const declaration = manifest.match(/<provider\b[^>]*\/>/)?.[0];
  expect(declaration).toContain('android:name=".HelperHandoffProvider"');
  expect(declaration).toContain('android:authorities="${applicationId}.phonecontrol.handoff"');
  expect(declaration).toContain('android:exported="true"');
  expect(declaration).toContain(
    'android:permission="android.permission.INTERACT_ACROSS_USERS_FULL"',
  );
  expect(provider).toContain('callingUid != Process.SHELL_UID');
  expect(provider).toContain('extras.getInt("pid") != callingPid');
  expect(provider).toContain('app.applicationInfo.sourceDir');
  expect(provider).toContain('archive.signerFingerprint() != fingerprint');
  expect(hub).toContain('const val VERSION = 4');
  expect(hub).toMatch(/ByteArray\(32\)\.also\(random::nextBytes\)/);
  expect(hub).toContain('USB_SCRIPT_NAME = "usb-start.sh"');
  expect(hub).toContain('reportedPid != callingPid');
  expect(hub).toContain('nextNonce');
  expect(helper).toMatch(
    /Os\.setgid\(Process\.SHELL_UID\)[\s\S]*?Os\.setuid\(Process\.SHELL_UID\)[\s\S]*?ProcessBuilder/,
  );
  expect(helper).toContain('val launchNonce = readNonce()');
  expect(helper).toContain('service.recoverMuted()');
  expect(helper).toContain('watchUid()');
  expect(helper).toContain('service.releaseAllInternal()');
  expect(hub).toMatch(/binder\.linkToDeath[\s\S]*?connection\.value = null/);
});

test('ships the AIDL v4 protocol and retains all runtime entry points under R8', () => {
  expect(gradle).toMatch(/buildFeatures\s*\{\s*aidl true/);
  expect(gradle).toContain("consumerProguardFiles 'proguard-rules.pro'");
  const aidlBody = aidl.split('interface IPhoneControlShell {')[1]!.split('}')[0]!;
  expect([...aidlBody.matchAll(/[^;]+;/g)].map(([sig]) => sig.replace(/\s+/g, ' ').trim())).toEqual(
    [
      'int getVersion();',
      'int getPid();',
      'Bundle getCapabilities();',
      'int createDisplay(in Surface surface, int width, int height, int densityDpi, boolean trusted);',
      'boolean resizeDisplay(int displayId, in Surface surface, int width, int height, int densityDpi);',
      'void destroyDisplay(int displayId);',
      'boolean launchApp(int displayId, String packageName, String componentName);',
      'boolean bringToFront(String packageName);',
      'boolean moveTask(int taskId, int displayId);',
      'int topTaskId(int displayId);',
      'int watchMainScreen(int windowMs);',
      'Bundle mainScreenArrivals(long sinceUptimeMs);',
      'boolean injectTap(int displayId, int x, int y);',
      'boolean injectSwipe(int displayId, int x1, int y1, int x2, int y2, int durationMs);',
      'boolean injectStroke(int displayId, in int[] xs, in int[] ys, in long[] times);',
      'boolean injectTouchEvent( int displayId, int action, long downTime, long eventTime, in int[] pointerIds, in float[] xs, in float[] ys );',
      'boolean injectKey(int displayId, int keyCode);',
      'boolean setImePolicy(int displayId, int policy);',
      'boolean pokeDisplay(int displayId);',
      'boolean wakeDisplay(int displayId);',
      'boolean setAudioMuted(String packageName, boolean muted);',
      'Bundle grantRecommendedPermissions(String packageName, String accessibilityComponent, boolean forceRestart);',
      'String topPackage(int displayId);',
      'String topActivity(int displayId);',
      'int setClipText(String text);',
      'boolean restoreClip();',
      'boolean injectCtrlKey(int displayId, int keyCode);',
      'oneway void releaseAll();',
      'oneway void shutdown();',
    ],
  );
  for (const name of [
    'IPhoneControlShell',
    'IPhoneControlShell$Stub',
    'IPhoneControlShell$Stub$Proxy',
    'HelperHandoffProvider',
    'PhoneControlModule',
    'PhoneControlPreviewView',
    'PhoneControlAccessibilityService',
    'PairingCodeReceiver',
    'PhoneControlBootReceiver',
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
  'repairAccessibility',
  'setBootRestoreEnabled',
  'listInstalledApps',
  'setBlockedPackages',
  'launchApp',
  'captureState',
  'captureForDecision',
  'performAction',
  'createVirtualDisplay',
  'destroyVirtualDisplay',
  'getVirtualDisplayStatus',
  'setAudioMuted',
  'moveTaskToMain',
  'returnTaskToVirtual',
  'sendKey',
  'setPreviewRedacted',
  'pairAndConnectWirelessShell',
  'startGuidedPairing',
  'stopGuidedPairing',
  'startPairingCodeWatch',
  'stopPairingCodeWatch',
  'setForegroundControl',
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

test('registers the methods, native preview view, and event names used by the JavaScript bridge', () => {
  expect(bridge).toMatch(/Name\("PhoneControl"\)/);
  expect(bridge).toContain('View(PhoneControlPreviewView::class)');
  const registered = [...bridge.matchAll(/\b(?:Async)?Function\("([^"]+)"\)/g)].map(
    ([, name]) => name,
  );
  expect(contractIsExhaustive).toBe(true);
  expect(registered.sort()).toEqual([...methods].sort());
  const events = bridge.match(/\bEvents\(([\s\S]*?)\)/)?.[1];
  expect(events?.match(/"[^"]+"/g)?.map((name) => name.slice(1, -1))).toEqual(
    expect.arrayContaining([
      'onPhoneControlCapsuleAction',
      'onPhoneVoiceCommand',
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
  expect(bridge).toMatch(
    /AsyncFunction\("moveTaskToMain"\)[\s\S]*?PhoneControlAccessibilityService\.watchedVirtualPackage = null[\s\S]*?bridge\.moveTask\(taskId, Display\.DEFAULT_DISPLAY\)/,
  );
  expect(bridge).toMatch(
    /AsyncFunction\("returnTaskToVirtual"\)[\s\S]*?bridge\.moveTask\(effectiveTaskId, displayId\)[\s\S]*?PhoneControlAccessibilityService\.watchedVirtualPackage = restoredPkg/,
  );
});

test('renders live frames directly in native PhoneControlPreviewView with multi-touch virtual control', () => {
  expect(previewView).toContain('class PhoneControlPreviewView');
  expect(previewView).toContain('PhoneControlDisplayRegistry');
  expect(previewView).toContain('StreamTouchTracker');
  expect(previewView).toContain('MotionEvent.ACTION_CANCEL');
  expect(previewView).toContain('if (isShielded) return false');
  expect(previewView).toContain('if (boundDisplay !== sourceDisplay) return@post');
  expect(previewView).toContain('val effectiveRedacted = redacted || sourceDisplay.isRedacted');
  expect(previewView).toContain('fun setExpanded(');
  expect(previewView).toContain('fun setRetainLastFrame(');
  expect(previewView).toContain('onFrameMetrics');
  expect(previewView).toContain('onTapToTakeOver');
  expect(previewView).toContain('onInteractionChange');
  expect(frames).toContain('uprightDisplayFrame');
  expect(frames).toContain('FrameMath.isBlack');
  expect(frames).toContain('refreshPreviewFromScratch');
  expect(frames).toContain('PhoneControlDisplayRegistry.register(this)');
  expect(frames).toContain('PhoneControlDisplayRegistry.unregister(id, this)');
});

test('scopes direct replies to the current pairing session and awaits cold replies on a heads-up channel', () => {
  const notifier = kotlinSource('PhoneControlPairingNotifier');
  const receiver = kotlinSource('PairingCodeReceiver');
  expect(notifier).toContain('GROUP_ALERT_SUMMARY');
  expect(notifier).toContain('enableVibration(true)');
  expect(notifier).toContain('RingtoneManager.TYPE_NOTIFICATION');
  expect(notifier).toContain('intent.data != session');
  expect(notifier).toContain('RemoteInput.getResultsFromIntent(intent)');
  expect(notifier).toContain('Manifest.permission.POST_NOTIFICATIONS');
  expect(notifier).toContain('setAllowFreeFormInput(true)');
  expect(notifier).toContain('SEMANTIC_ACTION_REPLY');
  expect(notifier).toContain('MAX_ALERTS = 3');
  expect(notifier).toContain('fun handleColdReply(context: Context, intent: Intent): Job?');
  expect(notifier).toContain('notifyExpiredReply');
  expect(pairingScreen).toContain('codes.singleOrNull()');
  expect(pairingScreen).toContain('ports.singleOrNull()');
  expect(pairingScreen).not.toMatch(/\bLog\./);
  expect(config).toContain('typeWindowContentChanged');
  expect(receiver).toMatch(
    /goAsync\(\)[\s\S]*?handleColdReply\(context, intent\)\?\.join\(\)[\s\S]*?pending\.finish\(\)/,
  );
  expect(bootReceiver).toContain('coordinator.isBootRestoreEnabled');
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
    expect.arrayContaining([
      'phone_control_capsule_label',
      'phone_control_pause',
      'phone_control_resume',
      'phone_control_pairing_retry',
      ...keys,
    ]),
  );
  for (const locale of locales) {
    const strings = readFileSync(join(android, 'res', locale, 'strings.xml'), 'utf8');
    expect({ locale, keys: stringKeys(strings) }).toEqual({ locale, keys: expected });
  }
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
  expect(service).toMatch(
    /isProtectedPhoneControlPackage\(packageName: String\): Boolean =\s+packageName in PROTECTED_PACKAGES/,
  );
  const protectedPackages = service.match(/PROTECTED_PACKAGES = setOf\(([\s\S]*?)\)/)?.[1];
  expect(protectedPackages).toContain('"com.android.settings"');
  expect(protectedPackages).toContain('"com.android.systemui"');
  expect(protectedPackages).toContain('"com.android.permissioncontroller"');
});

test('detects each OEM family including Honor and opens Wireless debugging via developer fragment args', () => {
  const detection = oemSetup.match(/fun detectOemFamily\(\)[\s\S]*/)?.[0] ?? '';
  expect(detection).toContain('listOf(Build.MANUFACTURER, Build.BRAND)');
  expect(detection).toMatch(/"xiaomi", "redmi", "poco" -> "xiaomi"/);
  expect(detection).toMatch(/"oppo", "oneplus", "realme" -> "oppo"/);
  expect(detection).toMatch(/"vivo", "iqoo" -> "vivo"/);
  expect(detection).toMatch(/"samsung" -> "samsung"/);
  expect(detection).toMatch(/"huawei" -> "huawei"/);
  expect(detection).toMatch(/"honor" -> "honor"/);
  expect(detection).toMatch(/"google" -> "google"/);
  expect(oemSetup).toContain('toggle_adb_wireless');
  expect(oemSetup).toContain('ACTION_APPLICATION_DEVELOPMENT_SETTINGS');
  expect(oemSetup).toMatch(/supportsRestrictedSettingsUnlock\(\).*SDK_INT >= 33/);
  expect(oemSetup).toContain('catch (_: SecurityException)');
  expect(oemSetup).toContain('catch (_: ActivityNotFoundException)');
});

test('creates isolated virtual displays with full display flags, direct Binder input, audio mute, and spill watch', () => {
  expect(virtualDisplay).toMatch(
    /val supportsVirtualDisplay: Boolean\s+get\(\) = Build.VERSION.SDK_INT >= 31/,
  );
  expect(virtualDisplay).not.toMatch(/\.createVirtualDisplay\(/);
  expect(frames).toContain('owner.createDisplay(reader.surface, width, height, dpi, trusted)');
  expect(shell).toContain('Binder.getCallingUid() != allowedUid');
  expect(shell).toContain('VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP');
  expect(shell).toContain('VIRTUAL_DISPLAY_FLAG_OWN_FOCUS');
  expect(shell).toContain('DISPLAY_IME_POLICY_LOCAL');
  expect(shell).toContain('SUPPRESS_CLIPBOARD_OVERLAY');
  expect(shell).toContain('ClipDescription.EXTRA_IS_SENSITIVE');
  expect(shell).toContain('keyCode != KeyEvent.KEYCODE_A && keyCode != KeyEvent.KEYCODE_V');
  expect(shell).toContain('injectInputEvent');
  expect(shellHelpers).toContain('class AudioMuteLedger');
  expect(shellHelpers).toContain('class MainScreenWatch');
  expect(shellHelpers).toContain('class DisplayAwake');
  for (const method of [
    'injectTap',
    'injectSwipe',
    'injectStroke',
    'injectTouchEvent',
    'injectKey',
  ]) {
    expect(shell.split(`override fun ${method}(`)[1]?.split('override fun')[0]).toContain(
      'owned(displayId)',
    );
  }
});

test('discovers on-device ADB endpoints preserving Wi-Fi IPv4 host and does not wipe pairing on transient errors', () => {
  expect(virtualDisplay).toContain('PhoneControlBridgeHost');
  expect(virtualDisplay).toContain('nsd.registerServiceInfoCallback');
  expect(virtualDisplay).toContain('nsd.unregisterServiceInfoCallback');
  expect(virtualDisplay).toContain('ContentObserver');
  expect(virtualDisplay).toContain('client.pair(endpoint.host, endpoint.port, code)');
  expect(virtualDisplay).toContain('client.connect(endpoint.host, endpoint.port)');
  expect(virtualDisplay).toContain('KEYCODE_A');
  expect(virtualDisplay).toContain('KEYCODE_V');
  const probe = kotlinSource('LocalAdbPortProbe');
  expect(probe).toContain('data class AdbEndpoint');
  expect(probe).not.toContain('/proc/net/tcp');
  expect(probe).toContain('android.os.SystemProperties');
  expect(probe).toContain('"/system/bin/getprop", "service.adb.tls.port"');
  expect(probe).toContain('SocketChannel.open()');
  expect(probe).toContain('reply.getInt(0) == stls');
  expect(probe).toContain('reply.getInt(20) == stls.inv()');
  const keys = kotlinSource('LocalAdbKeyStore');
  expect(keys).toContain('AdbKeyUnreadableException');
  expect(keys).toContain('context.noBackupFilesDir');
  expect(keys).toContain('AES/GCM/NoPadding');
});

test('prefers TYPE_ACCESSIBILITY_OVERLAY for the capsule, passes injected touches through, and omits Stop on running pill', () => {
  const overlay = kotlinSource('FloatingCapsuleOverlay');
  expect(overlay).toContain('WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY');
  expect(overlay).toContain('suspend fun <T> passInjectedGesturesThrough');
  expect(overlay).toContain('fun conceal()');
  expect(overlay).toContain('fun onAccessibilityUnbound()');
  expect(overlay).toMatch(/fun setAppInForeground\(inForeground: Boolean\)/);
  const pillBranch = overlay.split('"pill" -> {')[1]?.split('"card" -> {')[0];
  expect(pillBranch).toBeDefined();
  expect(pillBranch).not.toContain('phone_control_stop');
  expect(pillBranch).not.toContain('"stop"');
  expect(overlay).toMatch(/if \(update.confirming\)[\s\S]*?"review_confirm"[\s\S]*?"user_done"/);
});

test('keeps the foreground shield touchable outside the injected start point on both Android paths', () => {
  const shield = kotlinSource('ForegroundControlOverlay');
  expect(shield).toContain('LayoutParams.TYPE_ACCESSIBILITY_OVERLAY');
  expect(shield).not.toContain('TYPE_APPLICATION_OVERLAY');
  expect(shield).toMatch(/ACTION_DOWN[\s\S]*?onTakeover\(\)[\s\S]*?return true/);
  expect(shield).toMatch(/Region\.Op\.DIFFERENCE[\s\S]*?setTouchableRegion\(shield\)/);
  expect(shield).toMatch(/coverAround\(hole\)[\s\S]*?FLAG_NOT_TOUCHABLE/);
  expect(shield).toMatch(/finally[\s\S]*?setTouchableRegion\(null\)[\s\S]*?removePanels\(\)/);
  expect(bridge).toMatch(
    /fun interruptForeground[\s\S]*?stopForegroundControl\(\)[\s\S]*?sendEvent\("onUserTouchInterrupt"/,
  );
});

test('uses live action coordinates and rechecks the foreground target after cursor motion', () => {
  const touch = bridge.slice(
    bridge.indexOf('suspend fun touch('),
    bridge.indexOf('val trackSpill'),
  );
  expect(touch).toMatch(/if \(virtual\)[\s\S]*?bridge\.sendTap[\s\S]*?shield\.dispatchAt/);
  expect(touch).toMatch(
    /shield !== foregroundOverlay[\s\S]*?canTouch[\s\S]*?matchesTarget[\s\S]*?shield\.press[\s\S]*?dispatchTouch/,
  );
  expect(bridge).toMatch(
    /shield\.approach\(point[\s\S]*?refCenter\(id, ref\) != point[\s\S]*?performRefAction/,
  );
  expect(bridge).toMatch(/shield\?\.approach\(from[\s\S]*?canTouch\(id, window, from, to\)/);
  expect(bridge).toMatch(
    /shield\?\.conceal\(true\)[\s\S]*?accessibility\.screenshot[\s\S]*?finally[\s\S]*?shield\?\.conceal\(false\)/,
  );
});

test('keeps the foreground avatar separate from voice and confirmation controls', () => {
  const overlay = kotlinSource('FloatingCapsuleOverlay');
  expect(overlay).toContain('onAction(if (current?.pauseOnTap == true) "pause" else "listen")');
  expect(overlay).toContain('values["resumeOnTap"] == true && values["confirming"] != true');
  expect(overlay).toMatch(
    /if \(update\.resumeOnTap\) \{[\s\S]*?logoSlot\.setOnClickListener \{ onAction\("user_done"\)/,
  );
});

test('scans accessibility trees without falsely flagging large non-password feeds as sensitive', () => {
  expect(service).toContain(
    'node.isPassword || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive)',
  );
  expect(service).not.toContain('return sensitive || !complete');
  expect(service).toContain('performRefAction');
  expect(service).toContain('findSplashSkipTarget');
  expect(service).toContain('clearFocusedText');
  expect(service).toContain('TYPE_ACCESSIBILITY_OVERLAY');
  expect(service).toMatch(/isKeyguardLocked == true[\s\S]*?"keyguard"/);
});

test('reviews a pending action in Cherry and validates one-time approval before dispatch', () => {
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
  expect(grant).toContain('WRITE_SECURE_SETTINGS');
  expect(grant).toContain('repairAccessibilityDirect');
  expect(grant).toContain('put secure accessibility_enabled 1');
  expect(grant).toContain('cmd deviceidle whitelist');
});

test('returns a stable inert bridge when the Expo native module is unavailable', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  const fallback = getPhoneControl();
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('PhoneControl');
  expect(getPhoneControl()).toBe(fallback);
  expect(isPhoneControlAvailable()).toBe(false);
  for (const method of methods.filter(
    (method) => method !== 'grantRecommendedPermissions' && method !== 'captureForDecision',
  )) {
    expect(fallback[method]).toEqual(expect.any(Function));
  }

  await expect(fallback.getSelfCheck()).resolves.toMatchObject({
    platformSupported: false,
    oemFamily: 'other',
    accessibilityEnabled: false,
    accessibilityStatus: 'off',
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
  await expect(fallback.repairAccessibility?.()).resolves.toBe(false);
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
  await expect(fallback.moveTaskToMain?.(0)).resolves.toBe(-1);
  await expect(fallback.returnTaskToVirtual?.(1, 0)).resolves.toBe(false);
  await expect(fallback.setAudioMuted?.('com.example.app', true)).resolves.toBe(false);
  await expect(fallback.sendKey?.(0, 'back')).resolves.toBe(false);
  await expect(fallback.pairAndConnectWirelessShell({})).resolves.toEqual({
    ok: false,
    paired: false,
    connected: false,
    message: 'platform_unsupported',
  });
  await expect(fallback.updateCapsule({ state: 'pill' })).resolves.toBe(false);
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

test('only a private, tapped and unlocked system speech prompt can initiate a voice command', () => {
  const voice = kotlinSource('PhoneVoiceActivity');
  expect(manifest).toMatch(
    /<activity\b[^>]*android:name="\.PhoneVoiceActivity"[^>]*android:exported="false"/,
  );
  expect(voice).toContain('PackageManager.MATCH_SYSTEM_ONLY');
  expect(voice).toContain('RecognizerIntent.ACTION_RECOGNIZE_SPEECH');
  expect(bridge).toMatch(
    /action == "listen"[\s\S]*?hasUnlockedDevice\(\)\) PhoneVoiceActivity.listen/,
  );
  expect(bridge).toContain('if (hasUnlockedDevice()) sendEvent("onPhoneVoiceCommand"');
  expect(config).toContain('flagInputMethodEditor');
  expect(service).toContain('EditorInfo.IME_ACTION_SEARCH');
});

test('write verification requires an exact value or the same label seen before the write', () => {
  expect(bridge).toContain('val prefix = before.first?.takeIf');
  expect(bridge).toContain('val actual = accessibility.focusedInputSignature(id).first');
  expect(bridge).toContain(
    'actual == text || (accepted && prefix != null && actual == prefix + text)',
  );
});
