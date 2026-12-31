# Development

After installing dependencies, run `pnpm architecture` to find page, service and contract owners
and check their [module boundaries](../references/code-organization.md).

Cherry Mobile is Cherry Studio's Expo and React Native client. It uses a custom development client
because it includes native modules; Expo Go cannot run this application.

## Requirements

- Node.js 24, matching pull request CI
- `pnpm@12.2.1`
- Xcode on macOS for iOS development, or Android Studio and the Android SDK for Android development

## Install

Clone the repository and install its dependencies:

```bash
git clone https://github.com/CherryHQ/cherry-studio-app.git
cd cherry-studio-app
pnpm install
```

The install stores a native copy of `prek` in Git's common directory, so removing the worktree
that installed the hooks leaves them usable. Older branches that run `prek install` can overwrite
the shared hooks. Bring the installer change into long-lived branches. For a one-off install on
an older branch, set `PREK_BINARY` for that command to the absolute `PREK` path shown in the
updated repository's generated `pre-commit` hook. If an older installer already overwrote the
hooks, run `pnpm run prepare` in an updated checkout with dependencies installed to restore them.

## Dependencies

Installs never write patched or built package output back into the shared pnpm store
(`sideEffectsCacheReadonly` in `pnpm-workspace.yaml`), so a bad install in one checkout cannot
contaminate other checkouts. Each checkout applies patches and runs dependency build scripts on a
clean install.

- Run one `pnpm install` at a time per checkout. Git hooks can start an install; wait for it before
  starting another. Concurrent installs in the same directory apply patches twice to the same files.
- `verifyDepsBeforeRun: warn` keeps `pnpm run` and `pnpm exec` from starting implicit installs.
  Install dependencies explicitly when they change. EAS already installs before fingerprinting;
  an implicit install during prebuild can reapply native patches and change that fingerprint.
