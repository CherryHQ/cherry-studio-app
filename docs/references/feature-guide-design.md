# Feature Guide System

Status: **implemented; typecheck, unit tests, and device verification pending**. This document specifies the decoupled in-app feature guide and formal-release upgrade discovery engine. Static checks passed locally; typecheck, Jest tests, and iOS/Android light+dark device verification remain pending CI or explicit authorization.

## 1. Overview & Product Scope

Cherry Mobile already has two distinct surfaces at the edges of installation and update lifecycles:

- **First-use setup onboarding** ([Onboarding README](../../src/frontend/features/onboarding/README.md)) opens fresh installations into a single-screen hero login with an inline privacy policy checkbox, account sign-in, an optional custom BYOK provider setup entry, a private-deployment toggle, and **Set up later** before entering the main app (device permissions and background run guidance are handled on-demand outside onboarding).
- **Pre-update release dialog** ([AppUpdateDialog](../../src/frontend/appShell/appUpdate/AppUpdateDialog.tsx)) renders Markdown `ReleaseNotes` before the user downloads or installs an update.

Neither surface teaches users where key controls live inside the main interface after onboarding finishes, or highlights newly shipped capabilities after a formal app release update (including silent App Store / Google Play background updates where users never saw `AppUpdateDialog`). OTA updates are intentionally excluded from automatic guide triggering.

This design fills that gap with a **single unified, code-first guide engine** supporting two presentation modes:

| Mode | Visual Form | Primary Use Cases |
| --- | --- | --- |
| `spotlight` | Full-screen `scrim` mask with an animated vector cutout over the target control plus an anchored tooltip card | 2–3 step first-time core workflow tour on the main screen; 1–2 step high-impact home-screen highlight after a major update |
| `popover` | Non-blocking anchored tooltip card (`backdrop: 'none'`) attached to a target control without dimming or locking the screen | Secondary pages, drawers, contextual menus, and TipKit-style feature discovery that auto-invalidates once used |

### Explicit Non-Goals

- **No post-update "What's New" summary sheet or modal.** Pre-update release notes already live in [AppUpdateDialog](../../src/frontend/appShell/appUpdate/AppUpdateDialog.tsx). Pointing users directly at the real interactive control is lower friction and stays automatically accurate across themes, font scaling, and UI refactors.
- **No GIFs, Lottie animations, or static feature-tour screenshots.** Every guide renders live tokens and localized copy anchored to actual UI controls.
- **No third-party tour UI library** (such as `react-native-copilot`, `react-native-spotlight-tour`, or `rn-tourguide`). Cherry Mobile runs React Native `0.88.1` (New Architecture / Fabric) with `react-native-reanimated` `4.7.1`, `react-native-svg`, `uniwind`, and strict token enforcement in [Design Spec](../../DESIGN.md). Legacy tour packages rely on layout-mutating HOCs, JS-driven animations, or unmaintained Fabric measurement paths, and cannot satisfy `pnpm design:check`.
- **No remote CMS or dynamic script execution** in the initial design. Guide definitions are typed, compile-time catalogs shipped with the bundle and translated across all locales alongside the feature they describe.

---

## 2. Decoupling & Layer Architecture

The primary architectural goal is **strict isolation between business screens, guide orchestration, pure eligibility logic, and UI rendering**. Feature pages must never import guide state machines, storage engines, or overlay primitives; guide orchestration must never import feature pages or sibling app-shell gates directly.

```text
+-------------------------------------------------------------------------+
|  Composition Root: src/app/_layout.tsx (PostSplashOverlays)             |
|  Wires GuideStoragePort (cacheService) + Admission Signals + Catalog    |
+--------------------------+----------------------------------+-----------+
                           |                                  |
                           v                                  v
+--------------------------------------+   +------------------------------+
|  src/frontend/appShell/featureGuide/ |   |  src/frontend/features/**    |
|  - FeatureGuideProvider & Host       |   |  (Chat, Sidebar, Settings..) |
|  - GuideTargetRegistry (non-reactive |   |  Only imports narrow hooks:  |
|    Map<GuideTargetId, Entry>)        |   |  - useGuideTarget()          |
|  - guideCatalog.ts (declarations)    |   |  - useGuideScope()           |
|  - Public hooks for features         |   |  - recordGuideAction()       |
+-----------+--------------+-----------+   +--------------+---------------+
            |              |                              |
            | imports      | imports                      | imports ONLY
            v              v                              | narrow barrel
+-------------------+  +-------------------------------+  | (or via appShell
| @cherrystudio/ui  |  | src/shared/featureGuide/      |<-+  public root)
| components/       |  | - Pure TypeScript contracts   |
|  feature-guide/   |  | - Eligibility & version rules |
| - SpotlightOverlay|  | - Pure state reducer/FSM      |
| - GuidePopover    |  | - Zero React / RN / storage   |
+-------------------+  +-------------------------------+
                                    |
                                    v
                       src/shared/utils/releaseVersion.ts
                       (promoted from appUpdate/releaseVersion.ts)
```

