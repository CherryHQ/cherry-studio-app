# Phone Control

Local Expo module (`@cherrystudio/phone-control`) powering Android APK device automation,
isolated virtual displays, Accessibility-backed UI observation and safety checks, floating status
capsule controls, and zero-PC wireless ADB pairing. iOS and non-APK store distributions (`play`,
`china`) exclude this native module via `scripts/withReportingAutolinking.js` and
`src/shared/utils/distributionCapabilities.ts`; `isPhoneControlAvailable()` returns `false` unless
both the distribution capability flag and native module binding are present.

On Android API 30+ (virtual displays require API 31+ with wireless ADB shell helper), the native
bridge coordinates:

- **Window & content safety (`PhoneControlAccessibilityService`)**: Enforces API 30+ version guards,
  respects the user blocklist and protected system/settings/self packages, redacts password or
  `accessibilityDataSensitive` views, guards Android 12–13 full-display screenshots against active
  overlays while allowing passive edge system bars, and verifies editable input focus before and
  after clipboard paste fallback.
- **Detached shell helper & virtual display (`VirtualDisplayShellBridge`, `LocalAdbPortProbe`,
  `PhoneControlShellService`, `AgentDisplay`)**: Serializes mDNS discovery (with `MulticastLock`),
  pairs and connects over libadb/SPAKE2 with a 300ms TLS retry and on-device NIO local port scan
  fallback (`CNXN`/`STLS` probe), launches `PhoneControlHelperProcess` in its own session over AIDL
  with signature + nonce verification (15s handoff wait), stamps post-injection frame freshness
  thresholds, computes 16×16 pre-JPEG luma grids (`visualGrid`), and exposes `shutdown()` on reset.
- **Zero-PC notification & auto-read pairing (`PhoneControlPairingNotifier`,
  `PhoneControlPairingScreen`, `PairingCodeReceiver`)**: Reads pairing codes/ports directly from
  Settings when Accessibility is enabled (auto-returning to Cherry after connection), falls back to
  a `RemoteInput` notification after a 5s grace window, surfaces `notifications_unavailable`, and
  routes stale process-death replies to `$scheme:///tools/phone-control?pairing=retry`.
- **OEM setup & floating capsule (`AndroidOemSetup`, `FloatingCapsuleOverlay`)**: Provides
  best-effort OEM autostart/background/security settings intents (Xiaomi/HyperOS, OPPO/ColorOS,
  vivo/OriginOS, Huawei, Samsung) and an interactive status capsule anchored on
  `Display.DEFAULT_DISPLAY` that automatically hides while Cherry is in the foreground via
  `ActivityLifecycleCallbacks`, renders an icon-and-status running pill without a stop button, and
  docks takeover/confirmation prompts as a top-centered action bar.

Source invariants are covered by `modules/phone-control/__tests__/nativeContract.test.ts` and
backend/UI Jest suites. Native Kotlin compilation (including Release/R8 shrinking) and real OEM
device runs require a full Android build and physical device acceptance before release.
