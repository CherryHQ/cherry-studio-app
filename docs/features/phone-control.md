# Android Phone Control

Android APK-only phone automation for operating third-party apps on either a background virtual
display (powered by zero-PC wireless debugging pairing or USB ADB handoff) or the main screen via
Accessibility Service, with risk-tiered user confirmation and human takeover controls.

## User Entry

- Built-in Tools -> Phone Control: `testID:plugins-builtin-tool-phoneControl` opens
  `/tools/phone-control` ([PhoneControlToolScreen](../../src/frontend/features/plugin/builtinTool/phoneControl/PhoneControlToolScreen.tsx))
  (only shown when Android APK Phone Control is enabled for the distribution profile).
- Enable switch & mode selection: `testID:phone-control-enable`, Accessibility Service settings
  shortcut (`tap testID:phone-control-open-accessibility`), and app blocklist entry
  (`tap testID:phone-control-blocked-apps`).
- Guided zero-PC pairing sheet & USB fallback: `testID:phone-control-open-wireless-debugging`,
  `testID:phone-control-pairing-code`, `testID:phone-control-pairing-port`,
  `testID:phone-control-connect-port`, `testID:phone-control-pair-and-connect`,
  `testID:phone-control-reset-pairing`, and `testID:phone-control-usb-refresh`.
- Chat execution overlay & confirmation: collapsed/expanded PiP (`testID:phone-control-pip-collapsed`,
  `testID:phone-control-pip-expanded`, `testID:phone-control-pip-closed`), direct preview takeover
  (`testID:phone-control-preview-takeover`), and conflict main-screen continuation
  (`tap testID:phone-control-resume-main`).

## Verification Driver

- Focused Jest suites cover the native contract, risk policy, safety guard, approval gate,
  operator loop, runtime keepalive/resume, pairing sheet, readiness gating, and chat overlay:

  ```sh
  pnpm exec jest --runInBand \
    modules/phone-control/__tests__/nativeContract.test.ts \
    src/shared/utils/__tests__/actionRiskPolicy.test.ts \
    src/backend/services/actionApproval/__tests__/ \
    src/backend/services/phoneControl/__tests__/ \
    src/backend/ai/agent/phoneControl/__tests__/ \
    src/backend/ai/agent/tools/__tests__/phoneControlTools.test.ts \
    src/frontend/features/plugin/builtinTool/phoneControl/__tests__/ \
    src/frontend/features/chat/__tests__/ChatScreen.test.tsx
  ```

- Device acceptance: Android development/production APK installed on Android 12–16 hardware
  (Play Store / store profiles exclude `@cherrystudio/phone-control` from autolinking); report
  hardware steps as `inconclusive` when run without an APK device build.

## Observable Acceptance

- Non-APK builds (Play / store profiles) omit `testID:plugins-builtin-tool-phoneControl`, omit
  `phone_list_apps` and `phone_run_task` from the tool catalog, and never mount the chat overlay.
- Enabling Phone Control without Accessibility Service (or without wireless shell connection in
  background virtual-display mode) keeps readiness in setup state and guides the user to grant
  the missing requirement before allowing task execution.
- Returning from Android Settings refreshes self-check readiness automatically; switching back from a
  pairing notification retry deep link (`$scheme:///tools/phone-control?pairing=retry`) reopens the
  pairing entry cleanly.
- In an interactive conversation, search, opening an article and typing in an empty editor
  should proceed without an extra approval. Verify the article content or the text on the review
  screen. A draft request must stop before publishing or saving.
- After a completed task, a failed lookup or refusal of a non-payment action, the chat can keep
  its virtual display. Hiding and restoring the preview preserves that display. The same chat
  and app can resume without reopening the app. Stopping the display, locking the device,
  blocking the app or disabling Phone Control releases it.
- A payment or unknown target requires individual confirmation or takeover. Confirmation expires
  after ten minutes. A changed payment target invalidates a prior approval.
- Tapping `testID:phone-control-preview-takeover` brings the target app to Display 0 for manual
  user input; resuming from the floating capsule returns to the virtual display or offers
  `tap testID:phone-control-resume-main` on app conflict.

## Known Pitfalls

- Accessibility Service is required in both foreground and background virtual-display modes so the
  native driver can verify window ownership, password fields, and safe full-display screenshots.
- Android 12 and early Android 13 wireless debugging discovery relies on Wi-Fi `MulticastLock`
  and OEM background execution policies (HyperOS/MIUI, ColorOS, OriginOS); OEM shell-input
  toggles may still block simulated taps until enabled in system settings.
- API 26–29 (`< 30`) devices remain blocked from Accessibility screenshot/multi-display calls by OS
  version guards so older phones never hit `NoSuchMethodError`.