- `virtualStoreDirMaxLength: 40` keeps patched dependency paths short enough to avoid
  [Prefab #187](https://github.com/google/prefab/issues/187), which misparses `=` in package paths.
  Keep the same setting on developer machines, GitHub build submitters, and EAS workers: native
  autolinking paths contribute to the runtime fingerprint even when dependency versions match.
  Do not override it with a different `PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH` in a shared build
  environment. Recreate dependencies from a clean `node_modules` when adopting this setting in an
  existing checkout; changing the configuration alone does not rename installed directories.
- Do not run `pnpm rebuild`, and do not rebuild packages listed in `patchedDependencies`: pnpm
  12.2.1 reapplies patches to already patched files.
- Repeated declarations in a patched file under `node_modules` mean a patch was applied twice.
  Delete that package's directory under `node_modules/.pnpm` and run `pnpm install --force`.
- Write patches that cannot apply twice. EAS runs another `pnpm install` after prebuild, and any
  install that is not a no-op re-applies patches in place. A patched file whose every hunk still
  matches after one application receives the change again, so insert next to lines the patch
  itself changes or that stay unique, not at the top of a file or between two functions.
  `scripts/__tests__/patchReapplication.test.ts` checks each registered patch.

### Navigation And Frame Callback Patches

The Screens patch checks the navigation item's minimization setter on iOS 27 before configuring
the bar (CHERRY-STUDIO-APP-63). The OS version alone does not guarantee the setter on every build.
Keep back items and other header updates independent of this optional feature. Retire the guard
when Screens handles the affected builds or they leave support. This requires a new iOS client.

Reanimated 4.8.1 can receive an activation or cleanup request for a callback missing from the UI
registry (CHERRY-STUDIO-APP-46). Both native bundle entry points use the registry check from
[upstream #11457](https://github.com/software-mansion/react-native-reanimated/pull/11457).
Remove the patch when the installed version includes that fix.

### Android Chat Scroll Interception

CHERRY-STUDIO-APP-3D crashed in Android's spline lookup while a new press interrupted a fling.
The Android 0.7.2 (358) crash in EAS Observe follows the same path through
`ReactScrollView.onInterceptTouchEvent` and `ClippingScrollViewDecoratorView.dispatchTouchEvent`.
Keyboard Controller's chat scroll wrapper checks the exact framework and React Native interception
frames on an array bounds exception. It restores the touch coordinates, stops the fling and consumes
the failed press once. Other exceptions propagate. Retire the native guard once the supported
platforms or React Native handle this lookup safely. In a new Android client, check a press during
inertia, the next drag, short conversations, and keyboard insets.

The same package also adapts Android chat scrolling in JavaScript. When a short conversation
absorbs part of the keyboard, the viewport moves less than the full keyboard height. In a
non-inverted list using `persistent`, dismissing the keyboard must only clamp the current
position to the shrinking range. A new message must not lift it again, and a deferred composer
shrink must not undo a later keyboard frame. Remove these two guards when the installed controller
passes the interleaved dismissal cases in `chatKeyboardAndroid.test.ts` without them.

### WebRTC Android Package Patch

`patches/react-native-webrtc@155.0.2.patch` registers `WebRTCModule` through React Native's
`BaseReactPackage` with `needsEagerInit=false`. Package discovery reads metadata without creating
the peer factory, EGL context, codecs or audio module; requesting `WebRTCModule` still creates the
same legacy native module. It does not advertise a TurboModule implementation. (The earlier R8
`Dav1dDecoderJni` exclusion hunk was retired on `155.0.2`, which ships `-dontwarn org.webrtc.**`
upstream.)

Remove the package-registration change when upstream supports lazy native registration. The installed
source and lockfile guards live in `scripts/__tests__/webRtcAndroidPackage.test.ts`. A new Android
binary is required; JavaScript lazy imports alone cannot defer native package initialization.

### Enriched Markdown Patch

`patches/react-native-enriched-markdown@1.2.0.patch` is the app's largest dependency patch: 93
files of native code, build-time vendoring scripts, and matching JavaScript and TypeScript (upstream
1.2.0 generates native codegen files at build time from `src/*NativeComponent.ts` instead of
shipping `ios/generated` or `android/generated`). An upgrade re-ports every native block below and
needs a native rebuild with iOS/Android device acceptance of paste, undo, selection, and
accessibility. Keep this table current when a block is added or retired; a block leaves when
upstream ships an equivalent.

| Block | Kind | Source | Upstream | Remove when |
| --- | --- | --- | --- | --- |
| Android selected-text clipboard size | Bug fix | 0.6.2 selected-text copy transaction failure | 1.2.0 retries plain text via `writeClip()`, but falls back to `super.onTextContextMenuItem()` when both fail (crashing API 26–27) and does not notify JS | Upstream consumes failed oversized copies without falling back to `TextView`, keeps the selection, and reports clipboard failures |
| Android input null, selection-range, and long-press guards | Bug fix | #973, #1015, Google Play 0.7.0 touch crashes | 1.2.0 guards only `Editor.performLongClick`; touch cursor/drag NPE and `ArrowKeyMovementMethod` `IndexOutOfBoundsException` paths are not upstream | Upstream guards the same touch and long-press crashes |
| Android measurement snapshot on the UI thread | Bug fix | #973, #1028 | Not upstream | Upstream measures on the UI thread |
| Android GFM split measurement and height reconciliation | Bug fix | Rendered Markdown could overflow its message row | 1.2.0 shares mutable measurement state and measures text with different span ordering from the view | Upstream isolates measurement state, uses insertion-ordered spans in layout and measurement, and reconciles Fabric height with mounted segments |
| Android GFM checkbox touches release parent interception | Bug fix | Refs #2200 | 1.2.0 releases link interception in `LinkLongPressMovementMethod`, but checkbox touches leave parent interception locked | Upstream releases the lock acquired by checkbox gestures |
| Android simple line breaking for live input and height measurement | Bug fix | Google Play 0.5.3 (204) input ANR | 1.2.0 forces high-quality paragraph optimization | Upstream uses simple line breaking in both input and measurement |
| iOS input measurement without main-thread waits | Bug fix | Duo startup and display-transition deadlock | [#582](https://github.com/software-mansion/enriched-markdown/pull/582) leaves input measurement unresolved | Upstream input layout consumes immutable text without waiting for the main thread |
| Serial streaming render worker and bounded pending text | Bug fix | #1022 and iOS render starvation under continuous input | Not upstream | Upstream serializes streaming renders and bounds queued work without starving visible updates |
| GFM streaming contrast and parse recovery | Bug fix | Streaming text and new blocks flash on each update | 1.2.0 couples progressive rendering to transparent fades | Upstream supports progressive layout at full contrast and retains content on parse failure |
| XDG download cache and signed YAML scanner fix in vendoring scripts | Build reliability / bug fix | #1586, local/CI cache | Tree-sitter YAML returns `-1` through plain `char`, and vendoring scripts do not share an XDG download cache | Upstream caches verified downloads in XDG and preserves signed failure statuses on unsigned-char targets |
| Atomic link overlap replacement | Bug fix | #1402 | Not upstream | Upstream replaces overlapping atomic links |
| iOS word detection after deletion | Bug fix | Sentry CHERRY-STUDIO-APP-5S | 1.2.0 searches using the pre-edit offset | Upstream bounds word searches to the post-edit string |
| Input link-label bracket and backslash escaping in both native serializers | Bug fix | Inline message quotes | Not fixed in 1.2.0 | Upstream emits escaped Markdown link labels without changing literal prose |
| iOS nested display math fitted to the column | Bug fix | #1484 | Not fixed in 1.2.0 | Upstream fits nested display math |
| Android horizontal scrolling, drawer-swipe touch guard, and shared height measurement for isolated display math in lists and quotes | Bug fix | #2132 | 1.2.0 leaves isolated math inside list text, estimates quote math height as a single line, and leaves overflowing math competing with the drawer gesture | Upstream segments isolated display math, measures it consistently in quotes, and cancels drawer swipes on touch-down |
| Android text math fitted to the paragraph column | Bug fix | #2132 | 1.2.0 measures math spans at intrinsic width even inside task lists and nested list items | Upstream fits over-wide math spans to the text column in both native layout and height measurement |
| Android 8.1 math accessibility | Bug fix | #1466 | 1.2.0 fixes table overlays via `ViewCompat`, but `MathContainerView` still uses API 28 `isScreenReaderFocusable` | Upstream uses `ViewCompat.setScreenReaderFocusable` on math blocks |
| Inline math beside CJK text, resolved before emphasis (shared enrmrkd) | Bug fix | #1837 | enrmrkd requires whitespace or punctuation around `$` and resolves it in the emphasis pass; remark-math, used by Cherry Studio desktop, does neither | Upstream enrmrkd delimits math at CJK neighbours and keeps math spans literal |
| iOS Markdown paste with asynchronous clipboard reads and one formatted edit | Bug fix | #1467, #1476, Sentry CHERRY-STUDIO-APP-3X and 3J | 1.2.0 processes programmatic replacements through the typing path | Upstream reads the clipboard asynchronously and commits the formatted paste in one edit |
| Table scrolling | Bug fix | #606 | Not upstream | Upstream scrolls wide tables |
| Android and iOS table cell and row copy | Product feature | #1639 | 1.2.0 copies the whole table | Upstream supports localized cell and tab-separated row copy |
| Android table touches cancel the pending drawer swipe | Bug fix | #1914 | 1.2.0 leaves the drawer eligible on touch-down | Upstream reserves drags starting on the table grid while allowing the parent list to scroll vertically |
| Android table and code block scrolling inside answer pages | Bug fix | #2989 | A parent pager can intercept the first horizontal move before an overflowing block starts to scroll | Upstream keeps horizontal drags in scrollable content until release and allows vertical scrolling and new outward drags at either edge |
| Android code-block context menu cancels ancestor gestures | Bug fix | #606 | Not upstream | Upstream cancels ancestor recognizers before showing the code-block menu |
| Native soft-keyboard submit and Send label on iOS and Android, plus hardware Return on iOS | Product feature | #1573, #1591, #1879 | Not upstream | Upstream supplies a submit event that preserves IME composition and explicit newlines |
| Native input custom edit actions at the caret and selection | Product feature | #1573, #1591 | 1.2.0 limits custom actions to nonempty selections | Upstream exposes custom actions in both insertion and selection menus |
| Link variant `icon` and `iconTint` (TS/NativeComponent spec, both platforms) | Product feature | #606 | Propose as an issue; upstream already has `icon` for context menus and admonitions | Upstream ships link icons |
| Input link presses with local text-range bounds (native recognizers, emitters, JS and NativeComponent spec) | Product feature | Inline message quotes, #1729 | Not upstream in 1.2.0 | Upstream exposes input link taps and their bounds without intercepting non-link caret taps |
| Table scrollbar that does not fade | Product customization | #606 | Not upstream | Never, unless the design changes |
| Generic `linkVariantUtils`, `!TARGET_OS_OSX` guard | Build compatibility | #606 | Not upstream | Upstream builds without them |
| Android GFM `BlockSlotLayer` `BOX_NONE` pointer events | Bug fix | #2612 | Not upstream in 1.2.0 | Upstream implements `ReactPointerEventsView` returning `PointerEvents.BOX_NONE` on `BlockSlotLayer` so RNGH gestures cancel touches in `EnrichedMarkdownInternalText` |

`scripts/__tests__/enrichedMarkdown*.test.ts` and `patchReapplication.test.ts` guard the installed
source text, not behavior.

Android live input and its height measurement use the same simple line-breaking strategy, matching
the platform's editing default. This avoids whole-paragraph line-break optimization on each edit.
The input measurement guard protects patch delivery; a new Android client still needs acceptance
with long drafts, paste, IME composition, and width changes.

`enrichedMarkdownInputLinkPress.test.ts` guards both published editor entry points and the native
link-press event delivery. Quote taps use platform tap recognition and retain ordinary text editing.
The app converts local editor text bounds into window coordinates for an anchored text popover;
sent-message references use the native press position because nested `Text` has no layout box.
Android input links use a native selection path clipped to the tapped line so soft-wrap boundaries
do not borrow the next line's caret position when calculating hit bounds.
The native serializers escape brackets and backslashes only inside link labels, preserving quote
snapshots containing those characters. `enrichedMarkdownAtomicLinks.test.ts` guards patch delivery;
the quote parser regression uses the native serialized format directly.
This patch requires a new development client. Device acceptance must cover taps at both ends of
short and wrapped quotes, keyboard open/closed, scrolling and cancelled taps, long-press selection,
atomic deletion, undo, and draft restoration on iOS and Android.

The iOS input publishes immutable text and layout attributes in Fabric state alongside a
thread-safe `EnrichedMarkdownTextInputMeasuredBounds` handle. Its layout node measures the snapshot
at the current width without calling the live view and stores the measured/max heights back into
that handle for `updateLayoutMetrics` and `maxContentHeight`; before the first native mount it uses
the same input parser and formatter on detached storage. Snapshot runs carry a private attribute so
Foundation cannot intern their copied paragraph styles with equal, mutable styles in the live
editor. Attachments carry only bounds and are materialized per measurement.

The [native input regression](../../scripts/__tests__/fixtures/enrichedMarkdownInputMeasurement.mm)
checks measurement while main is blocked, empty and trailing-newline heights, CJK/RTL/emoji,
width changes, mutable-source isolation, and concurrent measurement. Run it explicitly after
claiming an authorized, booted iOS simulator through the device workflow; set `IOS_SIMULATOR_UDID`
to that device's UDID. It does not boot a simulator or replace full application acceptance:

```bash
ENRICHED_IOS_DIR="$PWD/node_modules/react-native-enriched-markdown/ios"
IOS_SIMULATOR_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
mkdir -p .context/agent-self-testing
xcrun clang++ -std=c++20 -fobjc-arc -fblocks -target arm64-apple-ios17.0-simulator \
  -isysroot "$IOS_SIMULATOR_SDK" -I"$ENRICHED_IOS_DIR/input" -I"$ENRICHED_IOS_DIR/utils" \
  scripts/__tests__/fixtures/enrichedMarkdownInputMeasurement.mm \
  "$ENRICHED_IOS_DIR/input/ENRMInputMeasurement.mm" \
  -framework Foundation -framework UIKit -framework CoreGraphics \
  -o .context/agent-self-testing/input-measurement-test
xcrun simctl spawn "$IOS_SIMULATOR_UDID" "$PWD/.context/agent-self-testing/input-measurement-test"
```

A new iOS development client must also pass cold startup and repeated inner/outer-screen and fold
transitions, with multiline drafts, paste, undo, IME composition, mentions, and clearing/restoring
text. The standalone regression does not exercise Fabric state publication or the first-mount
parser/formatter integration.

### Gesture Handler Pressable Patch

`patches/react-native-gesture-handler@3.5.2.patch` preserves pending Android mouse clicks when the
inner long-press recognizer cancels while `requireToFail` is active and the pointer remains inside
the pressable's hit slop. The earlier Android `onTouchesUp` reset hunk was retired on `3.5.2`, where
upstream removed the premature `stateMachine.reset()`. The patch changes only the TypeScript source
and published JavaScript; it does not change native inputs.

Remove it when upstream preserves Android mouse clicks across inner long-press cancellation and the
real-state-machine regression in `context-menu-pressable.android.test.tsx` passes without the patch.
That suite covers callback ordering, cancellation, rearming, pressed feedback, and accessibility
activation; Android device acceptance still owns native arbitration.
`gestureHandlerPressablePatch.test.ts` and `patchReapplication.test.ts` guard installation and both
published entry paths.

### Worklets Bundle Mode

Both Gesture Handler entry points can emit the same worklet file. Rewriting it in place can
leave Metro reading an empty module and the app calling a missing export at startup. The Worklets
Babel plugin now writes a temporary file and renames it into place atomically.
`workletPublication.test.ts` checks that the published module stays readable during both
successful and failed rewrites.

### LegendList Item-Type Average And Prefix-Sum Patch

`patches/@legendapp__list@3.10.0.patch` preserves per-type average item sizes across type changes,
noise-filtered measurements, fixed/dynamic transitions, and cache clears, and forwards
`preferCachedSize` through multi-column `prepareColumnStartState` across all four published
`./react-native` JavaScript entry paths (`react-native.mjs`, `react-native.js`,
`react-native.web.mjs`, `react-native.web.js`). It does not change native inputs. (The earlier
user-drag scroll cancellation patch was retired on `3.10.0`, where upstream `cancelScroll` covers
`legendListDragCancel.test.tsx`.)

Remove it when upstream preserves item-type averages and prefix-sum totals and
`legendListTailTotalSize.test.tsx` passes without the patch. `patchReapplication.test.ts` guards
patch reapplication across all published entry paths.

### Android Offline Model Storage Patch

`patches/expo-modules-core@58.2.4.patch` includes `noBackupFilesDir` in Expo's canonical internal
storage roots. The offline voice model lives there to survive cache eviction without entering OS
backups. Upstream only recognizes `filesDir` and `cacheDir`; other paths fall back to `canRead()` /
`canWrite()` on the target itself. A new model directory or file therefore fails permission checks
before the download starts, and legacy cleanup of absent files fails for the same reason.

The patch preserves canonical path containment and the existing model location. Remove it when
upstream includes this private storage root. Changes to the patch select
`expoFilePermissions.test.ts` for the installed source and patch hash in `pnpm test:changed`.
[Ordinary PR checks](./testing-and-ci.md#pull-request-ci) check patch mappings and reapplication.
The installed-source check runs locally and in full CI. Verify first download, cancellation,
retry, deletion and download after deletion in a new Android package.

### iOS Main-Thread Sync Deadlock Patch

`patches/expo-modules-core@58.2.4.patch` also backports
[upstream #56127](https://github.com/expo/expo/pull/56127) (`sdk-58` commit `19769efda0`,
fixing [expo/expo#56125](https://github.com/expo/expo/issues/56125)). On iOS, Fabric synchronous
events (such as `ReservedRegionsView` calling `experimental_flushSync`) enter
`RuntimeScheduler_Modern::executeNowOnTheSameThread` and block the main thread inside
`coordinatedExecuteSynchronouslyOnSameThread_CAN_DEADLOCK` waiting for the JavaScript thread. That
coordinator pumps only tasks posted through `RCTUnsafeExecuteOnMainQueueSync`, not ordinary
`dispatch_get_main_queue()` blocks. When the JavaScript thread concurrently runs
`CoreModule.installOnUIRuntime` (loaded by `@expo/ui`), `ConstantsProvider.constants`,
`AppContext.findView`, or `DynamicSwiftUIViewType.cast`, `DispatchQueue.main.sync` deadlocks the
app until the iOS watchdog terminates it with `0x8BADF00D`.

Routing `CoreModule.installOnUIRuntime`, `performSynchronouslyOnMainActor`, and
`performSynchronouslyOnMainThread` through `RCTUnsafeExecuteOnMainQueueSync` while keeping the
`Thread.isMainThread` fast path lets React Native's main-thread coordinator pump the work without
blocking on `dispatch_get_main_queue()`. This requires `ios.buildReactNativeFromSource: true` in
`app.json` (which builds `ExpoModulesCore` from source instead of linking a precompiled
XCFramework) and a new iOS client build. Remove both iOS hunks when upgrading to
`expo-modules-core@58.2.5` or later. `expoIosMainThreadSync.test.ts` and
`patchReapplication.test.ts` guard the patch, lockfile hash, source-build setting, and the
already-upstreamed `RuntimeScheduler_Modern::clearQueues` / `JavaScriptRuntime.Scheduler`
deadlock fixes (`facebook/react-native#59298`, `expo/expo#54091`).

### Android Fetch Request Body Patch

`patches/expo@58.1.5.patch` writes byte-array request bodies through an Okio source, emitting
segments as they fill. OkHttp's byte-array body writes the whole payload into its buffered sink
before emitting, temporarily allocating another body-sized buffer. Google Play build 204 reported
an out-of-memory crash on that exact request-body write path.

The patch preserves body bytes, content type, content length, replayability, and null/empty-body
semantics. Its `NativeRequestTest` regression checks buffering bounds, bytes, metadata, and a second
write of the same body. Remove it when Expo streams byte-array request bodies without a full extra
buffer. Delivery requires a new Android client; native tests and large-body upload, cancellation,
and retry acceptance remain required before release.

### Pi Dependency Upgrades

The pinned Pi family includes scheduler/recovery behavior patches as well as mobile compatibility
adaptations. Before upgrading or retiring a hunk, use the
[maintained patch inventory](../references/agent/pi-durable-migration.md#maintained-patch-contracts).
Record the upstream replacement, compare persisted-input and recovery semantics, and retain
behavioral regressions alongside patch/hash guards. A patch that applies cleanly is not proof of
compatibility. Follow [Testing And CI](./testing-and-ci.md) and the active task's authorization for
checks and device acceptance; do not clear runtime storage to make an upgrade pass.

## Run

Build and install the development client for your target platform. Choose one:

```bash
pnpm ios
# or
pnpm android
```

After the development client is installed, start Metro with:

```bash
pnpm dev
```

The `ios`, `android`, and `dev` scripts select the development app identity. There is no root
application `build` script. AI and remote packages are consumed from npm.

Rebuild the development client after native dependency or native configuration changes. Ordinary
JavaScript and TypeScript changes reuse the installed client. Use `pnpm dev:clear` when the Metro
cache must be reset.

For workspace-specific ports and simulator/emulator sessions, follow
[Parallel Device Testing](./parallel-device-testing.md).

## Installation Packages And App Variants

Use `pnpm build:local --platform android` or `pnpm build:local --platform ios` to create local EAS
installation packages. Both default to development and load `.env` and `.env.local` into the build
process. See [Local EAS Builds](./local-builds.md) for native tools, output options, build profiles,
Sentry configuration, and [app variants](./local-builds.md#app-variants).

Development and preview packages do not report to Sentry, EAS Observe, or EAS Insights, or upload
build-time debug artifacts. The shared reporting registry controls production eligibility.
Sentry credentials are only needed for production monitoring.

## Validation And Contributions

Follow [Testing And CI](./testing-and-ci.md) for local validation and remote CI. The complete
repository type check, `pnpm typecheck`, runs TypeScript with `--noEmit` in the workspace packages
and app.

`pnpm analyze:webviews` builds the file preview and Mermaid pages in memory. It prints final asset
sizes and links to Rolldown reports for modules, duplicate packages and changes since the previous
run. Add `--devtools` for detailed Vite DevTools logs instead. Neither mode writes to `dist/`.

Read [Git Workflow](./git-workflow.md#pull-request-lifecycle) before preparing a pull request. The
[documentation index](../README.md) links to architecture, code organization, UI conventions, and
guides for extending the application.
