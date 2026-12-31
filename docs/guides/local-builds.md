# Local EAS Builds

Use `pnpm build:local` to create an Android or iOS installation package on your machine. For a versioned release, follow [Native Releases](./cloud-releases.md). The local wrapper runs
`eas build --local`, defaults to the `development` profile, and forwards EAS build arguments.
`pnpm install` also generates the document preview page and the Mermaid renderer page through the
`postinstall` scripts of
[`@cherrystudio/file-preview-webview`](../../packages/file-preview-webview/README.md) and
[`@cherrystudio/mermaid-webview`](../../packages/mermaid-webview/README.md); EAS installs
dependencies the same way, so no separate build hook is needed.

| Build profile | Outbound reporting (Sentry / Observe / Insights) | Sentry source-map, R8 mapping, source-context, and debug-symbol uploads |
| --- | --- | --- |
| `development` / `development-simulator` | Disabled | Disabled |
| `preview` | Disabled | Disabled |
| `production` / `production-google-play` / `production-domestic-stores` | Enabled per service registry; Sentry additionally requires a DSN and current user consent | Enabled for Sentry; requires an upload token |
| `production-test` / `production-test-google-play` | Disabled (`REPORTING_ENABLED=false` disables Sentry initialization and removes its upload plugin, and excludes Observe and Insights from native autolinking) | Disabled (`SENTRY_DISABLE_AUTO_UPLOAD=true`) |

The shared [reporting registry](../../src/frontend/appShell/observability/reportingServices.json)
owns per-service build flags. Sentry uses immutable native metadata and rejects debug binaries.
The reporting autolinking plugin excludes Observe and Insights from non-production native projects,
including their automatic startup and background senders. Those builds also omit local Observe
metrics. Changing native reporting policy requires a new installation package. See [Observability](../../src/frontend/appShell/observability/README.md).

## Prerequisites

- Install the repository dependencies with Node.js 24 and `pnpm@12.2.1`.
- `pnpm install` installs the pinned EAS CLI (27.11.0) and local build plugin (27.11.0).
  Authenticate with `pnpm exec eas login`, or provide `EXPO_TOKEN` in the process environment.
- Install the native build tools for the selected platform: Xcode, CocoaPods, and fastlane for
  iOS, or the Android SDK, NDK and CMake for Android.
- Install stable Rust with Cargo on each native build machine, including the self-hosted Mac.
  Add the targets used by the selected build with `rustup target add`. The local EAS device
  profiles use `aarch64-apple-ios` and `aarch64-linux-android`. Apple Silicon simulators use
  `aarch64-apple-ios-sim` and Intel simulators use `x86_64-apple-ios`. Other Android ABIs
  require the corresponding Rust targets in [CMakeLists.txt](../../modules/voice-input/android/CMakeLists.txt).

[VoiceInput](../../modules/voice-input/README.md) links the shared Mandarin and Japanese Rust engine
during the native build. The first build needs access to GitHub and crates.io. The source archive
is cached under `$XDG_CACHE_HOME/cherry-studio-app/mili/` (default `~/.cache`). The script
verifies its SHA-256 and uses the upstream Cargo lockfile. English synthesis uses the
ONNX Runtime headers and binaries included in the pinned `@siteed/sherpa-onnx.rn` dependency.
Both platforms require a native client containing these bridges. Voice weights are downloaded
only on request in the app.

`pnpm-workspace.yaml` allows the `@sentry/cli` installation script so Sentry's upload executable is
available to native builds. It uses the platform package when available and can download the
binary as a fallback.

