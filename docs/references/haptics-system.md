# Hardware-Tiered Interaction Haptics System

Cherry Studio Mobile adapts tactile feedback to each device's physical actuator so iOS Taptic Engine and modern Android linear resonant actuators (LRAs) deliver crisp, expressive cues while budget Android eccentric rotating mass (ERM / rotor) motors stay clean and free of muddy buzzing.

This document is the as-built architecture and audit reference for `@cherrystudio/ui/haptics`, its optional Android native motor probe in `modules/system-integration`, the user preference boundary, and wired product moments. Visual and motion rules live in [Design Spec](../../DESIGN.md#haptics) and [UI Development](../guides/ui-development.md).

## Architecture & Layer Boundaries

```mermaid
flowchart LR
  subgraph App["App Layer (src/)"]
    Pref["PreferenceSchema\nui.haptics.enabled"]
    Obs["HapticsPreferenceObserver\nsrc/frontend/appShell/haptics"]
    Settings["HapticsSetting\nSettings -> Appearance"]
    Moments["Product Moments\nComposer / ChatWorkspace /\nMessageActions / MessageDetail /\nBackgroundActivityBridge"]
  end

  subgraph UI["CherryUI Package (packages/ui/src/)"]
    Entry["haptics.ts\n(@cherrystudio/ui/haptics)"]
    Ctrl["haptics/controller.ts\n(Pure TS)"]
    Policy["haptics/policy.ts\n(Pure TS)"]
    Sched["haptics/scheduler.ts\n(Pure TS)"]
    Tier["haptics/hardware-tier.ts"]
    Driver["haptics/driver.ts\n(expo-haptics)"]
    Controls["UI Primitives\nSwitch / Section.SwitchItem /\nSlider / BottomSheet"]
  end

  subgraph Native["Native Module (modules/system-integration/)"]
    ProbeJS["haptics.ts\ngetNativeHapticsMotorTier()"]
    ProbeKt["HapticsCapability.kt\nVibrator.areAllPrimitivesSupported(...)"]
  end

  Settings --> Pref
  Pref --> Obs
  Obs -->|"setHapticsEnabled() / cancelHaptics()"| Entry
  Moments --> Entry
  Controls --> Entry
  Entry --> Ctrl
  Ctrl --> Policy
  Ctrl --> Sched
  Ctrl --> Tier
  Sched --> Driver
  Tier --> ProbeJS
  ProbeJS -. "optional native call" .-> ProbeKt
```

### Hard Boundary Invariants

1. **Zero `packages/ui -> src/` dependency inversion.** `packages/ui/src/haptics.ts` and all files under `packages/ui/src/haptics/` never import app stores, preference hooks, or i18n. The app layer pushes state downward via `setHapticsEnabled(enabled)` and `cancelHaptics()`.
2. **Pure-TS policy & scheduler core.** `packages/ui/src/haptics/types.ts`, `policy.ts`, `scheduler.ts`, and `controller.ts` import zero React, React Native, or Expo modules and are unit-tested deterministically with injected clocks and timers.
3. **100% backward compatibility.** Existing callers of `haptics.selection()`, `haptics.light()`, `haptics.medium()`, `haptics.success()`, `haptics.warning()`, `haptics.error()`, `haptics.trigger(...)`, `triggerHaptic(...)`, `PressHapticIntent`, and `HapticIntent` keep exact signatures and iOS mappings.
4. **No direct `expo-haptics` in app code.** Oxlint (`no-restricted-imports` + `cherry-haptics/no-press-in-trigger`) continues to route all product haptics through `@cherrystudio/ui/haptics` and blocks triggers inside `onPressIn`.
5. **No `packages/universal` edits.** Tactile execution is strictly a mobile UI/platform concern.

## Hardware Tier Detection & Older-Client Fallback

`HapticsHardwareTier` classifies devices into three tiers:

| Tier | Platforms / Conditions | Acoustic & Tactile Goal |
| --- | --- | --- |
| `'linear'` | All iOS devices (iOS 17+ Taptic Engine); Android API 30+ devices whose native probe confirms primitive support | Full crisp ticks, mechanical threshold detents, and multi-beat completion/attention/error rhythms |
| `'rotor'` | Android API < 30; Android API 30+ devices lacking linear primitives; **older Android dev clients** missing `getHapticsMotorCapability` | Suppress rapid ticks and slider detents; collapse multi-beat rhythms to clean single pulses with ERM settling cooldowns |
| `'none'` | Web, non-mobile runtimes, or Android devices where `Vibrator.hasVibrator()` is `false` | Complete no-op: zero native calls, zero timers |

### Android Native Probe (`modules/system-integration`)

- **Kotlin implementation:** `modules/system-integration/android/src/main/java/expo/modules/systemintegration/HapticsCapability.kt`, registered synchronously on `SystemIntegrationModule` via `Function("getHapticsMotorCapability") { HapticsCapability.detect(context) }`.
- **Vibrator resolution:**
  - API 31+ (`Build.VERSION_CODES.S`): `context.getSystemService(VibratorManager::class.java)?.defaultVibrator`
  - API 26–30: `context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator`
- **Primitive capability check:**
  - If `vibrator == null || !vibrator.hasVibrator()` -> `'none'`.
  - On API 31+ (`Build.VERSION_CODES.S`): `vibrator.areAllPrimitivesSupported(PRIMITIVE_CLICK, PRIMITIVE_TICK, PRIMITIVE_LOW_TICK)` -> `'linear'` when `true`, else `'rotor'`. (`PRIMITIVE_LOW_TICK` was added in Android 12 / API 31.)
  - On API 30 (`Build.VERSION_CODES.R`): `vibrator.areAllPrimitivesSupported(PRIMITIVE_CLICK, PRIMITIVE_TICK)` -> `'linear'` when `true`, else `'rotor'`.
  - On API < 30: `'rotor'`.
  - Any `RuntimeException` from OEM HAL quirks is caught and degrades to `'rotor'`.
  - Result is cached in `@Volatile private var cachedTier` so Binder is queried at most once per process.

### Older Dev-Client Safe Runtime Fallback

`modules/system-integration/haptics.ts` exports `getNativeHapticsMotorTier()`:

1. Looks up `requireOptionalNativeModule<SystemIntegrationNativeModule>('SystemIntegration')` inside `try / catch`.
2. Calls `native?.getHapticsMotorCapability?.()` using optional chaining.
3. Validates the return value is strictly `'linear' | 'rotor' | 'none'`; otherwise returns `null`.
4. `packages/ui/src/haptics/hardware-tier.ts` maps `null` on Android conservatively to `'rotor'`, guaranteeing that OTA updates running on older native development clients never throw and never buzz muddily on budget ERM motors.

## Complete Semantic Intent x Motor Tier Matrix

`resolveHapticPlan(intent, tier, options)` in `packages/ui/src/haptics/policy.ts` produces a deterministic `HapticPlan | null`.

`hasNativeNotificationPatterns` is `true` on iOS (where `UINotificationFeedbackGenerator` natively renders hardware-tuned multi-pulse `Success`, `Warning`, and `Error` waveforms on Taptic Engine) and `false` on Android (where `performAndroidHapticsAsync` triggers single system feedback constants).

| Intent | Interaction Meaning | `'linear'` (iOS Taptic Engine) | `'linear'` (Android LRA) | `'rotor'` (Android ERM / Fallback) | `'none'` | Bucket & Cooldown (`linear` / `rotor`) | Cancels In-Flight? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `selection` | Light discrete detent (switch, radio, tab, sheet detent) or `{ continuous: true }` (slider scrub) | 1 beat: `selectionAsync` | 1 beat: `Segment_Tick` (API 34+) / `Clock_Tick` (API < 34) | **Suppressed (`null`)** | `null` | `tick`: `0ms` discrete / `35ms` continuous; suppressed on rotor | No |
| `light` | Light tactile commit (button opt-in, voice start/stop, drawer settle, stop generation) | 1 beat: `ImpactFeedbackStyle.Light` | 1 beat: `Virtual_Key` | Suppressed if `{ continuous: true }`; else 1 beat: `Virtual_Key` | `null` | `tap`: `0ms` (`45ms` continuous) / `120ms` | No |
| `medium` | Weighty commit (`SlideToConfirm` detent, primary mode commit) | 1 beat: `ImpactFeedbackStyle.Medium` | 1 beat: `Context_Click` | 1 beat: `Context_Click` | `null` | `tap`: `0ms` / `120ms` | No |
| `threshold` | Physical gesture crossing (BottomSheet swipe-dismiss threshold, pull-to-refresh detent) | 1 beat: `ImpactFeedbackStyle.Rigid` | 1 beat: `Gesture_Start` (API 30+) / `Context_Click` (API < 30) | 1 beat: `Virtual_Key` | `null` | `tap`: `80ms` / `150ms` | No |
| `send` | Message dispatched from composer (button tap or Send on Enter) | 1 beat: `ImpactFeedbackStyle.Light` | 1 beat: `Virtual_Key` | 1 beat: `Virtual_Key` | `null` | `tap`: `40ms` / `120ms` | Yes |
| `complete` | AI reply completed while conversation is foreground-visible | **2 beats (light-then-firm):** `0ms Light`, `75ms Medium` | **2 beats (light-then-firm):** `0ms Virtual_Key`, `75ms Confirm` (API 30+) / `Context_Click` | **Collapsed to 1 beat:** `Confirm` (API 30+) / `Context_Click` (API < 30) | `null` | `complete`: `200ms` / `250ms` | Yes |
| `attention` | Foreground approval or question requiring user action | **3 beats (triple short pulse):** `0ms Light`, `65ms Light`, `130ms Medium` | **3 beats (triple short pulse):** `0ms Segment_Tick/Clock_Tick`, `65ms Segment_Tick/Clock_Tick`, `130ms Context_Click` | **Collapsed to 1 beat:** `Reject` (API 30+) / `Context_Click` (API < 30) | `null` | `alert`: `250ms` / `300ms` | Yes |
| `success` | Confirmed operation success (copy confirmation, model sync, export) | 1 beat: `NotificationFeedbackType.Success` | 1 beat: `Confirm` (API 30+) | 1 beat: `Confirm` (API 30+) | `null` | `complete`: `0ms` / `200ms` | Yes |
| `warning` | Soft limit / caution outcome | 1 beat: `NotificationFeedbackType.Warning` | 1 beat: `Reject` (API 30+) | 1 beat: `Reject` (API 30+) | `null` | `alert`: `0ms` / `200ms` | Yes |
| `error` | Confirmed operation or execution failure | 1 beat: `NotificationFeedbackType.Error` (native iOS multi-pulse error) | **3 beats (triple short pulse):** `0ms Virtual_Key`, `55ms Virtual_Key`, `110ms Reject` (API 30+) / `Context_Click` | **Collapsed to 1 beat:** `Reject` (API 30+) | `null` | `alert`: `0ms` / `200ms` | Yes |

### Android API-Level Primitive Mapping (`packages/ui/src/haptics/driver.ts`)

| `HapticPrimitive` | iOS (`expo-haptics`) | Android API >= 34 | Android API 30–33 | Android API < 30 |
| --- | --- | --- | --- | --- |
| `'selection'` | `selectionAsync()` | `Segment_Tick` | `Clock_Tick` | `Clock_Tick` |
| `'tick'` | `impactAsync(Light)` | `Segment_Tick` | `Clock_Tick` | `Clock_Tick` |
| `'light'` | `impactAsync(Light)` | `Virtual_Key` | `Virtual_Key` | `Virtual_Key` |
| `'medium'` | `impactAsync(Medium)` | `Context_Click` | `Context_Click` | `Context_Click` |
| `'threshold'` | `impactAsync(Rigid)` | `Gesture_Start` | `Gesture_Start` | `Context_Click` |
| `'complete-accent'` | `impactAsync(Medium)` | `Confirm` | `Confirm` | `Context_Click` |
| `'attention-rotor'` | `notificationAsync(Warning)` | `Reject` | `Reject` | `Context_Click` |
| `'success'` | `notificationAsync(Success)` | `Confirm` | `Confirm` | `undefined` (no-op) |
| `'warning'` | `notificationAsync(Warning)` | `Reject` | `Reject` | `undefined` (no-op) |
| `'error'` | `notificationAsync(Error)` | `Reject` | `Reject` | `undefined` (no-op) |

Note: On Android API < 30, `success`, `warning`, and `error` preserve the existing `undefined` no-op behavior so undocumented OS constants are never dispatched, while collapsed rotor patterns for `complete` and `attention` fall back cleanly to `Context_Click` via explicit primitives so API 26–29 devices still get one clean pulse when an answer completes or needs attention.

## Rhythm Timing & Cancellation Rules

Owned by `createHapticScheduler` in `packages/ui/src/haptics/scheduler.ts`:

1. **Zero-latency beat 0.** Any beat with `delayMs === 0` executes synchronously inside the trigger call on the exact commit frame—never deferred through `setTimeout(..., 0)`.
2. **Generation-token fencing.** Each scheduled pattern increments `activeSequenceId`. Delayed beats (`delayMs > 0`) check `sequenceId === activeSequenceId` before emitting and delete their timer handle upon firing.
3. **Immediate cancellation triggers:**
   - Calling `cancelHaptics()` / `haptics.cancel()` (e.g., user stops generation or cancels a turn).
   - Calling `setHapticsEnabled(false)` (disabling the Settings toggle stops any in-flight rhythm mid-pattern).
   - App moving away from `'active'` (`AppState` change in `HapticsPreferenceObserver`).
   - Triggering a higher-priority cue with `cancelsInFlight: true` (`send`, `complete`, `attention`, `success`, `warning`, `error`) when it passes cooldown gating.
4. **Cooldown isolation by bucket.** Cooldowns are tracked independently across `'tick'`, `'tap'`, `'complete'`, and `'alert'`. Rapid slider ticks never starve a send or completion cue; a recent `complete` never swallows an urgent `error` or `attention` cue. A cue dropped by cooldown does **not** cancel an already-running pattern.
5. **Failure isolation.** Driver exceptions and rejected Promises from `expo-haptics` are silently caught so unsupported devices or test environments never disrupt UI interactions.

## Preference Sync Boundary

- **Preference key:** `'ui.haptics.enabled'` in `src/shared/data/preference/preferenceSchema.ts`.
  - Type: `boolean`
  - Default: `true`
  - Listed in both `INHERITABLE_PREFERENCE_KEYS` (inherited when creating a new account/org profile on the same phone) and `DEVICE_LOCAL_PREFERENCE_KEYS` (preserved per physical device when restoring a backup from another device whose actuator differs).
- **Observer:** `HapticsPreferenceObserver` in `src/frontend/appShell/haptics/HapticsPreferenceObserver.tsx`, mounted once in `src/app/_layout.tsx` alongside `LanguagePreferenceObserver`.
  - Reads `usePreference('ui.haptics.enabled')` and pushes it into `setHapticsEnabled(enabled)`.
  - Listens to `AppState` `'change'` and calls `cancelHaptics()` whenever the app leaves `'active'`.
- **Settings UI:** `HapticsSetting` in `src/frontend/features/settings/appearance/components/HapticsSetting.tsx`, rendered in `AppearanceSettingsScreen.tsx` using the shared `PreferenceSwitchItem` (handles pending disablement, persistence rollback, and translated error toast).
- **Translations:** `settings.haptics.title` and `settings.haptics.saveFailed` translated directly in all 13 catalogs under `src/frontend/i18n/locales/*.json`.

## Wired Product Moments & Duplicate-Haptics Prevention

| Moment | File & Handler | Intent Fired | Duplicate-Haptics Prevention |
| --- | --- | --- | --- |
| **Chat send** (local, remote, team, painting; button tap & Enter-to-send) | `src/frontend/components/Composer/components/ComposerSurface.tsx` (`handleSend`, immediately after `beginSendAttempt()` succeeds) | `haptics.send()` | `ComposerAction` and `ComposerSend` emit no haptics; rejected/duplicate sends (`attemptId === null` or unready attachments) return before firing |
| **Stop generation** | `src/frontend/components/Composer/components/ComposerSurface.tsx` (`handleStop`) | `cancelHaptics()` then `haptics.light()` | `ComposerSend` only invokes `stop()`; cancels any lingering pattern before light commit |
| **AI reply completion (foreground visible)** | `src/frontend/appShell/haptics/useConversationHaptics.ts`, called from `ChatWorkspace.tsx` | `haptics.complete()` | Fires only on live `running`/`awaiting-*`/`finalizing` -> `completed` transition while `isFocused && AppState.currentState === 'active' && freshness.state === 'current'`; baseline on mount/scope-change never fires |
| **Approval / question arrival (foreground visible)** | `src/frontend/appShell/haptics/useConversationHaptics.ts` | `haptics.attention()` | Deduplicated within each snapshot update across `executions` (`awaiting-approval` / `awaiting-input`) and newly arrived pending `interactions`; mutually exclusive with `BackgroundActivityBridge` via `isBackgroundTaskVisible` |
| **Error arrival (foreground visible)** | `src/frontend/appShell/haptics/useConversationHaptics.ts` | `haptics.error()` | Fires only on live non-`failed` -> `failed` execution transition; prioritized over `attention`/`complete` so at most one cue fires per snapshot; historical error mounts stay silent |
| **Foreground attention (other background task)** | `src/frontend/appShell/backgroundActivity/BackgroundActivityBridge.tsx` | `haptics.error()` (`phase === 'failed'`) or `haptics.attention()` (`awaiting-approval` / `awaiting-answer`) | Guarded by `AppState.currentState === 'active' && !isBackgroundTaskVisible(...)` — never overlaps with `useConversationHaptics` on the visible conversation |
| **BottomSheet dismiss threshold & detent snap** | `packages/ui/src/components/bottom-sheet/bottom-sheet.tsx` (`handleIndexChange`) | `haptics.threshold()` on interactive swipe-down dismiss; `haptics.selection()` on interactive resize detent change | `threshold` fires strictly when `nextIndex === CLOSED_INDEX && open && dismissible && isPresented && !dismissStartedRef.current` — never on close button, scrim press, hardware back, controlled `open={false}`, or duplicate exit events; keeps `onPositionChange` unset on footerless sheets |
| **Copy confirmation (messages & code blocks)** | `src/frontend/features/chat/components/ChatWorkspace/context/AssistantMessageActionsProvider.tsx` (`copyAssistantMessage`) & `src/frontend/components/MessageDetail/MessageDetail.tsx` (`useCopyDetailText`) | `haptics.success()` on clipboard write success; `haptics.error()` on failure | `Button` defaults to `haptic={false}`; `AssistantMessageToolbar`, `UserMessageToolbar`, `MessageDetailSection`, and `CodeBlock` do not opt into press haptics on their copy buttons. Existing `PaintingBoardWorkspace`, `PaintingGenerationInfoSheet`, and `MessageTranslation` callers already own their own `haptics.success()` and are untouched |
| **Switches** | `packages/ui/src/components/switch/switch.tsx` (`Switch.handlePress`) & `packages/ui/src/components/section/section.tsx` (`SectionSwitchItem.onPress`) | `haptics.selection()` | `Switch` and `SectionSwitchItem` both render non-interactive `SwitchIndicator` (`pointerEvents="none"`, no `onValueChange`), never nesting one inside the other; callers do not fire haptics in `onValueChange` |
| **Sliders** | `packages/ui/src/components/slider/slider.tsx` (`Slider` wrapping `onValueChange`) | `haptics.selection({ continuous: true })` | Fires only when `!disabled && nextValue !== lastValue`; covers both iOS (`SliderControl.ios`) and Android (`SliderControl`) from one owner; suppressed completely on `'rotor'` motors; no `<Slider>` caller fires duplicate haptics |

## Files Changed

- `docs/references/haptics-system.md` (this architecture & audit spec)
- `docs/references/ui-capabilities.md` (updated `## Haptics` public exports table)
- `docs/references/shared-building-blocks.md` (updated haptics building-block entry)
- `DESIGN.md` (updated `### Haptics` semantic intent list and reference link)
- `modules/system-integration/android/src/main/java/expo/modules/systemintegration/HapticsCapability.kt`
- `modules/system-integration/android/src/main/java/expo/modules/systemintegration/SystemIntegrationModule.kt`
- `modules/system-integration/types.ts`
- `modules/system-integration/haptics.ts`
- `modules/system-integration/index.ts`
- `modules/system-integration/README.md`
- `modules/system-integration/__tests__/hapticsCapability.test.ts`
- `packages/ui/src/haptics/types.ts`
- `packages/ui/src/haptics/policy.ts`
- `packages/ui/src/haptics/scheduler.ts`
- `packages/ui/src/haptics/controller.ts`
- `packages/ui/src/haptics/hardware-tier.ts`
- `packages/ui/src/haptics/driver.ts`
- `packages/ui/src/haptics.ts`
- `packages/ui/src/haptics/__tests__/haptics-engine.test.ts`
- `packages/ui/src/__tests__/haptics.test.ts`
- `packages/ui/src/components/switch/switch.tsx`
- `packages/ui/src/components/section/section.tsx`
- `packages/ui/src/components/slider/slider.tsx`
- `packages/ui/src/components/bottom-sheet/bottom-sheet.tsx`
- `packages/ui/src/components/switch/__tests__/switch.test.tsx`
- `packages/ui/src/components/slider/__tests__/slider.test.tsx`
- `packages/ui/src/components/section/__tests__/section.test.tsx`
- `packages/ui/src/components/bottom-sheet/__tests__/bottom-sheet.test.tsx`
- `src/shared/data/preference/preferenceSchema.ts`
- `src/shared/data/preference/__tests__/preferenceUtils.test.ts`
- `src/frontend/appShell/haptics/HapticsPreferenceObserver.tsx`
- `src/frontend/appShell/haptics/useConversationHaptics.ts`
- `src/frontend/appShell/haptics/index.ts`
- `src/frontend/appShell/haptics/__tests__/hapticsAppShell.test.tsx`
- `src/app/_layout.tsx`
- `src/frontend/appShell/backgroundActivity/BackgroundActivityBridge.tsx`
- `src/frontend/components/Composer/components/ComposerSurface.tsx`
- `src/frontend/components/MessageDetail/MessageDetail.tsx`
- `src/frontend/features/chat/components/ChatWorkspace/ChatWorkspace.tsx`
- `src/frontend/features/chat/components/ChatWorkspace/context/AssistantMessageActionsProvider.tsx`
- `src/frontend/features/chat/components/ChatWorkspace/__tests__/ChatWorkspace.test.tsx`
- `src/frontend/features/settings/appearance/AppearanceSettingsScreen.tsx`
- `src/frontend/features/settings/appearance/components/HapticsSetting.tsx`
- `src/frontend/features/settings/appearance/components/__tests__/HapticsSetting.test.tsx`
- `src/frontend/i18n/locales/*.json` (all 13 locale catalogs)

## Audit Checklist

- [x] Pure-TS haptic policy, rhythm scheduler, and controller live under `packages/ui/src/haptics/` with zero React/RN/Expo imports
- [x] `packages/ui/src/haptics.ts` uses explicit named exports only (no `export *`) and preserves 100% backward compatibility
- [x] Zero `packages/ui -> src/` dependency inversion
- [x] `packages/universal` is completely untouched
- [x] Android native probe in `modules/system-integration` checks `hasVibrator()` and API-gated `areAllPrimitivesSupported(...)` with safe `'rotor'` fallback on older dev clients
- [x] `ui.haptics.enabled` preference defaults to `true`, is device-local + inheritable, syncs via `HapticsPreferenceObserver`, and exposes a clean switch in Settings -> Appearance
- [x] All 13 locale catalogs carry authentic, sorted translations with no placeholders
- [x] High-perception product moments wired on commit/detent frames only (never `onPressIn`) with zero duplicate haptics on nested pressables
- [x] Jest unit tests added for linear vs rotor filtering, toggle disablement, multi-beat rhythm timing & cancellation, native-probe fallback, observer/conversation hooks, Settings switch, and UI primitives

## Intentionally Skipped Checks

Per active task authorization guardrails, the following runtime/build commands were **not** executed and remain to be verified when authorized:

- `pnpm test` / `jest` (including `packages/ui/src/__tests__/haptics.test.ts`, `packages/ui/src/haptics/__tests__/haptics-engine.test.ts`, `modules/system-integration/__tests__/hapticsCapability.test.ts`, `src/frontend/appShell/haptics/__tests__/hapticsAppShell.test.tsx`, `src/frontend/features/settings/appearance/components/__tests__/HapticsSetting.test.tsx`, and existing UI/chat/preference suites)
- `pnpm typecheck` / `pnpm check:changed` / `pnpm i18n:check` / `pnpm ui:check-boundaries`
- Native Android Gradle compilation (`HapticsCapability.kt` / `SystemIntegrationModule.kt`) and development client rebuilds
- Physical-device tactile acceptance across iOS Taptic Engine, Android LRA (API 31+), Android ERM/rotor device, and older dev client without `getHapticsMotorCapability`
