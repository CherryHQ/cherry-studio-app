# Observability

`reportingServices.json` centrally controls Sentry, EAS Observe, and EAS Insights. `app.config.ts`
resolves its flags into `extra.reporting`; only the production profile enables reporting.
Missing policy, development, preview, and Storybook configurations stay disabled.

`configureReporting` starts Sentry at JS entry, before Router imports, and Observe at root layout,
before screens mount. Insights starts natively. Business code keeps its existing logging and
startup markers; the privacy switch still controls Sentry alone.

With consent, `startup.profile` precedes profile selection, `startup.router` precedes loading Expo
Router after selection succeeds, and `startup.layout` records evaluation of the root layout after
its imports. `startup.bootstrap` marks the start of runtime initialization. These are fixed stage
names. They carry no account, route, or storage details. Older binaries recorded `startup.router`
before selection and do not allow the two stages to be distinguished.

Sentry's app-owned native module enforces its embedded enable flag and rejects debug binaries.
[withReportingAutolinking.js](../../../../plugins/withReportingAutolinking/index.js) excludes disabled
Observe and Insights modules through Expo's iOS/Android autolinking options. This removes their
native launch and background senders without dependency patches. Sentry build uploads follow
its registry flag too.

Changing profiles or registry flags requires regenerating native projects and installing a new
package. An OTA update cannot remove native senders from older clients. The plugin replaces its
own prior exclusions and rejects unsupported native template calls.

## EAS Observe

The adapter imports Observe only when its native module is linked. Otherwise root wrapping,
configuration, and `StartupInteractiveMarker` skip it; non-production packages have no local
Observe timings. Production retains first-render timing, Router navigation metrics, and TTI
marked inside entry screens. `configureObserve` also applies the shared JS policy through
`dispatchingEnabled`, with debug dispatch disabled.

For an ordinary local chat launch, `startup.chat_input.ready` records when the native editor
has positive layout dimensions, the startup screen has released touch, and the account session
is ready. Backgrounding since JavaScript entry, a confirmed mandatory update, or an incoming share
excludes the sample. The existing native share check must confirm an empty queue before emission.
Its duration does not extend the captured input-ready time. The minimum-version request runs independently.
The event's `elapsedMs` starts at JavaScript entry. Join this event to the same Observe session's
`cold_launch` event when comparing cold starts. The device startup log uses the same name and clock.

Observe retains its default JS exception capture, including its overlap with Sentry. Sentry's
privacy switch and payload filters do not control Observe. Local AI diagnostic traces are unchanged.

## EAS Insights App Usage

Insights reports native launches to `extra.eas.projectId` with no JS initializer. Its native module
is present only in enabled production builds. These events populate Insights → App usage,
separately from Observe performance metrics and the Sentry privacy switch.

## Sentry

`configureSentry` connects JavaScript error reporting to the app-owned
[native crash reporting module](../../../../modules/crash-reporting/README.md). JavaScript errors
reach Sentry through uncaught-error handlers (`onerror` and filtered Hermes unhandled promise
rejections owned by `diagnosticRecording`), `ErrorBoundary`, and the explicit `reportAppFailure`
safety-net hook.
The root layout uses `ObserveRoot.wrap` for first-render metrics when Observe is linked. iOS
crashes, Android Java/NDK crashes, and native hang detection remain supported. Performance
tracing, session replay, session tracking, automatic breadcrumbs, screenshots, view hierarchies,
and log streaming are disabled.

### Consent

Settings places Privacy settings and About us in the same group, with Privacy settings first.
Privacy settings retains the existing Send anonymous error reports switch. First use defaults to
on; a saved `disabled` marker keeps manual opt-outs off across relaunches. The policy
version remains `20260915`, preserving existing settings through this update. Stale grants stay off.
A grant is the stored `SENTRY_CONSENT_VERSION`;
Android also stores when the grant began so older system ANR history is rejected. The native module
stores this outside SQLite and excludes it from backups, so database startup failures do not
prevent reading an existing grant. This is consent to diagnostic reporting, not acceptance of a
complete legal privacy policy. The shared `modules/crash-reporting/reportingPolicy.json` owns the
version and fixed startup codes. This change preserves the existing policy version and adds only
startup-stage diagnostics; future collection-policy changes need an explicit migration decision.

Enabling starts native and JavaScript reporting immediately in production builds; other builds only
record the choice. Disabling closes the JS gate immediately, revokes the native gate, stops the SDK,
replaces the grant with the disabled marker, and removes the pending report cache. Android also
checks consent before each queued send. A request already handed to the network may finish, and
data already transmitted cannot be recalled. Startup without a current grant deletes any cache left
behind, so a report
written after revocation is never replayed under a later grant. Persistence/cleanup failures are
shown in settings. Native revocation closes its gate before disk operations; if the
bridge call rejects, JS stays paused and the switch restores the last saved choice for retrying.
As a runtime fallback, invalid configuration stops capture in the current process without changing
consent or deleting reports captured under that consent. A later valid configuration or native startup
can resume an existing grant; it cannot override an opt-out or an obsolete disclosure version.
Configuration errors do not create a persisted pause or reset Android's grant time. Native capture
still starts before JS when the embedded configuration and saved grant permit it.