### Layer Responsibilities & Dependency Rules

1. **`@cherrystudio/ui` (`packages/ui/src/components/feature-guide/`)**
   - Owns stateless/controlled visual primitives: `SpotlightOverlay` and `GuidePopover`.
   - Zero knowledge of versions, guides, persistence, routes, or `src/**` modules.
   - Reuses existing CherryUI layout and surface primitives: [anchored-panel-layout.ts](../../packages/ui/src/components/menu/anchored-panel-layout.ts), [MenuSurface](../../packages/ui/src/components/menu/menu-surface.tsx), [Portal](../../packages/ui/src/components/portal/portal.tsx), and [overlay-navigation-controller.ts](../../packages/ui/src/components/portal/overlay-navigation-controller.ts).
2. **`src/shared/featureGuide/`**
   - Pure TypeScript domain module: types, persisted state schema/migration, eligibility evaluation, version comparison, and transition reducer.
   - Zero React, React Native, MMKV, or SQLite imports; fully testable in Node/Jest with `fast-check`.
   - Uses `compareReleaseVersions` (promoted from [releaseVersion.ts](../../src/backend/services/appUpdate/releaseVersion.ts) to `releaseVersion.ts` under `src/shared/utils/` when Phase 1 lands).
3. **`src/frontend/appShell/featureGuide/`**
   - Thin runtime adapter bridging React Native measurements (`measureInWindow`), `GuideTargetRegistry`, the headless engine, and `@cherrystudio/ui`.
   - Holds target registrations in a mutable `Map` outside React state so mounting/unmounting 20+ targets across screens triggers **zero** React re-renders.
   - Never imports `src/frontend/features/**`, and never imports sibling app-shell modules directly (`privacy`, `appUpdate`, `backup`, `mcp`, `ssh`, `startup`).
4. **`src/frontend/features/**` (Business Pages)**
   - Attaches `useGuideTarget(targetId, options)` directly to existing interactive elements (returns `ref` + `collapsable={false}`, zero wrapper Views or HOCs).
   - Optionally calls `recordGuideAction(actionId)` when the user naturally performs an action (for example, opening the model picker or quoting a message), invalidating future guides for that action.
   - Secondary pages or drawers can declare `useGuideScope('settings')` or `useGuideScope('sidebar')` while focused so `popover` guides scoped to that surface can activate cleanly when the user visits it.

### Dependency Inversion at the Composition Root

All cross-cutting dependencies are injected as plain ports/signals by `src/app/_layout.tsx` (following [App Shell README](../../src/frontend/appShell/README.md) and [Code Organization](./code-organization.md)):

- **`GuideStoragePort`**: `{ read(): FeatureGuidePersistedState; write(next: FeatureGuidePersistedState): void }`, backed by `cacheService` under `PersistCacheSchema['feature_guide.state']` in [cacheSchemas.ts](../../src/shared/data/cache/cacheSchemas.ts). Tests and Storybook pass an in-memory implementation.
- **`GuideAdmissionSignals`**:
  - `isStartupIdle`: from `useAfterStartupIdle(300)` (already used by `PostSplashOverlays` in `src/app/_layout.tsx`).
  - `isFirstUseAdmitted`: from `useFirstUseAdmission() === 'admitted'`.
  - `hasCompletedOnboarding`: derived from preference `'app.onboarding.status'` (`'completed' | 'skipped'`) or existing-install baseline.
  - `isBlockingGateActive`: `privacyPending || requiredUpdatePending || hasActiveNavigationOverlays`.
  - `currentVersion`: normalized from `Application.nativeApplicationVersion ?? Constants.expoConfig?.version`.
  - Formal release versions only — no OTA revision tracking is used.
