# Phone Control

Local Expo module (`@cherrystudio/phone-control`) powering Android APK device automation,
isolated virtual displays, native hardware-accelerated live PiP preview & direct multi-touch
control, Accessibility-backed UI observation and safety checks, floating status capsule controls,
and zero-PC wireless ADB pairing. iOS and non-APK store distributions (`play`, `china`) exclude
this native module via `scripts/withReportingAutolinking.js` and
`src/shared/utils/distributionCapabilities.ts`; `isPhoneControlAvailable()` returns `false` unless
both the distribution capability flag and native module binding are present.

On Android API 30+ (virtual displays require API 31+ with the persistent wireless ADB shell helper),
the native bridge coordinates:

- **Persistent shell helper & virtual display (`HelperHub`, `HelperHandoffProvider`,
  `PhoneControlHelperProcess`, `PhoneControlShellService`, `PhoneControlShellHelpers`,
  `VirtualDisplayShellBridge`)**:
  - Uses AIDL v4 (`PhoneControlProtocol.VERSION = 4`) gated on `Process.SHELL_UID`, calling-PID
    attestation, full multi-signer APK certificate pinning, and `INTERACT_ACROSS_USERS_FULL` with
    persisted rotating resume/USB nonces (`usb-start.sh` valid for 24 h).
  - Runs as a persistent shell daemon that survives app restarts via `ActivityManager` UID
    importance watching (releasing virtual displays and recovering muted audio on app exit without
    exiting the helper), and re-delivers automatically with backoff when Cherry restarts.
  - Creates isolated virtual displays with `OWN_DISPLAY_GROUP`, `OWN_FOCUS`,
    `STEAL_TOP_FOCUS_DISABLED`, `ROTATES_WITH_CONTENT`, `ALWAYS_UNLOCKED`, `TOUCH_FEEDBACK_DISABLED`,
    and `DISPLAY_IME_POLICY_LOCAL`, keeping only the virtual display awake (`DisplayAwake`),
    injecting gestures/strokes/multi-touch/keys directly via `InputManagerGlobal`, suppressing
    clipboard overlays (`SUPPRESS_CLIPBOARD_OVERLAY`), muting target-app audio (`AudioMuteLedger`),
    detecting/recovering main-screen spills (`MainScreenWatch`), and supporting non-destructive
    task handoff (`moveTask` / `topTaskId`).
- **Native live PiP & direct touch control (`AgentDisplay`, `PhoneControlPreviewView`)**:
  - Renders upright virtual display frames (`DisplayFrameGeometry` + `uprightDisplayFrame`)
    directly inside `PhoneControlPreviewView` (`ExpoView`) via `PhoneControlDisplayRegistry` with
    adaptive cadence (0 fps idle, 10 fps preview, 30 fps interactive) and zero JS base64 frame
    copies.
  - Streams up to 5 simultaneous touch pointers directly to the virtual display via
    `StreamTouchTracker` (focus-safe deferred down, touch-slop deadzone, MOVE coalescing,
    guaranteed `ACTION_CANCEL` on focus loss/detach).
- **Wireless pairing, watchdog & boot recovery (`LocalAdbPortProbe`, `LocalAdbKeyStore`,
  `PhoneControlPairingNotifier`, `PhoneControlPairingScreen`, `PairingCodeReceiver`,
  `PhoneControlBootReceiver`, `PhoneControlPermissionGrant`)**:
  - Preserves Wi-Fi IPv4 host endpoints (`AdbEndpoint(host, port)`), runs a single
    `IMPORTANCE_HIGH` pairing channel with `GROUP_ALERT_SUMMARY` quiet standby, supports
    Accessibility auto-read & `RemoteInput` direct-reply retries, watches Wi-Fi / wireless
    debugging changes (`ContentObserver` + `NetworkCallback`), and repairs zombie Accessibility
    bindings via `WRITE_SECURE_SETTINGS` or boot recovery.
- **Window & content safety (`PhoneControlAccessibilityService`)**:
  - Enforces API 30+ version guards, respects user blocklist and protected packages, redacts
    password or `accessibilityDataSensitive` views without falsely flagging large non-password
    trees, assigns stable `@eN` interactive refs (`performRefAction`, `findSplashSkipTarget`,
    `clearFocusedText`), and enforces one-time `confirmationToken` + `expectedTargetBounds` +
    16×16 `visualGrid` anti-clickjacking verification.
- **OEM setup & floating capsule (`AndroidOemSetup`, `FloatingCapsuleOverlay`)**:
  - Supports Xiaomi/HyperOS, OPPO/OnePlus/Realme, vivo/iQOO, Huawei, Honor, Samsung, and Google
    developer/background intents (including `toggle_adb_wireless` fragment highlight).
  - Prefers `TYPE_ACCESSIBILITY_OVERLAY` (requiring no `SYSTEM_ALERT_WINDOW` when Accessibility is
    bound), passes injected gestures through (`passInjectedGesturesThrough`), conceals itself during
    API 30–33 screenshots (`conceal`), renders a clean running `pill` without a stop button, and
    docks takeover/confirmation prompts as a compact 48dp action bar.

Source invariants are covered by `modules/phone-control/__tests__/nativeContract.test.ts` and
backend/UI Jest suites. Native Kotlin compilation (including Release/R8 shrinking) and real OEM
device runs require a full Android build and physical device acceptance before release.