JavaScript uses `autoInitializeNativeSdk: false`: only the native module may initialize the native
SDKs. A JS `beforeSend` cannot filter native crashes, and JavaScript envelopes reach the native
transport on both platforms without passing the native `beforeSend`, so `sentryEvent.ts` is the only
filter for JS events. Native lifecycle hooks configure the owner before React starts, using the
embedded production/DSN configuration and saved setting. At the JS entry, `configureSentry` reads
native status synchronously and installs capture immediately when ready. Async configuration still
reconciles JS reloads and supports older native clients. Missing native code or unreadable settings
fail closed. Errors before the native hook/SDK starts remain outside the capture window.
Configuration and initialization failures write fixed `sentry.*` codes to local diagnostic warnings,
without DSNs or arbitrary exception text. A failed JS initializer leaves JS status inactive even
if native capture is running; its warning records that distinction in `reasonCode`. Diagnostic
exports retain these codes through the existing metadata allowlist.

Native fatal exceptions from React Native remain as a fallback, even when a JS handler exists:
handler installation does not prove delivery. Duplicate JS/native reports are possible. iOS exception
names that embed the JS error message are replaced with `ReactNativeFatal`.

### Payload and error logs

`sentryEvent.ts` constructs JavaScript payloads from allowed fields. Native filters delete the
free-form fields from structured crash events instead. Reports retain error type, stack positions and symbols, build information,
and selected OS/device categories. Free-form exception messages are replaced. Request details,
user identity, arbitrary contexts, source snippets, locals, log messages, and raw error properties
are excluded. JS envelopes retain event items only; attachments do not bypass the event filter.

Reports may retain at most 20 manual breadcrumbs, containing only fixed startup-stage codes and
timestamps. There are no page, route-parameter, foreground/background, or render-retry records.
JS and native filters rebuild these entries from the shared allowlist; RN's scope synchronization
forwards them to native. Revocation clears JS breadcrumbs and native caches. Fixed framework error
categories and Data API error codes supplement stacks without retaining free-form messages.

`LoggerService` records strictly local diagnostic logs and never reports directly to Sentry.
`appFailureReporting.ts` provides the explicit `reportAppFailure` safety-net hook (with no Sentry
dependency in shared or backend layers). Only production errors with a stack from calibrated
safety-net sentinels cross into Sentry: `ErrorBoundary` (`app.render`, `message.render`,
`chat.generativeUI`), unrecoverable startup failures (`profile.select`, `profile.reload`,
`app.initialize`), SQLite connection
poisoning (`db.connection.poisoned`), Agent storage recovery (`ai.storage_recovery`), JobRuntime
persistence failures (`job.recover`, `job.finalize.persist`, `job.timeout.persist`), and unexpected
unhandled JS rejections (`unhandled.rejection`). Only the fixed `module` and `operation` tags cross
that boundary; cancellations, ordinary network/HTTP errors, and handled business/account/desktop/
background errors are excluded by `isExpectedSentryError` and stay in local diagnostics.

`configureSentry` passes `onunhandledrejection: false` to `reactNativeErrorHandlersIntegration` so
`diagnosticRecording` remains the single Hermes `enablePromiseRejectionTracker` owner, preserving
local diagnostic logs while forwarding only unexpected rejections through `reportAppFailure`.

If a normally handled failure escapes to React Native's fatal handler, the SDK marks it as
`fatal` with an unhandled `onerror` mechanism. Keep its sanitized JS stack even if its error class
is ordinarily filtered. Cancellation, consent and payload filters still apply. The native bridge
may only retain the exception forwarding location.

The JS `beforeSend` sends each error once per JS runtime, keyed by fatal-handler status, its
`operation` tag, exception types, and stack positions. Every event counts against the shared organization quota, and repeats
from loops, list rows, or retries add no diagnostic signal. Native crashes and hangs are outside this
filter.

Android NDK minidumps remain necessary for native crash diagnosis and may contain process memory;
structured event filtering cannot scrub that binary content. Do not claim these reports are fully
anonymous or guaranteed free of user content. Reports are sent to Sentry. EAS Observe is separate
and is not controlled by this error-reporting switch.