- **Overlay Arbitration**: Reuses `OverlayNavigationProvider` ([overlay-navigation-controller.ts](../../packages/ui/src/components/portal/overlay-navigation-controller.ts)). `FeatureGuideHost` subscribes to `overlayNavigation.subscribe(...)` so it never triggers while any dialog, sheet, or menu is open, and registers its own active guide with `useNavigationOverlay(isActive, dismiss)` so incoming deep links or navigation handoffs (`prepareForNavigation()`) dismiss an active guide cleanly without coupling `featureGuide` to `PrivacyConsentDialog`, `AppUpdateDialog`, `BackupDialog`, `McpInteractionDialog`, or `SshAuthenticationDialog`.

---

## 3. Public Interfaces & Data Contracts

### 3.1 Pure Domain Contracts (planned `src/shared/featureGuide/` → `types.ts`)

```ts
export type GuidePresentationMode = 'spotlight' | 'popover';
export type GuideShape = 'rounded' | 'pill' | 'circle';
export type GuideAudience = 'new-user' | 'upgraded-user' | 'all';
export type GuidePlacement = 'auto' | 'above' | 'below';

/** Compile-time registry of anchorable controls across the app. */
export type GuideTargetId =
  | 'chat.composer_plus'
  | 'chat.model_selector'
  | 'chat.sidebar_toggle'
  | 'chat.voice_button'
  | 'sidebar.agents_entry'
  | 'settings.mcp_entry';

/** Organic user actions that satisfy and suppress related guides. */
export type GuideActionId =
  | 'composer.plus_opened'
  | 'chat.model_switched'
  | 'sidebar.opened'
  | 'chat.voice_used';

/** Route or surface scope in which a guide is eligible to appear. */
export type GuideScopeId = 'chat' | 'sidebar' | 'settings';

export type GuideStepDefinition = {
  id: string;
  targetId: GuideTargetId;
  titleKey: string;
  bodyKey: string;
  shape?: GuideShape;
  padding?: number;
  placement?: GuidePlacement;
  /**
   * When true (spotlight mode), tapping inside the cutout forwards the touch
   * to the underlying control and advances/completes the step.
   */
  allowTargetPress?: boolean;
  /** Optional named pre-step preparation hook resolved by appShell. */
  prepareKey?: string;
};

export type GuideDefinition = {
  id: string;
  mode: GuidePresentationMode;
  audience: GuideAudience;
  scope: GuideScopeId;
  /** Formal app release version introducing this guide (inclusive). */
  minVersion: string;
  /** Optional upper formal release version that still auto-triggers this guide. */
  maxVersion?: string;
  /** Higher priority wins when multiple guides qualify in the same version. */
  priority: number;
  /** If any listed action was already recorded, this guide never auto-triggers. */
  invalidateOnActions?: readonly GuideActionId[];
  steps: readonly GuideStepDefinition[];
};

export type FeatureGuidePersistedState = {
  schemaVersion: 1;
  /** Highest formal release version baseline already reconciled on this install. */
  lastSeenVersion: string | null;
  /** Formal-release upgrade guide IDs queued across one or more missed versions. */
  pendingGuideIds: string[];
  /** Map of guideId -> version in which it was completed or superseded. */
  completedGuides: Record<string, string>;
  /** Map of guideId -> epoch ms when explicitly skipped/dismissed. */
  dismissedGuides: Record<string, number>;
  /** Deduplicated organic actions performed by the user. */
  recordedActions: GuideActionId[];
};
```

### 3.2 Persist Cache Addition (`src/shared/data/cache/cacheSchemas.ts`)

All feature-guide persistence lives under **one** fixed key in `PersistCacheSchema` (MMKV-backed, synchronous reads, zero cold-start flicker):

```ts
// Added to PersistCacheSchema in Phase 1:
'feature_guide.state': FeatureGuidePersistedState;

// Added to DefaultPersistCache:
'feature_guide.state': {
  schemaVersion: 1,
  lastSeenVersion: null,
  pendingGuideIds: [],
  completedGuides: {},
  dismissedGuides: {},
  recordedActions: [],
},
```

Keeping all guide state under one atomic JSON-serializable record avoids MMKV key proliferation and makes version reconciliation, reset-all debugging, and backup/migration deterministic.

### 3.3 Feature-Facing Hook Contracts (planned `src/frontend/appShell/featureGuide/` → `index.ts`)