Local EAS builds still contact Expo for project information and managed signing credentials. They
do not use Expo's cloud build workers. See the
[Expo local build guide](https://docs.expo.dev/build-reference/local-builds/) for platform requirements
and limitations.

The wrapper starts the installed CLI with the current Node executable and supplies the installed
local plugin's executable path. It does not depend on a global `eas`, a personal npm cache path,
or a nested `npx` download. Invoke `pnpm build:local` directly; wrapping it in `npm exec --package`
can leak npm's package-selection settings into child tools. An explicit
`EAS_LOCAL_BUILD_PLUGIN_PATH` remains available for intentional upstream-plugin development.
Keep both pinned packages compatible: EAS CLI 27.11.0 uses `@expo/eas-build-job` 27.11.0, which
determines the local plugin version. Release workflows and `eas.json` require the same CLI version.

`@siteed/sherpa-onnx.rn`'s patched installation script verifies the pinned SHA-256 of the
prebuilt voice archive and caches it under `$XDG_CACHE_HOME/cherry-studio-app/sherpa-onnx/`
(`~/.cache` by default), replacing damaged files automatically. `pnpm install`, local EAS builds,
and release checkouts reuse that cache; `curl` retries stalled transfers after two minutes below
one byte per second. When upgrading Sherpa, update the pinned archive digest in
[the Sherpa patch](../../patches/@siteed__sherpa-onnx.rn@1.3.1.patch).

## App Variants

`app.json` holds the production defaults. `app.config.ts` selects the app identity using `PROFILE`,
which the EAS build profiles already set. The `development-simulator` profile inherits the
development identity. An unset `PROFILE` defaults to production; unknown values are rejected.

| EAS profile | App name | iOS / Android ID suffix | URL scheme |
| --- | --- | --- | --- |
| `development` | Cherry Studio Dev | `.dev` | `cherrystudio-dev` |
| `preview` | Cherry Studio Preview | `.preview` | `cherrystudio-preview` |
| `production` / `production-google-play` / `production-domestic-stores` / `production-test` / `production-test-google-play` | Cherry Studio | none | `cherrystudio` |

`production-test` and `production-test-google-play` inherit the `production` / `production-google-play` app identity (`com.cherryai.cherrystudio-app` / `com.cherryai.cherrystudio_app`, `cherrystudio://`), signing, and R8 optimization, but bind a dedicated EAS `test` environment (leaving existing EAS `development`, `preview`, and `production` environments untouched so local EAS builds never pull production server-side variables), isolate update channels (`test-apk`, `test-ios`, `test-google-play`), and set `APK_UPDATES_ENABLED=false`.

`production-google-play` inherits `PROFILE=production`. It changes Android's artifact format to
AAB without adding an app identity or runtime environment, and explicitly disables APK update
checks. The existing `production` profile creates public Android APKs with regional GitCode/GitHub update checks
and iOS IPAs with this feature disabled. Mac Studio stages the same archived public APK to GitHub and GitCode before publication.

`production-domestic-stores` also inherits the production identity and signing credentials, but
produces an APK on `production-domestic-stores` with APK installation disabled. Submit the same
store APK separately to HONOR, Xiaomi, OPPO, and vivo. See
[Domestic Android Store Updates](./domestic-store-updates.md); do not substitute the public APK.

The base IDs are `com.cherryai.cherrystudio-app` (iOS) and
`com.cherryai.cherrystudio_app` (Android). Widget identifiers and iOS App Groups follow the selected
variant. Each variant has independent app data; existing installations retain their previous identity
and their data is not automatically migrated to apps using the new IDs.

The `dev`, `start`, Storybook, `ios`, and `android` scripts select `PROFILE=development`. The `prebuild`
script also defaults to development, while preserving an explicitly set `PROFILE` (for example,
`PROFILE=preview pnpm prebuild --clean`). For preview or production, use direct Expo commands with the
same explicit `PROFILE` when building or starting Metro. When switching variants with existing generated
`ios` or `android` directories, regenerate them with `PROFILE=<profile> pnpm exec expo prebuild --clean`
before building; this replaces generated native projects, including any manual native edits.

These identity changes require new native builds. Each iOS variant needs
matching Apple app identifiers, widget identifiers, App Groups, and provisioning profiles. The EAS
project ID stays unchanged. Store uploads read the Android package and iOS bundle identifier from
`app.json`, but the App Store Connect Apple ID is `DEFAULT_ASC_APP_ID` in
`scripts/release/appStoreDirect.ts`. Before production submission, point it at the App Store Connect
app for the new production bundle identifier; `verify-store-credentials` fails when they disagree.

## App Icons

`app.json` uses `assets/icon-light.png` as the default iOS icon. It is copied directly from Cherry Desktop's
`build/logo.png`: opaque 1024 × 1024 artwork with the original red background and gradients,
without pre-rounded corners. `assets/icon-dark.png` keeps the original foreground gradients on a
transparent background so iOS can provide its dark background. iOS 18 and newer select the variant
from the user's Home Screen appearance, including automatic switching. Tinted appearances use
the system-generated treatment. See Apple's [icon asset guidance](https://developer.apple.com/documentation/xcode/configuring-your-app-icon).

Regenerate the dark icon with `pnpm exec tsx scripts/generateDarkAppIcon.ts`. The script clips the
original PNG with the desktop vector outline in `assets/icon-mark.svg`; it does not redraw or
replace the gradients. The mask is inset by three source pixels to remove edge antialiasing that
was blended into the original red background.

Android's `assets/adaptive-icon-monochrome.png` is a 1024 × 1024 white mark on transparency,
exported from `assets/icon-mark.svg`. The SVG contains the three mark paths from Cherry Desktop's
`src/renderer/assets/images/cherry-text-logo.svg`. The mark is centered by its visible bounds and
439.2 pixels tall to match the existing adaptive foreground's scale and stay inside the launcher
mask's safe area. On Android 13 and newer, supported launchers color this layer using the user's
wallpaper and light/dark theme when themed icons are enabled. Without that setting or launcher
support, Android displays the regular color icon; this is not an unconditional dark-icon switch.
See Android's [adaptive icon guidance](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive).
Launcher icon appearance is independent of the splash screen and the in-app theme setting.

Icon changes require a new native installation package; an EAS Update cannot replace launcher
icons. See the [Expo app icon guide](https://docs.expo.dev/develop/user-interface/splash-screen-and-app-icon/#app-icon).

## iOS HTTP Connections

Cherry accepts user-configured AI provider and MCP server addresses, including self-hosted HTTP
endpoints whose hosts are unknown at build time. `app.json` sets
`NSAppTransportSecurity.NSAllowsArbitraryLoads` to `true` so these connections can reach the server.
Prefer HTTPS with a valid certificate when configuring a public service.

Do not add `NSAllowsLocalNetworking`, `NSAllowsArbitraryLoadsForMedia`, or
`NSAllowsArbitraryLoadsInWebContent` alongside this setting: their presence makes iOS ignore
`NSAllowsArbitraryLoads`, which can block public HTTP endpoints with `NSURLErrorDomain -1022`.
See Apple's [ATS configuration rules](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowsarbitraryloads).
The separate local-network permission description and Bonjour service declarations remain required.
App Store review requires justification for this exception: users connect to their own servers,
including servers that do not support HTTPS.

ATS policy is embedded in the native installation package. Changing it requires a new iOS package;
an OTA update cannot change the policy in an existing installation.

## APK Update Distribution

Preview and production packages also include the EAS Update client for compatible code and asset
changes. Public Android APKs use `production-apk`, Google Play uses `production-google-play`,
domestic stores use `production-domestic-stores`, and iOS production uses `production-ios`;
preview uses `preview`. Existing installations need one new native package first. Development and
Storybook do not automatically fetch OTA updates. See
[Application Updates](./app-updates.md) for publication and runtime compatibility.

The native update channel selects the shared package-update strategy: `production-apk` checks
GitCode and downloads inside the app, `production-google-play` checks Play availability and opens
Play, and `production-ios` checks published App Store metadata and opens the store. Preview stays
disabled. Notifications and About share one state; native updates require an explicit user action.
See the [update infrastructure](../../src/backend/services/appUpdate/README.md).

`APK_UPDATES_ENABLED` is the existing build-time switch for APK installation capability. The Android
`production` profile sets it to `true`; `production-google-play` and `production-domestic-stores`
set it to `false`, excluding `REQUEST_INSTALL_PACKAGES`. Do not override it in shared EAS environments or upload the public APK
as a store artifact. The native installer independently checks the embedded channel.

`DOMESTIC_STORES_ENABLED` controls whether native generation includes the domestic update SDKs.
It defaults to `false`; production profiles inherit an explicit `false`, and only the domestic
Android profile sets `true`. Keep this flag in `eas.json` so build submission, native generation
and OTA fingerprinting use the same value instead of relying on the worker-only `EAS_BUILD_PROFILE`.

For an explicitly authorized development session, supply `APK_UPDATES_ENABLED=true` during both
the Android native build and Metro startup. Changing only Metro cannot add an installation
permission. The development package ID/signature must still match the update being installed;
a production APK cannot update the `.dev` application. Values must be `true` or `false`. The local
build wrapper's default remains development. Adding the native update module or changing permissions
requires a new native package; no OTA can supply them.

## Sentry Environment Variables

Development and preview builds do not need Sentry credentials. `app.config.ts` omits the Sentry
Expo plugin for these profiles, so their generated native projects have no Sentry upload hooks.
Runtime initialization also checks the profile; supplying a DSN does not enable their reporting.

For production monitoring, add these entries to the repository-root `.env.local`, filling in the
values for the Sentry project configured in `app.json`:

```dotenv
EXPO_PUBLIC_SENTRY_DSN=
SENTRY_AUTH_TOKEN=
```

- `EXPO_PUBLIC_SENTRY_DSN` is the public event-ingestion address embedded in the app. Reporting is
  enabled only for the production profile, with a DSN, current diagnostics consent, and outside
  development mode (`__DEV__`). Users enable reports in Settings → Privacy settings → Send anonymous
  error reports. Native consent/filtering changes require a new installation package; an OTA update
  cannot add `modules/crash-reporting` to an existing client.
- `SENTRY_AUTH_TOKEN` is a build-only credential used to upload source maps and debug symbols.
  Use a token with the source-map upload permissions for the configured Sentry project. Do not
  prefix it with `EXPO_PUBLIC_` or add it to app config.
- The production profile supplies `SENTRY_URL=https://sentry.io/` through `eas.json`, alongside
  the environment-sourced token. Sentry CLI 3.8.x deliberately discards a file-sourced URL when
  the selected token comes from a different source. Direct upload commands outside EAS must export
  `SENTRY_URL` with `SENTRY_AUTH_TOKEN` too. Keep the URL consistent with the Sentry plugin in
  `app.json`; the token stays outside source control.

The wrapper uses Node's env-file loader before starting EAS. Existing shell environment variables
take precedence over `.env.local`, which takes precedence over `.env`. Missing files are allowed;
values must be literal because Node's loader does not expand references such as `${OTHER_VAR}`.
The loaded variables are inherited by the local build process. `.env` and `.env.local` remain
excluded from Git and the EAS source archive; do not remove those ignore rules to pass credentials.
The wrapper does not load profile-specific files such as `.env.production.local`.

Choose local values for the intended build profile, or export them from your credential manager
before running the command. EAS also resolves its selected environment; variables with **Secret**
visibility must be supplied locally for local builds. Tag builds on Mac Studio receive the production secrets from the GitHub `local-release` environment.

## Build Commands

Build one platform at a time. Both commands default to the development client:

```bash
pnpm build:local --platform android
pnpm build:local --platform ios
```

Pass `--output /absolute/path/to/cherry-studio-0.1.0-android.apk` or
`--output /absolute/path/to/cherry-studio-0.1.0-ios.ipa` to choose the artifact location. Use the
release version without a leading `v` or date; preserve a prerelease suffix when one is specified.
The local wrapper does not generate filenames or archive directories automatically. For an iOS
simulator package, select `--profile development-simulator`; that profile produces a simulator
artifact rather than an IPA for a physical device.

To create a standalone preview package, select the existing preview profile:

```bash
pnpm build:local --platform android --profile preview
pnpm build:local --platform ios --profile preview
```

Preview and development bundles do not report to Sentry, even when the native dependency and a DSN
are present. For a tagged production version, the [release workflow](./cloud-releases.md) selects the
public APK, Google Play AAB and iOS profiles and uploads the verified packages from Mac Studio.

For production monitoring, provide a valid upload token and keep automatic uploads enabled. Do not
set `SENTRY_DISABLE_AUTO_UPLOAD` or `SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD` for a distributable
production build. Either one skips the Android R8 mapping, JVM source bundle, and native symbol
uploads; the first also skips JavaScript source maps. Missing or invalid upload credentials fail
the upload tasks.

On Mac Studio, the tag workflow enables the [production iOS symbol gate](./cloud-releases.md#ios).
It matches the exported IPA to original dSYMs, stages a recovery package, and requires Sentry
records for the main app, widget and share extension before the runner uploads the IPA.

EAS deletes a build's working directory when the build ends, so artifacts that were not uploaded
cannot be recovered later. Large uploads can be interrupted by the network. For a local production
build, keep the working directory and let failed uploads warn instead of failing the build, so a
retry does not use another build number:

```bash
EAS_LOCAL_BUILD_SKIP_CLEANUP=1 EAS_LOCAL_BUILD_WORKINGDIR=/absolute/path/to/workdir \
SENTRY_ALLOW_FAILURE=true pnpm build:local --platform android --profile production --output /absolute/path/to/app.apk
```

Before distributing that package, check the build log for upload warnings. An allowed failure exits
successfully, so Gradle can mark the mapping and source-bundle upload tasks `UP-TO-DATE` even when
the upload failed. Removing `SENTRY_ALLOW_FAILURE` and rerunning `assembleRelease` or `bundleRelease`
alone does not force those uploads to retry.

Keep the original sources, dependencies, and generated artifacts in the retained working directory.
Restore the original build environment, including local credentials and the selected profile's
`eas.json` environment overrides (`ANDROID_COMPRESS_NATIVE_LIBS=false` for Google Play). The APK's
update checks follow its native `production-apk` channel, not an environment variable. From
`<workdir>/build/android`, force the upload tasks to run with task-specific `--rerun` options:

```bash
pnpm exec eas env:exec production --non-interactive \
  "env PROFILE=production NODE_ENV=production EAS_BUILD=true EAS_BUILD_WORKINGDIR=/absolute/path/to/workdir/build \
  SENTRY_URL=https://sentry.io/ SENTRY_ALLOW_FAILURE=false SENTRY_DISABLE_AUTO_UPLOAD=false SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD=false \
  ./gradlew :app:uploadSentryProguardMappingsRelease --rerun \
  :app:sentryUploadSourceBundleRelease --rerun \
  :app:uploadSentryNativeSymbolsForRelease --rerun \
  -PreactNativeArchitectures=arm64-v8a -Dorg.gradle.jvmargs=-Xmx8192m"
```

These native upload task names apply to both APK and AAB Release builds. If the JavaScript upload
failed, also append its exact task path from the original build log,
`:app:createBundleReleaseJsAndAssets_SentryUpload_<release>_<dist>`, followed by `--rerun`, to the
same invocation. Replace placeholders with that build's values; do not use another build's version
or distribution number.

Use the task-specific [`--rerun` option](https://docs.gradle.org/current/userguide/command_line_interface.html#sec:builtin_task_options),
not the global `--rerun-tasks`, and do not clean or regenerate the native project. Dependencies must
reuse the retained build outputs. If those outputs are missing or must be regenerated, recover the
original artifacts before claiming the existing package's uploads are complete. Confirm that the
upload tasks actually execute without warnings, then match the original package's debug IDs to the
mapping, source bundle, native symbols, and JavaScript source map on Sentry. A successful Gradle exit
alone is not upload confirmation. Cloud builds keep no working directory: do not set
`SENTRY_ALLOW_FAILURE` for them.

Android production APKs and Google Play AABs enable R8 code optimization, obfuscation, and resource
shrinking. Development and preview keep R8 disabled. The production-only
`plugins/withAndroidReleaseOptimization/index.js` plugin selects `proguard-android-optimize.txt`;
`extraProguardRules` preserves source filenames and line information, and keeps Expo's `@Field`
and `@Required` record annotations: Expo converts records without introspection data by
reflection, and renamed annotations make those native calls reject their arguments. A local Expo
module that adds a dependency missing optional classes ships its own `consumerProguardFiles`
rules. R8 failures appear only when the affected native call runs, so a Release build must exercise
record-typed calls such as attaching a PDF to a chat, not just start. Sentry's Android Gradle
plugin uploads each build's `mapping.txt`, JVM source bundle (including local Expo modules), and
available native debug symbols/sources. Its embedded debug identifiers associate reports with
that build's artifacts; JavaScript source maps continue through the existing Sentry Metro/Gradle
integration. Keep the SDK's native release/dist values instead of overriding them in JavaScript.
For Android Hermes, the production upload task also scans debug information staged from the
release runtime classpath's resolved Hermes AAR. Its Prefab copy of `libhermesvm.so` has the
same ELF build ID as the stripped JNI copy in the APK or AAB. The staging task selects the
build's React Native architectures and writes beside the native merge task's output, outside
the packaged libraries. Check for debug information under that build ID when investigating
Hermes frames that stop at a React Native caller. The existing native-symbol upload retry
command above includes this staging step.

The same configuration plugin applies Sentry immediately after `com.android.application` in the
generated app module; Sentry's Expo plugin otherwise prepends it before the application exists.
Do not edit generated Gradle files to maintain this ordering.

Native source context retains Sentry CLI's default 1 MiB per-file limit. Oversized generated
Tree-sitter parsers, QuickJS amalgamation, and simdutf sources are intentionally omitted; native
symbols, R8 mappings, JVM/local-module sources, and JavaScript source maps remain enabled.
See [Android Build Maintenance](./android-build-maintenance.md) for the coverage decision,
dependency patch migration, remaining warnings, and required acceptance evidence.

The APK profiles set `useLegacyPackaging` to compress native `.so` libraries for direct downloads.
Android extracts those libraries during installation, so a smaller APK does not mean less installed storage
or a faster startup. The `production-google-play` profile sets `ANDROID_COMPRESS_NATIVE_LIBS=false`
so the AAB keeps uncompressed libraries: Google Play compresses the download itself, and compressed
libraries in an AAB only slow installation and double on-device storage. Development builds keep
uncompressed native libraries. Preview builds pass `-Xmx4096m` as Gradle JVM arguments, while
production Android commands (`production`, inherited `production-domestic-stores`, and
`production-google-play`) pass `-Dorg.gradle.jvmargs=-Xmx8192m` on the Gradle CLI (owning the heap
ceiling and dropping the template Metaspace cap that made `lintVitalAnalyzeRelease` fail on local
production builds) and omit the cloud-worker `--max-workers=2 --no-parallel` cap. Automated release builds on the self-hosted macOS runner (`scripts/releaseLocalBuild.ts`) default `GRADLE_OPTS`
(`DEFAULT_ANDROID_GRADLE_OPTS`) to `-Dorg.gradle.parallel=false -Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2 -Dorg.gradle.caching=true`
to match the EAS `production` `branch-build` concurrency baseline, where `:app:minifyReleaseWithR8`
consistently completed in 2–3 min across 14 runs compared with 4–12 min under `parallel=true` and
`workers.max=12` (pending multi-run dry-run verification on the release runner), while enabling persistent
Gradle task output caching. Setting `GRADLE_OPTS`
replaces this entire default string and does not override `-Dorg.gradle.jvmargs` from `eas.json`.
Development and preview concurrency remain unchanged (`scripts/buildLocal.ts` still appends `-Dorg.gradle.caching=true`
to Android `GRADLE_OPTS` when not already specified).

## Build Caching & Speed Controls

- **Persistent XDG download and WebView caches** (`$XDG_CACHE_HOME/cherry-studio-app/`, defaulting to `~/.cache/cherry-studio-app/`):
  `sherpa-onnx`, `libssh2`, `webview-dist` (`file-preview-webview` and `mermaid-webview`, opt out with `CHERRY_DISABLE_WEBVIEW_CACHE=1`),
  `anydoc` (Android and iOS archives; Android also extracts only requested `reactNativeArchitectures` ABIs),
  `quick-crypto` (static OpenSSL 3.6.2 archive), and `enriched-markdown` (RaTeX and Tree-sitter tarballs) reuse verified local archives across clean EAS working directories.
- **Android-only AnyDoc skip**: `scripts/buildLocal.ts`, `scripts/releaseLocalBuild.ts`, and Android workflow steps set `ANYDOC_SKIP_IOS_CORE=1` so macOS Android builds skip downloading `AnydocCore.xcframework`.
- **iOS compiler cache** — On Xcode 27 or newer, both wrappers use a temporary `GYM_XCCONFIG`
  outside the EAS working directory. It maps the canonical project path to `/^cherry`, disables
  indexing, sets `USE_CCACHE=0` and leaves EAS DerivedData at `./build`. The default content-addressed
  store (CAS) lives under `xcode-cas/v1/<Xcode-build>/<tier>` in the XDG cache above. Only the
  `production` profile uses `release`. All others, including `production-test`, use `development`.
  Override the absolute path with `CHERRY_XCODE_CAS_PATH` or the `30G` limit with
  `CHERRY_XCODE_CAS_LIMIT_SIZE` (`0` or an integer followed by K, M, G, T or P).
  Set `CHERRY_XCODE_CAS_DIAGNOSTICS=1` for diagnostic remarks.
- **iOS fallback** — `CHERRY_DISABLE_XCODE_CAS=1`, `USE_CCACHE=1`, an existing `GYM_XCCONFIG` or
  `XCODE_XCCONFIG_FILE`, an unsupported toolchain, a symlink workdir or unsafe settings select
  `ccache` when available (`ccache/`, `30G`). Setting both `CHERRY_ENABLE_XCODE_CAS=1` and
  `USE_CCACHE=1` fails before EAS starts. Set `CHERRY_DISABLE_XCODE_CAS=1` and `USE_CCACHE=0`
  together for an uncached iOS build.
- **Android NDK** — With `ccache` on `PATH` and no existing C or C++ CMake launcher, both wrappers
  set both launchers, use `ccache-android/` (`20G`), and default to compiler content checks,
  `CCACHE_NOHASHDIR=1` and a per-build `CCACHE_BASEDIR`. Local builds also disable the Gradle
  daemon unless explicitly configured. Set `CHERRY_DISABLE_ANDROID_CCACHE=1` to opt out.
  `CHERRY_DISABLE_CCACHE=1` disables both platforms' `ccache` integration and leaves CAS independent.
- **Expo Doctor** — `pnpm build:local` keeps Doctor enabled by default. Set
  `CHERRY_SKIP_EXPO_DOCTOR=1` to skip it or `CHERRY_ENABLE_EXPO_DOCTOR=1` to force it on.
  For `EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP`, an empty value enables Doctor and any nonempty
  value (including `0`) skips it.
- **Skip duplicate EAS eager JS bundling**: `scripts/buildLocal.ts` and `scripts/releaseLocalBuild.ts` default `EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP=1` so Gradle/Xcode owns the single canonical JS bundle; set `CHERRY_EAGER_BUNDLE=1` to re-enable EAS eager bundling locally.

Use an explicit `--platform ios` or `--platform android` for the platform-specific caches.
The wrapper creates a temporary parent and leaves `work/` empty or absent for EAS. With a custom
`EAS_LOCAL_BUILD_WORKINGDIR`, the wrapper never deletes that directory itself (EAS keeps its own
`EAS_LOCAL_BUILD_SKIP_CLEANUP` semantics) and cleans only its own temporary iOS configuration
directory. Choose a fresh or empty directory for each build.
Set `EAS_LOCAL_BUILD_SKIP_CLEANUP=1` to retain wrapper-owned paths too.

After changing native dependencies or packaging options, verify that a Release build starts and
completes desktop QR pairing. Compare APK sizes using the same profile and architecture.

Rebuild the native client after adding or changing native dependencies such as Sentry. Starting
Metro again does not add a native module to an already installed client. Local and cloud EAS builds
generate native projects from the selected profile because `.easignore` excludes `ios` and `android`.
When using direct Expo builds with existing native folders, follow the
[app-variant regeneration instructions](#app-variants) after switching profiles;
removing a plugin from app config does not clean its hooks out of an existing native project.

Successful compilation alone does not verify production Sentry event delivery or source-map
matching; those require a separate runtime check.

## Branch Builds on Mac Studio

Open **Actions → Branch Build → Run workflow** and use the workflow from `main`. Enter the
repository branch to build, such as `feature/chat`, and select one package. The task runs the
selected branch's `pnpm build:local`. [Workflow source](../../.github/workflows/branch-build.yml)

- `android-dev` (default) builds the Android development APK.
- `ios-dev` builds the iOS development IPA for physical devices.
- `ios-simulator` uses the `development-simulator` profile to build an ARM64 iOS Simulator
  development client. Extract the `.tar.gz` archive and install the enclosed `.app` on the simulator.
- `android-production` builds an APK with the production profile and increments the remote Android
  `versionCode`. The workflow disables Sentry build uploads.

Download the package from **Artifacts** on the workflow run page within 7 days.

### Workspace development builds

Branch Build and Test Build use the existing `android-dev` and `ios-dev` targets with the
`development` profile. Both keep the regular `.dev` identifiers, app data, URL scheme and iOS
signing configuration. The artifact-only `android-production` target in Branch Build uses
the same preparation step. Published releases use the [release workflow](./cloud-releases.md#workspace-runtime).

1. Choose the usual development target and source branch. Branch Build uses the workflow on
   the default branch. Test Build can run the workflow from a source ref before merging.
2. The runner [fetches and checks the pinned inputs](../../modules/workspace-runner/README.md#runner-inputs)
   automatically, then generates the host and channel. A failed check stops the job before
   native packaging. No archive, repository variable or package upload is required.
3. The APK and IPA embed the approved catalogs, host script, kernel and root image.
   Android includes V8 in the base module. The runner checks each device package before upload.
   Both platforms download language tools on demand.

Until the default branch includes the workspace step, Branch Build delegates preparation and
verification to the selected branch's launcher and uploads only the app. Once the workflow
supplies both workspace outputs, the launcher leaves them intact and the workflow verifies the app.

The workspace step's `workspace-…` artifact contains the current tag and `workspace-runner.json`.
Keep it for projects pinned to this system. To include older systems, set the repository
variable `CHERRY_RUNTIME_INPUT_SHA256` to the digest of a [retained archive](../../modules/workspace-runner/README.md#custom-archive-with-retained-releases).
An explicit override must be available and pass verification.

For local device builds, [prepare the signed inputs](../../modules/workspace-runner/README.md#authenticated-host-artifact)
and export `CHERRY_RUNTIME_CHANNEL` and an absolute `CHERRY_RUNTIME_ASSETS` directory
before running `pnpm build:local`. The simulator target and older branches are unchanged.

## Test Environment Builds on Mac Studio

Test-environment packaging and distribution use the dedicated
[Test Build](../../.github/workflows/test-build.yml) workflow so PR and test builds stay completely
separate from `.github/workflows/branch-build.yml` and `.github/workflows/release.yml`. It uses
pure `workflow_dispatch` triggers (no PR labels required) for agents and developers:

```bash
gh workflow run test-build.yml --ref main -f branch=<branch> -f target=android-test-apk
```

For store distribution (`android-test-google-play` and `ios-testflight`), dispatch from `--ref main`
with `-f branch=<branch>`: the `build` job runs in `local-test` on `<branch>`, while downstream
distribution runs in `local-release` (checked out at `github.sha` from `main`) to reuse existing
Google Play and App Store Connect credentials without duplicating them. Artifact-only targets
(`android-test-apk`, `android-dev`, `ios-dev`) can also be dispatched directly from `--ref <branch>`.

You can also open **Actions → Test Build → Run workflow** in GitHub, select the workflow branch,
optionally set `branch` (defaults to the selected workflow ref), pick `target`, and optionally set
`config_service_origin` (`https://<host>` override for a single run).

| Target | Profile | Output / Channel | Where testers get the build |
| --- | --- | --- | --- |
| `android-test-apk` (default) | `production-test` | Production-identity APK (`test-apk`) | GitHub Actions **Artifacts** on the workflow run page (retained 7 days) |
| `android-test-google-play` | `production-test-google-play` | Production-identity AAB (`test-google-play`) | Uploaded automatically to Google Play **Internal testing** track (`completed`) |
| `ios-testflight` | `production-test` | Production-identity IPA (`test-ios`) | Uploaded automatically to App Store Connect / **TestFlight** |
| `android-dev` | `development` | Android development client APK | GitHub Actions **Artifacts** (retained 7 days) |
| `ios-dev` | `development` | iOS development client IPA | GitHub Actions **Artifacts** (retained 7 days) |

All targets use the checked-out pins by default. For a retained archive on `android-test-apk`,
`android-test-google-play` or `ios-testflight`, set `CHERRY_RUNTIME_TEST_INPUT_SHA256`
in `local-test`. Development targets use only the optional repository override.

After `build` finishes, `Inspect built package` unpacks the built APK/AAB/IPA to verify its
package/bundle identifier, embedded `extra.configServiceOrigin`, and embedded `expo-channel-name`
before uploading artifacts or triggering downstream store distribution. All test build jobs run in
the GitHub **`local-test`** environment (all branches enabled, never receiving `local-release`
secrets), while `distribute-google-play` and `distribute-testflight` run in **`local-release`**
(checked out at `github.sha` from `main`).

### GitHub `local-test` Environment Setup

Configure a GitHub Environment named `local-test` (deployment branch policy: all branches) with
these variables/secrets:

| Secret | Required for | Purpose |
| --- | --- | --- |
| `CONFIG_SERVICE_ORIGIN` | `android-test-*`, `ios-testflight` (optional for `*-dev`) | Bare HTTPS origin of the test Config Service (`https://...`) |
| `CHERRY_CLOUD_CLIENT_SECRET` | `android-test-*`, `ios-testflight` | Native Cloud signing secret for the test environment |
| `CHERRYAI_CLIENT_SECRET` | Optional | Native diagnostics signing secret (`plugins/withDiagnostics/index.js`) |
| `EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_ID` | Optional | Test GitHub OAuth App Client ID (when testing GitHub plugin auth) |
| `EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_SECRET` | Optional | Test GitHub OAuth App Client Secret |
| `EXPO_PUBLIC_CHERRY_REMOTE_P2P_STUN` | Optional | Custom WebRTC STUN server URL for remote desktop pairing tests |

`EXPO_TOKEN` continues to come from repository secrets.

### One-Time Google Play Internal Track Permission Check

The `android-test-google-play` target reuses `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` from
`local-release` to publish completed builds onto Google Play's `internal` testing track (never
`production`). In Google Play Console → **Users and permissions**, ensure that service account has
**Release apps to testing tracks** enabled in addition to production releases, and avoid running
it concurrently with an active production `Release` Google Play upload. You can verify
service-account authentication and read access to the `internal` track with:

```bash
node --import tsx scripts/releaseLocalBuild.ts verify-store-credentials --platform android --track internal
```

## Tablet Device Configuration

`app.json` enables iPad support and all iPad orientations while retaining iPhone portrait behavior.
`plugins/withTabletOrientation/index.js` writes Android orientation resources during native generation:
phones use portrait, while `values-sw600dp` lets the system choose; the activity remains resizable.
Rebuild the development client to receive these native changes. They cannot be delivered by a
JavaScript update alone.

### Android Barcode Scanning

Desktop pairing uses `expo-camera`'s embedded `CameraView` and its bundled ML Kit barcode analyzer.
`plugins/withEmbeddedBarcodeScanner/index.js` removes the unused
`com.google.mlkit.vision.codescanner.internal.GmsBarcodeScanningDelegateActivity` registration with
an Android manifest merger rule. `expo-camera` includes this portrait-only activity through
`play-services-code-scanner:16.1.0`; Google Play specifically flags it in
[#1192](https://github.com/CherryHQ/cherry-studio-app/issues/1192).

Keep `barcodeScannerEnabled: true`, which also controls the embedded analyzer. This exclusion does
not change the main activity's phone/tablet orientation policy or remove the scanner dependency's
classes. Do not use `CameraView.launchScanner()` on Android without restoring and adapting its
delegate activity. A new native build is required; inspect the merged manifest, check embedded QR
pairing on phones and rotated/resized tablets, and recheck Play Console before claiming the warning
is resolved.

### Android Edge-To-Edge Compatibility

The Screens 4.31.0 patch raises its Material dependency to
[1.14.0](https://github.com/material-components/material-components-android/releases/tag/1.14.0).
That release routes `BottomSheetDialog`, `SheetDialog`, and `EdgeToEdgeUtils` through helpers which
only read/write legacy system-bar colors below Android 15. Its minimum SDK 23 and AGP 8.11.1 baseline
fit this project's minimum SDK 26 and React Native's AGP 9.2.1. Existing screen-transition and iOS
patches remain required. This native dependency change requires a new installation package.

Android continues to use the precompiled React Native artifact. The reported React Native
`StatusBarModule` and `WindowUtilKt` calls remain unresolved in
[#1192](https://github.com/CherryHQ/cherry-studio-app/issues/1192). A local Kotlin patch would require
compiling React Native and Hermes from source; evaluate that cost against evidence from a new Play
report before adopting it. The existing iOS source-build configuration and patches remain required.

`scripts/__tests__/androidWindowCompatibility.test.ts` guards the Screens patch hash and installed
Material version declaration in PR CI. These checks do not establish runtime compatibility or
removal of the Play warning. Before release, inspect the merged manifest and resolved Material
version, check native sheets/date pickers and Android 14/15/16 system bars with gesture and
three-button navigation, and exercise embedded QR pairing on rotated/resized tablets. Record the
new AAB's version code and expanded Play findings. The original report is for 0.1.0, before R8 was
enabled; use comparable build settings when attributing changes to the dependency update.

## Expo 58 Dependency Baseline

The project uses Expo 58.1.5 and React Native 0.88.2 with Hermes V1 260318099.0.5. SDK 58 builds
against the iOS 27 SDK and its iOS template adopts the UIKit scene lifecycle, so
`expo-build-properties` no longer needs `enableSceneSupport`. See the
[Expo SDK 58 release notes](https://expo.dev/changelog/sdk-58). Existing development clients must
be rebuilt for the new native runtime.

Keep the version-specific patches for Expo, Expo Modules Core, Expo Router, Calendar, App Metrics,
Observe, Widgets, React Native, Screens, Drawer Layout, Keyboard Controller, Masked View, Metro,
and Metro Runtime when updating dependencies. The upgraded patched direct dependencies use exact
versions so an unrelated install cannot select a newer unpatched release.
Expo selects Metro 0.88.2. Worklets 0.14.3 publishes generated modules atomically, but Metro
can request a module before its file watcher indexes it. Keep the Metro patch for those lookups
and the Metro Runtime patch for module access and Fast Refresh on worklet runtimes.

`react-native-streamdown` requires Bundle Mode and the `remend` import forwarding configured in
Babel. Keep those settings when updating Hermes. Reanimated 4.8.1 supports Worklets 0.14.x and
upstreamed the Fabric `findHostInstance.native` `Component` check, retiring the ref patch
(`scripts/__tests__/reanimatedRefPatch.test.ts` continues to guard the installed runtime).
Keep the separate [frame callback registry guard](./development.md#navigation-and-frame-callback-patches).
Removing Bundle Mode requires a separate change to streaming Markdown processing.

Uniwind 1.13+ forwards React Native's `AssetRegistry` (and remaining native exports) upstream
through its native styling entry; the local `AssetRegistry` patch hunk has been retired, while
`patches/uniwind@1.14.1.patch` retains only the `react-native-worklets` Metro resolver exclusion.
`scripts/__tests__/uniwindAssetRegistry.test.ts` continues to guard the installed entry.

Android builds compile `expo-app-metrics`, `expo-observe`, and `expo-splash-screen` from source through
`expo.autolinking.android.buildFromSource` in `package.json`, so their native patches are included
instead of using Expo's precompiled binaries. Observe's source build requires App Metrics to be
available as a Gradle project, so both must build from source. The App Metrics patch retains the main session's
JavaScript wrapper; its transitive dependency version is pinned in `pnpm-workspace.yaml`.

### Expo Modules Core Swift Compiler Compatibility Patch

Expo Modules Core 58.0.29 includes [Expo #52631](https://github.com/expo/expo/pull/52631), removing
the redundant `any Error` cast while consuming a result whose success value is noncopyable.
Xcode 27.2 / Swift 6.4.2 crashes during SIL generation for the previous pattern in
`AsyncFunctionDefinition.swift`. The equivalent local Swift hunk has been retired; the separate
Android private-storage patch remains.

`scripts/__tests__/expoModulesCoreSwiftCompatibility.test.ts` still guards Expo's installed native
source in PR CI. A new iOS build with the affected toolchain is required
to verify compilation; source guards alone do not establish compiler or runtime compatibility.

### iOS 17 Nitro Exception Compatibility

Build 46 (`0.4.0`) terminates at launch on iOS 17 with `DYLD 4 Symbol missing` for
`std::exception_ptr::__from_native_exception_pointer(void*)`
([#1442](https://github.com/CherryHQ/cherry-studio-app/issues/1442)). Nitro Modules 0.37.2 includes
[Nitro #1824](https://github.com/margelo/nitro/pull/1824) upstream (`makeException()` and the inline
pending `Promise<T>` destructor create exceptions through throw/catch and `std::current_exception()`),
retiring our local Nitro Modules patch. Nitrogen 0.37.2 likewise includes
[Nitro #1506](https://github.com/margelo/nitro/pull/1506) natively, retiring the local Nitrogen
patch. Keep the iOS deployment target at 17.0.

`scripts/__tests__/nitroIosCompatibility.test.ts` continues to guard the installed Swift-visible
source paths (`apple/core/utils/RuntimeError.hpp` and `cpp/core/core/Promise.hpp`) in PR CI. These
source guards do not establish binary or runtime compatibility. Before release, inspect a new iOS
build for strong imports of `__ZNSt13exception_ptr31__from_native_exception_pointerEPv` and
`___cxa_init_primary_exception`, then confirm startup on iOS 17 and a current iOS version,
exception-message conversion, and pending promise rejection. A new native build is required; an OTA
update cannot deliver native upgrades.

### iOS Text Measurement Cache Patch

Expo SwiftUI content-size updates can synchronously enter React Native layout on the main thread,
including text-input measurement. A concurrent JS-thread measurement may wait for notification
delivery while creating `NSTextStorage`. Holding the measurement-cache mutex across that native
work can block the main thread and create a circular wait if delivery needs it.

React Native 0.88.2's patched iOS text and line measurement caches use
`SimpleThreadSafeCache::getWithGeneratorOutsideLock` to compute misses outside the mutex, so native
text notifications cannot hold the measurement cache lock while waiting for another thread
([#1182](https://github.com/CherryHQ/cherry-studio-app/issues/1182)). Lookup, insertion, LRU
updates, and the returned-value copy remain locked. Concurrent misses may compute the same key more
than once; the later insert reuses the first stored result. The default `get` and pointer-returning
`getWithKey` keep their serialized generators, including Android measurements and iOS
attributed-string conversion. Each iOS measurement creates its own text storage, layout manager, and
text container.

When upgrading React Native, inspect the generator's lock scope before dropping this patch. iOS
enables `buildReactNativeFromSource`; delivering the patch requires a new native build. An OTA
update cannot replace this code. The patch removes the cache-lock dependency, not notification
delivery itself; the reported event does not identify the notification observer or its queue.

`scripts/__tests__/reactNativeTextCache.test.ts` guards the patch wiring in PR CI. The patch also
adds cache regressions to React Native's `SimpleThreadSafeCacheTest.cpp`, which no app build or CI
job compiles. These include a generator waiting for another thread to access the same cache,
concurrent misses for the same key, eviction, and returned-value lifetime. They cover the cache
contract, not recovery from the production hang. Run them separately with a googletest source tree
such as the Android NDK's `sources/third_party/googletest`:

```bash
RN=$(node -p "require('path').dirname(require.resolve('react-native/package.json'))")
GTEST=$ANDROID_NDK_HOME/sources/third_party/googletest
clang++ -std=c++20 -fsanitize=thread -I"$GTEST/include" -I"$GTEST" -I"$RN/ReactCommon" \
  "$GTEST/src/gtest-all.cc" "$GTEST/src/gtest_main.cc" \
  "$RN/ReactCommon/react/utils/tests/SimpleThreadSafeCacheTest.cpp" -o /tmp/simple-cache-test
/tmp/simple-cache-test
```

### iOS Build 26 Crash Patches

- Screens 4.31.0 upstreamed the header-subview copy fix
  (`software-mansion/react-native-screens#4811`). The remaining `RNSScreenStackHeaderConfig.mm`
  hunk guards the iOS 27 navigation item minimization setter.
- React Native 0.88.2 upstreamed [react/react-native#59754](https://github.com/react/react-native/pull/59754)
  (retaining the renderer scheduler across surface suspension, stopping its run-loop observer on
  main, and releasing it on the JS thread before destroying the runtime), retiring all five iOS
  shutdown hunks from our local React Native patch. `scripts/__tests__/reactNativeRendererShutdown.test.ts`
  continues to guard the installed source.
- Widgets 58.0.35's patch reads `isActivityFullscreen` only on iOS 18 and newer, returning `false` on older
  systems. Build 26's five iOS 17.6.1 widget samples all return to binary offset `0x24bf98` after
  calling this missing weak-linked WidgetKit getter. Although the SDK declares it available earlier,
  [Apple's developer forum](https://developer.apple.com/forums/thread/763594) also reports the missing
  getter on iOS 17. The widget pod compiles this Swift source into the extension.

These patches require a new native build; an OTA update cannot deliver them. The separate iOS 27.2
widget sample aborts in `RBSConnection._handshake`, not on its AttributeGraph thread. Its report
does not include the system's abort message, so it remains unresolved; none of these patches is
claimed to fix that system-service handshake failure.