`app.json` explicitly declares crash, performance, and other diagnostic data for observability in
`ios.privacyManifests`, without identity linkage or tracking. It also declares Sentry's required
UserDefaults, system boot time, and file timestamp API reasons from the
[official privacy manifest guide](https://docs.sentry.io/platforms/react-native/data-management/apple-privacy-manifest/).
These declarations are the app's baseline; React Native aggregates additional API reasons from
native dependencies during CocoaPods installation.

Sentry reporting and native initialization require a current grant, the shared production reporting
policy, a configured `EXPO_PUBLIC_SENTRY_DSN`, and a bundle running outside development mode.
Native `configure` rechecks the installed binary's gate even when called from JS. `app.config.ts`
supplies the build's `PROFILE` through `extra.reporting.environment`; `extra.sentryEnvironment`
remains for existing build-display consumers. Development and preview packages never enable
reporting, even when a DSN is present.

Changes to `modules/crash-reporting` require a new native installation package. Ship this change
with that package: an OTA update cannot add the module or replace an already running legacy native
SDK. The new JS integration does not initialize Sentry when the native module is absent.

`app.config.ts` includes the Sentry Expo plugin only when its production registry entry is enabled,
so generated development and preview native projects have no Sentry source-map or debug-symbol upload hooks.
The Sentry dependency remains installed across profiles; disabling reporting and uploads does not
remove its native code from the app.

The GitHub release workflows trigger EAS cloud builds using the `production` environment. Configure
`EXPO_PUBLIC_SENTRY_DSN` as a plain-text variable and `SENTRY_AUTH_TOKEN` as a sensitive variable in
that EAS environment. The DSN is embedded in the app; the token is used only by native build hooks
to upload source maps and debug symbols to `cherryai/cherry-studio-app`. GitHub keeps `EXPO_TOKEN`
for EAS authentication. The Sentry Expo and Metro plugins handle uploads and source map identifiers.

Production EAS Update exports also require uploading their exact source maps with the SDK's
`sentry-expo-upload-sourcemaps` command. The native build's maps cannot symbolize a later OTA
bundle. Preserve native release/dist values and match each export by its debug IDs; see
[Application Updates](../../../../docs/guides/app-updates.md#publishing).

`Sentry.debugMetaIntegration()` (built into SDK 8.x) stamps the single Metro-injected bundle debug
ID when core found no match, and skips ambiguous multiple-bundle registrations. The privacy filter
retains both platforms' canonical bundle filenames.

`expoContextIntegration` attaches the running update's `ota_updates` context, which the JS and
native filters keep (minus the free-form emergency reason) and expose as `ota.update_id`,
`ota.channel`, and `ota.embedded` tags. Release/dist stay the native binary's, so filter OTA groups by
these tags.

Production Android builds enable R8. The Sentry Expo plugin also enables its Android Gradle plugin
with mapping, JVM source-context, and native-symbol uploads. It keeps SDK auto-installation and
tracing instrumentation disabled, preserving this module's native initialization and SDK versions.
[`withAndroidReleaseOptimization`](../../../../plugins/withAndroidReleaseOptimization/index.js) selects the optimizing ProGuard defaults and includes local
Expo modules in the JVM source bundle. Source filenames and line numbers are retained. Native
event filters preserve debug images; JavaScript filters preserve source-map debug IDs, release,
and dist. These identifiers associate each stack with the installed build's artifacts, including
when APK and AAB builds share a marketing version. Source snippets are added by Sentry from the
uploaded build-time sources, rather than collected from the user's runtime payload.

Do not override the native release/dist in JS or disable build uploads for a distributable
production build. A local build may let failed uploads warn only if it keeps its working directory,
forces the failed upload tasks to rerun, and verifies the original package's debug IDs on Sentry
before distribution. An allowed failure can leave an upload task marked `UP-TO-DATE`; rerunning
the build alone does not retry it. See
[Local EAS Builds](../../../../docs/guides/local-builds.md). `SENTRY_AUTH_TOKEN` stays in the build environment; it is never embedded
in the app. See Sentry's [R8 mapping guide](https://docs.sentry.io/platforms/android/enhance-errors/proguard/)
and [source context guide](https://docs.sentry.io/platforms/android/enhance-errors/source-context/).

Sentry also works with local EAS builds; cloud workers are not required. Use `pnpm build:local` to
load `.env` and `.env.local` into the build process before EAS creates its source archive. See
[Local EAS Builds](../../../../docs/guides/local-builds.md) for production credentials, profile-specific
Sentry behavior, and native regeneration when switching profiles.

Before release, authorized acceptance must verify early JS/native capture, saved opt-outs, and
source-map/debug-symbol matching against the installed build. Native initialization and actual
server ingestion are not established by lint or JS tests alone.

For an authorized R8 production Android acceptance, confirm successful mapping, JVM source bundle,
JavaScript source-map, and native-symbol uploads in the build logs. In Sentry's Project Settings →
Debug Files, match the installed binary's debug IDs to its mapping/source/symbol files. Trigger
controlled JavaScript and Java/Kotlin errors and check that their issue pages show the original
file, function, line, source context, release, and build number. Also cover an app-owned native
module, whose sources are outside the app's Gradle source sets. NDK source resolution depends on
the debug information available in each library; uploading a stripped third-party binary cannot
recover missing symbols or source lines. A new build's artifacts cannot restore an older build
whose matching artifacts were never uploaded.

Reporting acceptance must also confirm that non-production packages omit Observe/Insights and
send no data, including after upgrading an older client. Enabled production packages must deliver
all three services while preserving Sentry opt-outs. JS tests cannot establish native delivery.