```ts
export type UseGuideTargetOptions<TView = View> = {
  shape?: GuideShape;
  padding?: number;
  /** Disabled targets are ignored without unmounting the component. */
  enabled?: boolean;
  /** Preserve any existing ref the component already uses. */
  existingRef?: Ref<TView>;
  /** Optional callback to scroll the target into view before measurement. */
  scrollIntoView?: () => Promise<void> | void;
};

/**
 * Returns `{ ref, collapsable: false }` to attach directly to the host View/Pressable.
 * Does not wrap the component or trigger re-renders in the calling screen.
 */
export function useGuideTarget<TView = View>(
  targetId: GuideTargetId,
  options?: UseGuideTargetOptions<TView>,
): { ref: RefCallback<TView>; collapsable: false };

/** Marks a secondary scope (for example, `'sidebar'` or `'settings'`) active while focused. */
export function useGuideScope(scope: GuideScopeId, active?: boolean): void;

/** Records an organic user action so matching contextual guides auto-invalidate. */
export function useRecordGuideAction(): (actionId: GuideActionId) => void;

/** Explicit replay and debug controller for Settings ("Replay Feature Guide") & Storybook. */
export function useFeatureGuideController(): {
  startGuide: (guideId: string) => void;
  dismissActiveGuide: () => void;
  resetAllGuides: () => void;
};
```

### 3.4 CherryUI Component Contracts (`packages/ui/src/components/feature-guide/`)

```ts
export type SpotlightRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius: number;
};

export type SpotlightOverlayProps = {
  visible: boolean;
  rect: SpotlightRect | null;
  allowTargetPress?: boolean;
  onBackdropPress?: () => void;
  onTargetPress?: () => void;
  testID?: string;
};

export type GuidePopoverProps = {
  visible: boolean;
  anchor: { pageX: number; pageY: number; width: number; height: number } | null;
  placement?: 'above' | 'below' | 'auto';
  title: string;
  body: string;
  stepIndex?: number;
  totalSteps?: number;
  primaryLabel: string;
  secondaryLabel?: string;
  onPrimaryPress: () => void;
  onSecondaryPress?: () => void;
  onRequestClose: () => void;
  backdropMode: 'none' | 'passthrough';
  testID?: string;
};
```

---

## 4. Trigger Arbitration, Lifecycle & Version Matrix

### 4.1 Startup & Gate Sequencing

The feature guide never competes with splash dismissal, onboarding, privacy consent, or mandatory/available update prompts. It activates only at the tail of the startup pipeline:

```text
Native Splash
  └─> AppBootstrapGate
        └─> FirstUseAdmissionProvider (onboarding if status === 'unseen')
              └─> PrivacyConsentGate
                    └─> AppUpdateProvider / AccountSessionGate
                          └─> useAfterStartupIdle(300)
                                └─> OverlayNavigation.hasOverlays() === false
                                      └─> FeatureGuideHost (evaluates at most 1 guide)
```

### 4.2 Version & Audience Decision Matrix

| Scenario | Persisted Baseline Before Launch | Eligibility Result | Persisted State Mutation |
| --- | --- | --- | --- |
| **Fresh install finishes onboarding** | `lastSeenVersion === null`, `onboarding.status` transitions from `'unseen'` to `'completed'` or `'skipped'` | Stamp `lastSeenVersion = currentVersion` first; **suppress all `upgraded-user` guides**; trigger `new-user` `spotlight` tour | `lastSeenVersion` = `currentVersion`, `pendingGuideIds` = `[]` |
| **Veteran user upgrading from pre-guide release** | `lastSeenVersion === null`, `onboarding.status !== 'unseen'` | Treated as upgraded baseline, **never** runs `new-user` tour; queues `upgraded-user`/`all` guides for `currentVersion` | `lastSeenVersion` = `currentVersion`, `new-user` guides marked completed |
| **Normal single-version upgrade (`0.7.2 → 0.8.0`)** | `lastSeenVersion === '0.7.2'` | Queues all `upgraded-user`/`all` guides with `0.7.2 < minVersion <= 0.8.0` | Reconciles `lastSeenVersion = '0.8.0'` and appends to `pendingGuideIds` |
| **Multi-version jump (`0.7.2 → 0.9.0`)** | `lastSeenVersion === '0.7.2'` | Queues **all** missed formal-release guides in chronological order (`minVersion` asc, `priority` desc). Eligible `spotlight` guides for the current scope run as **one continuous batched session** with a version badge (`v0.8.0`, `v0.9.0`) and same-target deduplication (newer guide wins); guides whose steps are all deduplicated out are recorded as superseded; `popover` guides for secondary screens stay queued in `pendingGuideIds` until visited | Incremental per-guide completion as each guide's final step advances; Skip dismisses remaining guides in the active scope while preserving other scopes |
| **Bugfix-only release (`0.8.0 → 0.8.1`)** | `lastSeenVersion === '0.8.0'`, no guides match `0.8.1` | Zero UI shown; silent update of baseline | `lastSeenVersion = '0.8.1'` |
| **Feature already discovered organically** | `recordedActions` contains any `invalidateOnActions` entry for a guide | Guide is filtered out and removed from `pendingGuideIds` before measuring or rendering | Marked completed silently |
| **Manual replay from Settings → About** | Any persisted state | Bypass auto-trigger cooldown and `completedGuides` filter for the explicitly requested `guideId` | Does not erase unrelated records |

### 4.3 Coordinator State Machine & Anti-Fatigue Invariants

```text
[idle]
  |-- eligible guide selected & target registered --> [preparing] (optional prepareKey / scrollIntoView)
  |-- prepare succeeds -----------------------------> [measuring] (measureInWindow via useNextFrame)
  |-- rect valid (width > 0 && height > 0) ---------> [presenting] (locks session cooldown)
  |-- user taps Next / Target / Skip / Back --------> [transitioning]
  |     |-- more steps remain ----------------------> [preparing] (next step)
  |     |-- final step or dismissed ----------------> [idle] (persists completion/dismissal)
  +-- target missing / timeout / route change ------> [idle] (skips step or aborts cleanly)
```

**Anti-fatigue invariants:**

1. **One active guide at a time**: `FeatureGuideCoordinator` never stacks two guides or opens a guide while `overlayNavigation.hasOverlays()` is true.
2. **One auto-triggered spotlight per cold start**: Even if both a `new-user` step and a secondary feature exist, at most one `spotlight` tour auto-runs per app launch.
3. **Never re-prompt dismissed guides**: Tapping "Skip" or dismissing via hardware back records `dismissedGuides[guideId]`, preventing automatic re-display.

---

## 5. Rendering, Touch Arbitration, Motion & Accessibility (Fabric / Reanimated 4)

### 5.1 `SpotlightOverlay` Vector Mask & Color Contract

- Rendered inside CherryUI's root `<Portal>` (backed directly by `Portal.Provider` / `PortalHost` outside `Portal.AccessibilityBoundary` with `pointerEvents="box-none"`, after `heroui-native` retirement) rather than an iOS `Modal` when `allowTargetPress` is enabled, so touches inside the cutout can reach the real underlying native/RN button without coordinate re-dispatch hacks. For mounted content that simply needs touch/accessibility suppression, `@cherrystudio/ui/layout` also provides `OverlayLayer`.
- **Mask implementation**: Full-screen `<Svg pointerEvents="none">` with `<Defs><Mask id="spotlight-mask">` containing a white `<Rect>` (full viewport) and a black `<AnimatedRect>` (Reanimated `createAnimatedComponent(Rect)` driven by `useSharedValue` for `x`, `y`, `width`, `height`, `rx`, `ry`).
- **Scrim color**: The masked overlay `<Rect>` uses `useThemeColor('scrim')` from [use-theme-color.ts](../../packages/ui/src/utils/use-theme-color.ts) (exported by `@cherrystudio/ui/utils`, so `packages/ui/src/components/feature-guide/` consumes it directly within CherryUI). **Zero color literals** are permitted anywhere in `feature-guide`, preserving `pnpm design:check` and light/dark parity under [Design Spec](../../DESIGN.md).
- **Cutout shapes**:
  - `'rounded'`: `rx = ry = 12` (or token-derived radius + padding).
  - `'pill'`: `rx = ry = height / 2`.
  - `'circle'`: square bounding box around max(width, height) with `rx = ry = size / 2`.

### 5.2 Touch Arbitration (4-Strip Blocker Geometry)

Because the `<Svg>` mask itself has `pointerEvents="none"`, touch interception is handled by **4 invisible `<Pressable>` blocker regions** surrounding the cutout rect (`top`, `bottom`, `left`, `right`), plus an optional cutout overlay `<Pressable>` when `allowTargetPress` is `false`:

```text
+-----------------------------------+
|            Top Blocker            |
+--------+-----------------+--------+
|  Left  |  Cutout Region  | Right  |
|Blocker | (passthrough or |Blocker |
|        |  step-advance)  |        |
+--------+-----------------+--------+
|          Bottom Blocker           |
+-----------------------------------+
```

- **When `allowTargetPress: true`**: No view covers the cutout region; the user taps the actual underlying button, which fires its normal `onPress` handler while a lightweight wrapper or `recordGuideAction` listener advances or completes the guide.
- **When `allowTargetPress: false`** (default): A transparent cutout `<Pressable>` sits over the cutout and calls `onTargetPress` (advancing to the next step), while tapping any of the 4 outer blockers triggers `onBackdropPress` (no-op or gentle dismiss depending on step config).
- On Android, if a target sits above an open keyboard, the host coordinates through `KeyboardMenuOverlay` / `OverKeyboardView` patterns established in [menu-overlay.tsx](../../packages/ui/src/components/menu/menu-overlay.tsx) or dismisses safely on keyboard transitions.

### 5.3 `GuidePopover` Layout & Surface

- Reuses [getAnchoredPanelLayout](../../packages/ui/src/components/menu/anchored-panel-layout.ts) for automatic `above` / `below` placement, safe-area inset clamping (`useSafeAreaInsets`), and horizontal bounds on both phones and wide/foldable windows.
- Renders inside [MenuSurface](../../packages/ui/src/components/menu/menu-surface.tsx) (`bg-popover` + `rounded-4xl` + native Liquid Glass support on iOS 26+ with opaque dark/light fallback). `MenuSurface` already wraps its content in `GestureTouchBarrier`, preventing Android gesture and drawer bleed-through.
- Typography and spacing strictly follow [Design Spec](../../DESIGN.md): `text-base font-semibold text-foreground` for the step title, `text-sm text-muted-foreground` for the 1–2 line description, `text-xs text-muted-foreground` for step progress (`1 / 3`), and CherryUI `Button` primitives for `Next` / `Done` / `Skip`.

### 5.4 Motion, Haptics & Accessibility

- **Motion**: Driven exclusively on the UI thread via Reanimated 4 `useSharedValue` (`transform`, `opacity`, and SVG `AnimatedRect` attributes). Entrance starts from `opacity: 0` + `scale: 0.94` (never `scale(0)`), using timing/spring curves from `@cherrystudio/ui/motion`. Under `useReducedMotion()` (`@cherrystudio/ui/motion-preferences`), transitions snap immediately (`duration: 0`).
- **Haptics**: Fires `triggerHaptic('selection')` from `@cherrystudio/ui/haptics` (which routes through CherryUI's hardware-tiered haptic engine governed by `HapticsPreferenceObserver`) strictly on explicit user step commit (`Next` / `Done` / target press), never on entrance animations or backdrop taps.
- **Accessibility & Platform**:
  - `SpotlightOverlay` announces the active step (`AccessibilityInfo.announceForAccessibility`) and sets `accessibilityViewIsModal` on the `spotlight` container so VoiceOver / TalkBack focus lands inside the popover instead of drifting behind the scrim.
  - `popover` mode remains non-modal (`accessibilityViewIsModal={false}`) so it never traps screen-reader focus or blocks primary workflows.
  - Hardware Back on Android is intercepted via `useNavigationOverlay` (or `useFocusedBackPress`) to dismiss the active guide cleanly before navigating back.
  - Listens to `Dimensions.addEventListener('change', ...)` and foldable posture updates (`useFoldRegionLayout` from `@cherrystudio/ui/layout`) to re-measure the target on rotation/split-screen changes, or dismisses if the target leaves the viewport.

---

## 6. Failure Resilience & Edge Cases

Per repository ESLint rules (`src/frontend/features` and `src/app` disallow raw `setTimeout`/`setInterval`/`requestAnimationFrame`), all asynchronous scheduling in `featureGuide` uses `createScheduledFlush` from `@/shared/utils/scheduling`, `createDebouncedAction` from `@/frontend/utils/scheduling`, and `useNextFrame` / `useAfterNextFrame`.

| Failure / Edge Case | Deterministic Behavior |
| --- | --- |
| **Target not mounted or hidden by `PolicyScope` / feature flag** | Re-check on next frame up to ~400 ms (bounded via `createScheduledFlush` / frame counter). If still absent or zero-sized, skip that step; if no valid step remains, abort tour silently to `idle` and never leave an orphaned scrim. |
| **Target inside a `ScrollView` / `LegendList`** | Step may declare `scrollIntoView` (resolved via `prepareKey` or target option); engine awaits `scrollIntoView()` before calling `measureInWindow`. |
| **Zero-size rect (`width === 0 \|\| height === 0`)** | Treated as unmeasurable; triggers bounded retry then skips step. |
| **Rapid route transition, drawer close, or incoming deep link** | `useNavigationOverlay` invokes `dismiss()`, immediately tearing down the overlay with zero exit deadlock (`prepareForNavigation()`). |
| **Concurrent dialog opens (`PrivacyConsent`, `AppUpdate`, `SSH`)** | `OverlayNavigation` notifies subscribers; `FeatureGuideHost` immediately yields/dismisses active non-critical guide and pauses eligibility until overlays clear. |
| **MMKV read/write failure** | `GuideStoragePort` catches storage errors, logs via `loggerService`, and falls back to an in-memory session record so the app never crashes or loops the same guide on every screen switch. |
| **Screen rotation / window resize / foldable hinge move** | `Dimensions` change listener triggers a one-frame re-measurement (`measureInWindow`); if the target disappears or crosses a fold boundary invalidly, the guide dismisses cleanly. |

---

## 7. Module Layout, Architecture Boundaries & Enforcement

### 7.1 Planned File Tree

All paths follow [Naming Conventions](./naming-conventions.md) (`kebab-case` under `packages/ui/**`, `PascalCase.tsx` / `camelCase.ts` under `src/`):

```text
packages/ui/src/components/feature-guide/
├── index.ts                      # Named exports: SpotlightOverlay, GuidePopover, types
├── spotlight-overlay.tsx         # Reanimated + SVG Mask + 4-strip touch blocker
├── guide-popover.tsx             # Anchored popover reusing getAnchoredPanelLayout & MenuSurface
└── __tests__/
    ├── spotlight-overlay.test.tsx
    └── guide-popover.test.tsx

src/shared/utils/
└── releaseVersion.ts             # Promoted from src/backend/services/appUpdate/releaseVersion.ts

src/shared/featureGuide/
├── index.ts
├── types.ts                      # GuideDefinition, GuideStepDefinition, FeatureGuidePersistedState
├── guideEvaluator.ts             # Pure version & audience eligibility + action invalidation
├── guideMachine.ts               # Pure state transitions (idle/preparing/measuring/presenting)
└── __tests__/
    ├── guideEvaluator.test.ts    # Unit + fast-check property tests
    └── guideMachine.test.ts

src/frontend/appShell/featureGuide/
├── README.md                     # Module ownership & public surface contract
├── index.ts                      # Narrow public API for features & composition root
├── guideCatalog.ts               # Declarative list of tours & contextual popovers
├── guideTargetRegistry.ts        # Mutable Map registry (zero React re-renders)
├── FeatureGuideProvider.tsx      # Context + GuideStoragePort + action recording
├── FeatureGuideHost.tsx          # Portal host rendering SpotlightOverlay / GuidePopover
├── useGuideTarget.ts             # Target registration hook with mergeRefs + collapsable={false}
├── useGuideScope.ts              # Scope focus registration for secondary screens
└── __tests__/
    └── FeatureGuideHost.test.tsx
```

### 7.2 Automated Boundary Rules

When implementation begins, extend [architectureBoundaries.test.ts](../../scripts/__tests__/architectureBoundaries.test.ts) and ESLint restricted-import rules to enforce:

1. `src/shared/featureGuide/**` cannot import `react`, `react-native`, `@cherrystudio/ui`, `src/frontend/**`, or `src/backend/**`.
2. `packages/ui/src/components/feature-guide/**` cannot import `src/**`.
3. `src/frontend/appShell/featureGuide/**` cannot import `src/frontend/features/**` or sibling app-shell gates (`privacy`, `appUpdate`, `backup`, `mcp`, `ssh`).
4. `src/frontend/features/**` can only import the public root `@/frontend/appShell/featureGuide` (never internal files such as `guideTargetRegistry.ts` or `FeatureGuideHost.tsx`).
5. Promote `releaseVersion.ts` from [src/backend/services/appUpdate/releaseVersion.ts](../../src/backend/services/appUpdate/releaseVersion.ts) into `src/shared/utils/` (re-exporting or updating callers in `appUpdate`) and register it alongside `featureGuide` in [Shared Building Blocks](./shared-building-blocks.md) in the same PR.
6. Update the drift-checked [UI Capabilities](./ui-capabilities.md) index in the same PR that exports `SpotlightOverlay` and `GuidePopover` from `@cherrystudio/ui/components`.

---

## 8. QA, Observability, Internationalization & Testing Strategy

- **Internationalization**: Follow [Internationalization](../guides/internationalization.md). Every `titleKey` and `bodyKey` lives under a `featureGuide.*` namespace and must be translated into all supported locales in the same change that introduces or updates a guide. Keep copy short (title ≤ 24 chars, body ≤ 2 lines) so popovers never clip under `FontSizeStep` 0/1/2.
- **Manual Replay & Diagnostics**:
  - Add a **"Feature Guide" / "Replay App Tour"** entry in Settings → About ([AboutScreen.tsx](../../src/frontend/features/settings/about/AboutScreen.tsx)) so users who skipped the tour can replay it anytime.
  - Expose `__DEV__`-only debug actions (reset `feature_guide.state`, simulate `lastSeenVersion`, trigger any `guideId`) to support local QA and Storybook inspection.
  - Record lightweight structured breadcrumb logs via `loggerService` (`guide_started`, `guide_step_skipped`, `guide_completed`, `guide_dismissed`) without logging user content.
- **Stable `testID` Contract** (for [Feature Map](../features/README.md) and `pnpm verify:device`):
  - `feature-guide-overlay` (spotlight mask container)
  - `feature-guide-popover` (tooltip card)
  - `feature-guide-next`
  - `feature-guide-skip`
  - `feature-guide-done`
- **Four-Layer Test Plan**:
  1. **Pure logic (`src/shared/featureGuide/__tests__`)**: Deterministic tests + `fast-check` property tests verifying cross-version multi-guide batching, same-target deduplication, incremental completion, fresh-install vs. veteran upgrade baselines, and action invalidation.
  2. **UI primitives (`packages/ui/src/components/feature-guide/__tests__`) + Storybook**: Layout placement, Reduce Motion behavior, theme token resolution, and 4-strip touch blocking.
  3. **Coordinator integration (`src/frontend/appShell/featureGuide/__tests__`)**: Mocked `GuideStoragePort` + `OverlayNavigationProvider` verifying startup gate ordering, missing-target fallback, and zero re-renders on `useGuideTarget` registration.
  4. **Device visual verification**: Inspect both light and dark themes (and Reduce Motion enabled) on iOS and Android via `pnpm verify:device`, per [Design Spec](../../DESIGN.md) and [Testing And CI](../guides/testing-and-ci.md).

---

## 9. Phased Implementation Plan

1. **Phase 1 — Headless Engine & Persistence Contract**
   - Promote `releaseVersion.ts` into `src/shared/utils/`.
   - Implement `src/shared/featureGuide/` (`types`, `guideEvaluator`, `guideMachine`) with full Jest + `fast-check` coverage.
   - Add `'feature_guide.state'` to `PersistCacheSchema` and `DefaultPersistCache` in [cacheSchemas.ts](../../src/shared/data/cache/cacheSchemas.ts).
2. **Phase 2 — CherryUI Visual Primitives**
   - Implement `SpotlightOverlay` and `GuidePopover` in `packages/ui/src/components/feature-guide/` reusing `getAnchoredPanelLayout`, `MenuSurface`, and `useThemeColor`.
   - Export both components from `@cherrystudio/ui/components` and update [UI Capabilities](./ui-capabilities.md) in the same PR (drift-checked).
   - Add Storybook stories covering `spotlight`, `popover`, shapes (`rounded` / `pill` / `circle`), light/dark themes, and Reduce Motion.
3. **Phase 3 — AppShell Adapter, Root Wiring & Boundary Enforcement**
   - Implement `src/frontend/appShell/featureGuide/` (`guideTargetRegistry`, `FeatureGuideProvider`, `FeatureGuideHost`, hooks).
   - Wire `FeatureGuideProvider` and `FeatureGuideHost` in `src/app/_layout.tsx` behind `PostSplashOverlays` / `useAfterStartupIdle(300)` and `OverlayNavigationProvider`.
   - Add boundary checks to [architectureBoundaries.test.ts](../../scripts/__tests__/architectureBoundaries.test.ts) and update [Shared Building Blocks](./shared-building-blocks.md).
4. **Phase 4 — Initial Guide Catalog, Replay Entry & Verification**
   - Define the initial `new-user` main-screen spotlight tour (2–3 steps) and attach `useGuideTarget` / `recordGuideAction` to the chosen controls.
   - Add multi-locale `featureGuide.*` translations, Settings → About replay entry, and `__DEV__` simulator controls.
   - Run `pnpm design:check`, `pnpm i18n:check`, `pnpm check:changed`, targeted Jest suites, and light/dark device verification.
