# Native Releases

## 1. Prepare on the maintainer workstation

1. Choose the intended `main` commit and review the net diff since the previous release, folding
   same-cycle refinements and follow-up fixes for newly added features into single release entries.
   In the version PR, update `expo.version` in `app.json` and pin any new
   [migration signatures](../../migrations/README.md). Prepare
   `release-notes-en.md` and `release-notes-zh-CN.md` in the local version directory following
   [Release Notes And Channel Coverage](#release-notes-and-channel-coverage). Present the
   release-notes preview for maintainer review alongside the version PR; do not commit release
   notes to the repository.
2. Wait for the maintainer to approve the release scope and release-notes preview before merging
   the version PR and pushing the matching `v<version>` tag on that commit. If additional changes
   land before merge, refresh the net diff and preview first. Once pushed, the
   [Release workflow](../../.github/workflows/release.yml) validates the tag against `app.json` and
   runs [CI](../../.github/workflows/pr-ci.yml) on GitHub-hosted runners.
3. As soon as the tag starts the workflow, the release agent on the maintainer workstation finishes
   the remaining release materials in the local version directory while CI and native builds run.
   - Derive App Store and Google Play notes for every existing store locale from the approved
     `release-notes-en.md` and `release-notes-zh-CN.md` (reconciling against the tagged commit if
     anything changed), keeping **both** stores within **500 characters per locale** as plain,
     store-safe text.
   - Draft the Feishu version page from the approved Chinese notes and add feature screenshots
     directly to the Feishu version page (do not generate a separate operations update HTML). The
     Feishu page may also include core value highlights, verified key metrics, and internal
     engineering or tooling highlights (keep purely internal engineering metrics out of the
     end-user in-app update dialog). Prepare any changed store assets, replies to prior rejections,
     and `release-status.md` in the same window.
4. As soon as the tag is pushed, trigger GitCode pull-mirror synchronization from the
   maintainer workstation browser (GitCode's pull mirror cannot be triggered from GitHub Actions)
   with branch overwrites disabled, and verify that the release commit and tag resolve on GitCode
   before `stage-gitcode` runs.
5. For iOS, check the tagged build's encryption dependencies against the actual App Store countries
   and the existing app encryption declaration, if any. Raise any change that needs the app owner's
   decision during the build window. See [Apple's export compliance guidance](https://developer.apple.com/help/app-store-connect/manage-app-information/determine-and-upload-app-encryption-documentation).

## 2. Build and stage deliverables on Mac Studio

The tag dispatches `build-native` to the shared `[self-hosted, macOS, ARM64, release]` runner.
Android builds the public APK followed by the stable-only Play AAB, while iOS builds in parallel.
`build-native` disables EAS's duplicate eager JS pre-bundling (`EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP=1`),
moves embedded OTA bundle uploads out of the build critical path (`EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE=0`),
and preserves each Android build's raw Gradle HTML profile (`gradle-profile.html`) and stage timings (`timings.json`).

### Workspace runtime

The runner [fetches the pinned inputs](../../modules/workspace-runner/README.md#runner-inputs)
and verifies the bytes before generating one host and catalog for the parallel native builds.
The APK and Play AAB both include V8 in the base module. Every target embeds the approved
Linux bases and catalogs. Optional tools download directly from the configured Alpine mirrors.
The runner checks embedded resource bytes, the channel receipt and the location of the
Android engine before delivery.

Release dry-runs prepare the same inputs without publishing plugin files. Release Retry
prepares inputs for rebuilding a native package. Recovery and delivery of existing packages
keep their signed contents. Reuse the same input digest for a rebuild of the same release.

Preserve the seven-day workflow artifact with the channel receipt and prior catalog assets.
To ship earlier systems for pinned projects, set `CHERRY_RUNTIME_RELEASE_INPUT_SHA256` in
`local-release` to the digest of a [retained archive](../../modules/workspace-runner/README.md#custom-archive-with-retained-releases).
Missing or damaged overrides stop the build. Publish and verify any custom tool attachments
separately on GitHub and GitCode. Packaging does not publish them.

### Compiler caches and Expo Doctor

Production, retry rebuilds and release dry-runs use the [local compiler cache policy](./local-builds.md#build-caching--speed-controls)
and default to skipping the EAS Expo Doctor step. The wrappers supply environment variables and
a temporary iOS build settings file outside the source tree. They leave native fingerprint inputs
and the simulator build output location unchanged. The iOS job checks free space on the CAS volume
as well as the release archive volume.

Set these GitHub Actions repository variables to `1` before starting a new run. Clear them to
restore the defaults. Completed archives reused on retry keep their original build settings.

| Repository variable | Effect on new builds |
| --- | --- |
| `CHERRY_DISABLE_XCODE_CAS` | Fall back to iOS `ccache` when available, otherwise run uncached |
| `CHERRY_DISABLE_ANDROID_CCACHE` | Omit the Android NDK CMake launchers |
| `CHERRY_ENABLE_EXPO_DOCTOR` | Run the EAS Expo Doctor step on release builds |

Branch Build and Test Build also honor both cache switches. Their local wrapper already runs Doctor
by default. Check the job summary, `timings.json` or `build-manifest.json` for the selected cache,
reason, Xcode build and Doctor setting. For CAS, `cacheHitRate` is a fraction of cacheable tasks.
If the bounded Xcode log tails contain no summary, `cacheMetricsAvailable` is false and hit counts
are omitted. Compare new release or dry-run timings against the
[verified compiler-cache baseline and regression triage](#verified-compiler-cache-baseline-and-regression-triage)
table below before changing cache settings.

### Delivery

After `build-native`, Mac Studio uploads each verified store binary directly to Google Play
(Android Publisher v3 resumable upload) and App Store Connect (`xcrun altool --upload-package`),
bypassing Expo Submit cloud queues, then stages the public APK on GitHub and GitCode and registers
embedded OTA bundles. Each delivery job consumes its own verified archive for the tagged commit and
**stages** deliverables without making public announcements yet.

| Channel | Workflow job(s) | Staged result |
| --- | --- | --- |
| Google Play | `submit-google-play` (Mac) | Verifies the `production-google-play` AAB checksum, uploads directly to Google Play via `androidpublisher` v3 API, stages a `production` draft release, and records `submit-receipt.json`. |
| TestFlight / App Store | `submit-ios` (Mac) | Verifies the `production` IPA checksum and debug symbols, uploads directly to App Store Connect via `xcrun altool --upload-package`, and records `submit-receipt.json`. |
| GitHub | `stage-github` (Mac) | Stages the signed ARM64 APK and `SHA256SUMS` to a GitHub Draft Release (verifies existing assets via server SHA-256 digest when available). |
| GitCode | `stage-gitcode` (Mac) | Stages the identical APK and checksum to a GitCode `pre` release (never promotes to `latest`, so update checks do not announce it yet). |
| Embedded OTA bsdiff | `upload-embedded-updates` (Mac, non-blocking) | Registers embedded JS bundles from archived binaries after store dispatch and APK staging finish. |
| HONOR / Xiaomi / OPPO / vivo | Disabled | Record these channels as out of scope. |

Each successful target can proceed independently. Use the run summary to identify the exact
archive directory, build number, and checksum for each target, and record the run link in the
workstation's `release-status.md`.

## 3. Publish and complete store submission from the maintainer workstation

1. **Publish GitHub and GitCode** with the prepared bilingual notes once Mac Studio finishes
   staging:

   ```bash
   pnpm release:publish \
     --tag v<version> \
     --en-notes /path/to/release-notes-en.md \
     --zh-notes /path/to/release-notes-zh-CN.md
   ```

   This validates both Markdown files locally and dispatches
   [Publish Release](../../.github/workflows/publish-release.yml) on GitHub-hosted `ubuntu-latest`
   runners using repository secrets (the workstation needs `gh` auth, not `GITCODE_TOKEN`). The
   workflow verifies that both staged releases already contain `cherry-studio-<version>-android.apk`
   and valid `SHA256SUMS`, titles both GitHub and GitCode releases `Cherry Studio <version>`,
   writes the English notes and publishes the GitHub draft, and writes the Chinese notes and
   promotes stable GitCode releases to `latest`. Pass `--target github` or
   `--target gitcode` (or run **Actions → Publish Release** in the browser) to publish one site or
   revise published notes later without rebuilding.
2. **Complete Apple distribution:** Once Apple finishes processing the uploaded build, match the
   version and build number in App Store Connect. Confirm availability in the intended internal
   TestFlight group. For external testing, assign the group and complete beta review submission when
   required. For a public App Store release, select that same build, apply the prepared localized
   notes and required declarations, verify the saved notes for each locale and confirm the release
   settings before submitting for App Review.
3. **Complete Google Play distribution:** Open the production draft with the AAB's version code.
   Apply the prepared localized notes and required declarations, confirm the target countries and
   rollout settings, and verify the saved notes for each locale before sending the changes for
   review. Check **Publishing overview** for the resulting state.
4. **Publish the Feishu version page** for a stable release once the download links are verified.
   Put it under the existing release index, update the latest-version entry, and record the page
   link in `release-status.md`. List each store's verified status so the page can go live while
   store review is pending.
5. **Close the release operation** when both download sites are public with the intended notes and
   identical files, the Feishu page and index are verified for the stable release, the intended
   internal testers can access the build, and each in-scope external beta or store release is
   available or has a platform review receipt. Record the observed states, time, build numbers,
   evidence links, and any pending platform decisions in
   [Release Status](#release-status). A draft, a GitCode `pre` stage, an upload still processing, a
   rejection requiring action, or a missing receipt leaves that channel open. After approval,
   perform any required manual release or rollout and record availability separately when the
   platform confirms it for the intended audience.

## Required Configuration

| Location | Setting | Purpose |
| --- | --- | --- |
| GitHub Actions secret | `EXPO_TOKEN` | Access to this EAS project's remote signing credentials, auto-incremented native versions, and OTA updates |
| GitHub Actions secret | `GITCODE_TOKEN` | `stage-gitcode` attachment staging and `publish-gitcode` release publication |
| GitHub `local-release` environment | Production build secrets (7 variables) | Injected at runtime into `build-native` without persisting plaintext secrets on the Mac runner |
| GitHub `local-release` environment | `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Google Service Account JSON (raw or base64) used by `scripts/release/googlePlayDirect.ts` to upload AABs directly as `production` drafts for `com.cherryai.cherrystudio_app` without persisting JSON keys on the runner |
| GitHub `local-release` environment | `ASC_API_KEY_ID` + `ASC_API_ISSUER_ID` + `ASC_API_KEY_P8` (preferred) or `ASC_APPLE_ID` + `ASC_APP_SPECIFIC_PASSWORD` (+ optional `ASC_PROVIDER_PUBLIC_ID`) | App Store Connect authentication used by `scripts/release/appStoreDirect.ts` (`xcrun altool --upload-package`) to upload IPAs directly without prompts; `.p8` keys are materialized only in a short-lived `0600` temp directory and removed on exit |
| GitHub Actions | Built-in `GITHUB_TOKEN` | `contents: write` for staging draft assets (`stage-github`) and publishing the GitHub release (`publish-github`) |
| EAS credentials | Android production keystore & iOS signing | Sign GitHub APKs, Google Play upload AABs, and production iOS IPAs during `build-native` |

`stage-gitcode` and `publish-gitcode` call the GitCode v5 REST API directly from
`scripts/publishGitcodeRelease.ts` using `GITCODE_TOKEN` (and optional repository variables
`GITCODE_API_URL`, `GITCODE_OWNER`, `GITCODE_REPO`). Because GitCode repository mirror syncing is
not exposed via the API, trigger mirror sync from the maintainer workstation browser right after
tagging; if `stage-gitcode` runs before the mirror catches up, sync and re-run `stage-gitcode`.

`scripts/release/googlePlayDirect.ts` targets `com.cherryai.cherrystudio_app` on the `production`
track with `status: "draft"`. Its `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` secret lives in the GitHub
`local-release` environment so no service account JSON is stored on the Mac runner or in repository
files.

`scripts/release/appStoreDirect.ts` targets Apple ID `6809783714` and Bundle ID
`com.cherryai.cherrystudio-app`. Configure either a Team API Key (`ASC_API_KEY_ID`,
`ASC_API_ISSUER_ID`, `ASC_API_KEY_P8`) or an Apple ID with an app-specific password (`ASC_APPLE_ID`,
`ASC_APP_SPECIFIC_PASSWORD`, and optional `ASC_PROVIDER_PUBLIC_ID`) in the `local-release`
environment before running a release. See [local build configuration](./local-builds.md) for app
identities and production environment requirements.

`package.json` (`devDependencies["eas-cli"]`), `eas.json` (`cli.version`), and `scripts/publishUpdate.ts`
(used by the OTA Update workflow) pin EAS CLI to `27.11.0`; update them together when upgrading it.

Native releases now embed the EAS Update client. Channels are platform-specific:
`production-apk` for public APKs, `production-google-play` for Play,
`production-domestic-stores` for domestic stores, and `production-ios` for iOS.
This tag workflow delivers native packages. JavaScript-only fixes between tags are published by the
manual [OTA Update](../../.github/workflows/ota-update.yml) workflow; see
[Application Updates](./app-updates.md#publishing).

## Artifact Names

Use the release tag without its leading `v` as the filename version, including any prerelease
suffix. Dates are not part of the filename. The application version in `app.json` stays numeric.

| Destination | Example filename |
| --- | --- |
| GitHub APK download | `cherry-studio-0.1.0-android.apk` |
| GitHub prerelease APK download | `cherry-studio-0.1.0-beta.6-android.apk` |
| Domestic store upload, archived separately from the public APK | `cherry-studio-0.1.0-android.apk` |
| Google Play upload archive | `cherry-studio-0.1.0-android.aab` |
| Locally archived iOS package | `cherry-studio-0.1.0-ios.ipa` |

Mac Studio archives each signed file with `SHA256SUMS` and `build-manifest.json` under
`${RUNNER_RELEASE_ROOT:-$HOME/releases}/cherry-studio-app/<tag>/<target>/`. Use the exact
`build-*` directory in the build summary. The manifest records the commit, channel, local build
ID, native build number, filename and checksum. Different channels can have different native
build numbers for one version. Keep those identities when retaining packages on the workstation.

## Public Android downloads

`stage-github` and `stage-gitcode` verify the archived APK and `SHA256SUMS` before staging a
GitHub draft and a GitCode `pre` release. Retries retain matching attachments and existing release
copy/status. Then [Publish Release](../../.github/workflows/publish-release.yml) verifies that the
staged APK and `SHA256SUMS` are present before applying the prepared notes, publishing the GitHub
draft, and promoting stable GitCode releases to `latest` (skipping `latest` promotion if a newer
stable release is already `latest`). The public APK checks GitCode in China or when the network
region is unknown, and GitHub in the global region. Each source must be published with both the
APK and `SHA256SUMS` for its update path to work.

### Release Notes And Channel Coverage

Use `Cherry Studio <version>` for both the GitHub/GitCode release titles and the top-level heading
at the start of each release-notes file. Use `## Download and Installation` (English) or
`## 下载安装` (Simplified Chinese) as its final section heading. The in-app update dialog strips the
title and download section, so put all user-facing changes before that heading. Describe the same
user-facing changes and upgrade guidance in both languages. Review the net diff since the previous
release—combining follow-up optimizations and fixes for features introduced in the same cycle into
a single entry—then curate the public notes in this outline. Major releases may lead with an
optional `## Highlights & Key Metrics` (`## 版本亮点与核心数据`) section summarizing core
user-facing value and verified metrics; omit it for small patch releases, and keep purely internal
engineering or CI/tooling metrics for the Feishu version page rather than the end-user in-app update
dialog. Use a module name and one concise sentence per item, and omit empty sections. GitCode uses
`版本亮点与核心数据` (optional), `功能`, `修复`, `架构升级`, `升级提醒`, and ends with `## 下载安装`.

```markdown
# Cherry Studio <version>

## Highlights & Key Metrics

<Optional summary of core user-facing value and verified metrics for major releases; omit otherwise.>

## Features

- [Module] One-sentence change.

## Fixes

- [Module] One-sentence fix.

## Architecture Upgrades

- [Module] One-sentence upgrade.

## Upgrade Notes

<Required upgrade steps, or omit this section.>

## Download and Installation

<APK, checksum, installation instructions, and independent store availability.>
```

Keep **both App Store and Google Play** release notes within **500 characters per locale** to
reduce review friction. Write store notes in plain text (no Markdown formatting), retaining only top
user-facing highlights and any required upgrade instructions while omitting sideload/APK downloads,
external-payment notes, internal engineering/tooling details, and cross-platform references (for
example, mentioning Android in App Store notes or iOS in Google Play notes). When the wording
changes, update every affected channel, including notes that are already published
(`pnpm release:publish --tag v<version> ...` can re-run to update GitHub and GitCode notes).

## Google Play

The `build-native` job on stable tags builds a signed AAB using `production-google-play` after
`android-public` finishes and archives it with `SHA256SUMS` on the Mac release runner under
`${RUNNER_RELEASE_ROOT:-$HOME/releases}/cherry-studio-app/<tag>/android-google-play/`. On stable
tags when `android_google_play_ready` is `true`, `submit-google-play` checks `submit-receipt.json`
(`check-submit`), verifies the archived `.aab` against `SHA256SUMS` and `android_google_play_sha256`,
and calls `submit-store --platform android` (`scripts/release/googlePlayDirect.ts`) to upload the
AAB directly to Google Play via the Android Publisher API v3 (resumable upload), set `track:
"production"` with `status: "draft"`, commit the edit with `changesInReviewBehavior=ERROR_IF_IN_REVIEW`
(so automated draft uploads never cancel an active Play Console review), and record `submit-receipt.json`. Because the
edit creates a `production` draft, this AAB is not distributed to users; maintainers complete
localized release notes, review submission, and rollout for this release in Google Play Console. Check
**Publishing overview** in Play Console first if other app changes are already pending review or
rejected.

The AAB is for Google Play Console distribution, not direct installation on a device. Google Play
generates the installable APKs from it. GitHub Releases continues to provide the directly installable
APK; the signed AAB remains retained in the build machine's local release archive.

### One-Time Console Setup

1. Create the app in Google Play Console for `com.cherryai.cherrystudio_app`, complete the store
   listing and required app-content declarations, and ensure at least one AAB has been uploaded in
   Play Console (Google Play API submissions require an initialized app record).
2. Keep the Google-generated Play app signing key. Google Play and GitHub APKs are independent
   channels with different signing certificates, so one channel cannot update an installation from
   the other; switching channels requires uninstalling the app first. The production keystore
   signs AABs only as the Play upload key. See [Android app signing](https://developer.android.com/studio/publish/app-signing).
3. In a Google Cloud project with **Google Play Android Developer API**
   (`androidpublisher.googleapis.com`) enabled, create a dedicated service account with no extra GCP
   project roles and export a JSON key. In Google Play Console under **Users and permissions**, invite
   that service account with empty account-level permissions and app-level permissions scoped only to
   `com.cherryai.cherrystudio_app` (view app information and release to production). Save the JSON
   key as `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` in the GitHub `local-release` environment.

If a prior Play change blocks the upload, resolve its status in Play Console and retry the
failed runner job. Once Play accepts the version code, complete its existing draft on the
workstation as described in step 3.

## Domestic Android Stores

Domestic distribution is paused. The reserved `production-domestic-stores` profile uses its own
channel and disables APK self-installation. Its package, store-specific review states and live
versions are independent of the public APK. See [Domestic Android Store Updates](./domestic-store-updates.md).

## iOS

`build-native` builds the production IPA on the Mac release runner, stages `ios-symbols` locally,
and runs `scripts/verifyIosSymbolPackage.ts` before marking `ios-production` ready. A separate
`submit-ios` job checks `submit-receipt.json` (`check-submit`), verifies the archived IPA checksum
against `ios_production_sha256` and the symbol manifest (`verify-ipa`), re-runs symbol package
verification, and calls `submit-store --platform ios` (`scripts/release/appStoreDirect.ts`) to
upload the IPA directly to App Store Connect via `xcrun altool --upload-package`.
The workflow does not attach the IPA to a public release.

### Native crash symbols

The production EAS iOS hook runs after archive/export. It stages the original dSYMs, the archive
Info.plist, a manifest with build ID, IPA checksum and image UUIDs, and a verification receipt in
the local `ios/build/ios-symbols` directory before contacting Sentry.

Three targets gate submission: CherryStudio, ExpoWidgetsTarget, and CherryShareExtension. Each
distributed architecture must match the archive, an original dSYM with the same UUID, debug info
and nonzero source-line coverage, and a Sentry Mach-O record with the same UUID, architecture and
`debug` feature. The pinned Sentry CLI and Xcode's DWARF statistics inspect local evidence.
Project and DSN identity are cross-checked when the token can read the project and its client
keys. An unavailable identity scope is recorded in the receipt.

Other frameworks, extensions and dylibs are inventoried separately. Matching available symbols
are submitted best effort after Cherry's remote verification. The release summary lists each
vendor slice as `missing`, `limited`, `debug-present` or `uninspectable`, with its upload result
when applicable. `debug-present` establishes some source-line coverage. Individual frames may
still lack line information. A missing third-party file or rejected third-party upload allows
submission once all three Cherry targets and the archived recovery package pass.

The `submit-ios` job verifies the archived `.ipa` checksum and `ios-symbols` directory on the Mac
release runner (matching build identity, manifest and archive checksums, extracted UUIDs,
source-line coverage and remote evidence for the three targets) before calling `xcrun altool --upload-package`.
Validation failure stops submission. Retention depends on the Mac archive pruning policy (5 newest
stable versions and 1 prerelease; pin a version directory with `.pin` when longer retention is
required).

### Recovery with the same build

If Sentry upload fails or hits the hook deadline after local validation, `releaseLocalBuild.ts`
retains the signed IPA, `build-manifest.json`, and `ios-symbols` (with `upload.pending`) under a
non-`.complete` recovery directory (`<release-root>/cherry-studio-app/<tag>/ios-production/pending-symbols-.../`).
It does not publish `.complete` or allow `submit-ios` until recovery passes. Once Sentry service or
credentials are restored, export the release's `EXPO_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, and
configured `SENTRY_URL` on the Mac release runner and promote the retained build into a reusable
`.complete` archive without recompiling:

```bash
node --import tsx scripts/releaseLocalBuild.ts recover-ios --pending-dir <pending-dir>
```

Then choose **Re-run failed jobs** in GitHub Actions so `build-native` reuses the recovered
`build-*` archive via `findCompleteBuild` (without incrementing the build number) and `submit-ios`
verifies the IPA and uploads it to TestFlight with `submit-receipt.json`.

Recovery verifies the retained original dSYMs and their build-bound target fingerprint before
uploading the required dSYMs. It checks Sentry again and writes `ios-symbol-verification.json`.
Preserve that receipt with the release evidence. If the original app dSYMs are
actually missing, recover matching originals first. Rebuilding cannot repair an already shipped
binary's identity.

For the first production acceptance, use the exact candidate IPA and archived dSYMs to resolve
a known project code address to a source file and line for each of the three targets. Verifying
the symbol recovery package is independent of submitting the build to TestFlight.
See [iOS symbol recovery records](../references/ios-symbol-recovery.md) for build 59.

A successful workflow means the upload completed. Apple processing, compliance questions, tester
groups, invitations, and any external beta review remain in App Store Connect. The workflow does
not configure groups or submit the app for an App Store public release.

## Failure Recovery

- On failure, save the job ID, error, and logs. Retry unchanged only for a transient failure; if the
  same error recurs, change the approach instead of retrying again.
- Prefer **Actions → [Release Retry](../../.github/workflows/release-retry.yml)** (`workflow_dispatch`
  on `main`) to recover or retry a single step for a tag without re-running unrelated targets:
  - `recover-ios-symbols`: auto-discovers `pending-symbols-*` (or uses an explicit `pending_dir`),
    runs `recover-ios`, and uploads the IPA directly to App Store Connect via `submit-store`.
  - `recover-android-public-sentry` / `recover-android-google-play-sentry`: when an Android build
    exited nonzero after signing (for example, a transient Sentry upload error), `releaseLocalBuild.ts`
    retains the signed APK/AAB and Gradle workspace under `pending-android-*`. These actions rerun
    only the Sentry Gradle `--rerun` upload tasks via `recover-android`, promote the original binary
    without burning another `versionCode`, and (for Google Play) upload directly to Play Console via
    `submit-store`.
  - `stage-github` / `stage-gitcode`: re-verify the archived public APK checksum and stage only the
    selected site.
  - `resume-google-play` / `resume-ios`: inspect `submit-receipt.json` and check Play Console
    bundles / App Store Connect REST API `GET /v1/builds` (Team API Key mode; Apple ID fallback
    mode cannot query `/v1/builds` for pre-upload reconciliation) before uploading—reconciling
    already-uploaded binaries without creating duplicates, or uploading the archived binary directly
    when missing.
  - `upload-embedded-updates`: idempotently registers embedded JS bundles from completed archives.
  - `rebuild-apk` / `rebuild-aab` / `rebuild-ios`: rebuilds only the selected target when no valid
    archive or recovery directory exists.
- If a staging or submission job (`stage-github`, `stage-gitcode`, `submit-google-play`, or
  `submit-ios`) or a partial `build-native` run fails, **Re-run failed jobs** in GitHub Actions
  also reuses already-complete local archives via `findCompleteBuild` for the same tag and commit SHA.
- If **Publish Release** fails for one site after the other succeeded, rerun
  `pnpm release:publish --tag v<version> --target github|gitcode ...` (or re-run the failed job in
  **Actions → Publish Release**) without re-staging binaries.
- Before retrying an interrupted store submission manually, check App Store Connect / Play Console
  and `submit-receipt.json`. If a store already received the build before the receipt recorded
  `succeeded`, run
  `node --import tsx scripts/releaseLocalBuild.ts record-submit --build-dir <archive-dir> --build-id <build-id> --status succeeded`
  on Mac Studio (or complete the existing draft directly in the console).
- **Re-run all jobs** reuses complete archived builds for the same tag and commit SHA by default;
  keep the original build and receipt when retrying delivery.
- Local archives keep the 5 newest stable versions and 1 prerelease by default (honoring `.pin`
  files inside version directories). Recover the public APK from the GitHub/GitCode release or the
  Mac archive; recover the Google Play AAB or domestic APK from the Mac archive directory under
  `${RUNNER_RELEASE_ROOT:-$HOME/releases}/cherry-studio-app/<tag>/` (using `release-manifest.json`
  for domestic store builds rather than substituting the public APK).

## Release Dry-Run And Runner Verification

Use **Actions → [Release Dry-Run](../../.github/workflows/release-dry-run.yml)** (`workflow_dispatch`
from `main`) to verify the release pipeline without shipping a release—for example when onboarding a
new Mac runner, after macOS/Xcode/NDK or proxy changes, before a major release, or when benchmarking
build cache changes.

| Mode | What it runs | External side effects |
| --- | --- | --- |
| `preflight` (default) | Mac runner toolchain (`xcrun altool` included), load average & disk baseline, lightweight `--ignore-scripts` install, read-only Expo/GitHub/GitCode/Sentry credential checks, read-only `verify-store-credentials` checks against Google Play API v3 & App Store Connect, and optional 25 MiB HTTP/2 upload probe | Creates and immediately deletes a temporary uncommitted Google Play edit (avoid running concurrently with another Google Play upload using the same service account; never builds, increments native version numbers, or commits store edits) |
| `android-public` | `preflight` + isolated dry-run public APK build (`--dry-run`), Gradle HTML profile capture, and dry-run embedded bundle extraction check (`upload-embedded --dry-run`) | Remote Android `versionCode` increments by 1 (same as `Branch Build`); no store, GitHub/GitCode Release, or Sentry writes |
| `ios-production` | `preflight` + isolated dry-run iOS IPA build (`--dry-run`), offline IPA, archive and dSYM checks for all three targets, and dry-run embedded bundle extraction check | Remote iOS `buildNumber` increments by 1; no TestFlight or Sentry writes |
| `full` | `preflight` + full 3-target parallel dry-run (`android-public` + `android-google-play` + `ios-production`) | Remote native build numbers increment; no store submissions, GitHub/GitCode Releases, or Sentry writes |

Safety guarantees built into `Release Dry-Run` and `scripts/releaseLocalBuild.ts`:

- A secret-free `ubuntu-latest` `validate` job verifies `inputs.ref` is already merged into `main`
  (`git merge-base --is-ancestor`) and supports the requested dry-run mode before any job runs on
  the Mac Studio runner or touches `local-release` secrets.
- Workflow permissions are strictly `contents: read`; no job dispatches store submissions or creates
  GitHub/GitCode releases, and `dry-run-build-mac` uses a dedicated concurrency group
  (`cherry-studio-app-release-dry-run-build`) so a dry-run can never evict a queued production
  `Release` run.
- Dry-run builds require an explicit isolated `--root` outside production release roots, force
  `EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE=0`, skip `latest` symlink updates and archive pruning, write
  under `$RUNNER_TEMP/release-dry-run` (always cleaned at job exit), upload only lightweight
  diagnostics (`timings.json`, `gradle-profile.html`, `build-manifest.json`, `SHA256SUMS`) as a
  7-day artifact, and stamp `dryRun: true` into `build-manifest.json`.
- `findCompleteBuild`, `findLatestPendingBuild`, `submitStoreArtifactDirect`, `verifyArchivedApk`
  (GitCode staging), and non-dry-run `uploadEmbeddedBundleFromArchive` structurally validate
  `build-manifest.json` and refuse any archive marked `dryRun: true`.
- With `test_sentry_upload=false` (default), the iOS check unpacks the exported IPA and compares
  each app, widget and share extension UUID/architecture set with its archived executable. Each
  matching archive dSYM slice must contain `debug` information and positive `sourceLineBytes`.
  The check thins multi-architecture files before inspection and records per-slice results in
  `build-manifest.json` under `offlineIosSymbols`. The production Sentry verification gate still
  requires remote evidence. Enable `test_sentry_upload` only for intentional real uploads.

Before tagging, run `ios-production` or `full` on the trusted candidate with `ios_compiler_cache=auto`
and `test_sentry_upload=false`. Check for `cache=xcode-cas` in the summary and all three identifiers
in `offlineIosSymbols`. A successful fallback build validates only the cache mode it used. For a
comparison, choose `ccache` (falls back to off when unavailable) or `off`. Android NDK caching
defaults on via `android_ndk_ccache` and stays independent in `full` mode. Repository cache
disables take precedence. Enable `xcode_cas_diagnostics` for compiler remarks when investigating
cache misses. Each build consumes remote build numbers as shown above.

### Verified compiler-cache baseline and regression triage

Reference Mac Studio (`mac-studio`) measurements recorded after landing the Xcode 27 CAS and Android
NDK `ccache` pipeline (PR #2495), compared against the last pre-change production release (`v0.7.1`):

| Run | Profile / scope | Xcode | iOS native compile (`Gymfile → Bundle RN`) | iOS `RUN_FASTLANE` / total | `android-public` `RUN_GRADLEW` / total | `android-google-play` `RUN_GRADLEW` / total | Symbol / Sentry verification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `48949690474` (`2026-12-12`, `v0.7.1`) | Production release, real Sentry, pre-CAS (`ccache`), no Android NDK `ccache` | `27.2` (`27B52`) | `4m28s` (`268s`) | `8m17s` / `12m03s` (pre-`START_BUILD` `50s`) | `9m57s` / `11m00s` | `5m46s` / `6m39s` | Real Sentry upload verified (3 iOS targets + Android symbols) |
| `49537676120` (`2026-12-15`, `443202ee`) | Full dry-run, cold cache, `test_sentry_upload=false` | `27.3` (`27C47`) | `3m23s` (`203s`, CAS `495/7501` = `6.6%`) | `5m27s` / `8m11s` | `8m57s` / `9m48s` (cold NDK `ccache`) | `4m23s` / `5m08s` (warm NDK `ccache`) | `offlineIosSymbols` passed for all 3 targets |
| `49705447734` (`2026-12-16`, `8ede826d`) | Full dry-run, warm cache, `test_sentry_upload=true` (preflight warned: load `14.68`, upload `3.07 MB/s`) | `27.3` (`27C47`) | **`1m38s` (`98s`, CAS `6693/6693` = `100%`)** | `6m32s` / `13m16s` (pre-`START_BUILD` `3m56s` due to proxy lag) | `9m01s` / `11m06s` (includes `98s` Sentry + `172s` Gradle startup/config under load) | **`4m57s` / `5m39s`** (warm NDK `ccache` + real Sentry) | iOS `download-verified` (`slices: 3`); Sentry server verified iOS `debug+symtab+unwind` and Android ELF + `sourcebundle` native sources |

Use archived per-release `timings.json`, `build-manifest.json`, `gradle-profile-summary.json`, and
`ios-symbol-verification.json` under `${RUNNER_RELEASE_ROOT:-$HOME/releases}/cherry-studio-app/<tag>/`
to diff future builds against this baseline:

- **iOS `cacheHitRate` drops sharply on a warm runner**: check `xcodeBuild` in `timings.json` first
  (an Xcode update starts a new `xcode-cas/v1/<Xcode-build>/<tier>` store, so one cold fill is
  expected). If `xcodeBuild` is unchanged, check `nativeCompilerCache` / `cacheSelectionReason` for
  fallback to `ccache` or `off`, or run a dry-run with `xcode_cas_diagnostics=true`.
- **Total wall clock regresses while native compilation stays fast**: separate `easBuildMs` minus the
  sum of `eas.*` entries in `stageTimingsMs` (pre-`START_BUILD` Expo/Apple API latency) and check
  preflight's 25 MiB HTTP/2 upload probe and 1m load average. In run `49705447734`, slow proxy routing added `3m06s`
  before `START_BUILD` on iOS even though Xcode CAS hit `100%`. On Android, check
  `gradle-profile-summary.json`: warm NDK CMake modules stay at a few seconds (`Skia` ~`4s`,
  `quick-crypto` ~`2.4s`, `reanimated` ~`9s`), while R8 (`~97–114s`), Metro/Hermes (`~86–103s`),
  and Sentry uploads dominate total time.
- **Benign Xcode 27 CAS `dsymutil` warnings**: `cannot copy parseable Swift interface /^toolchain/...`
  and `/^src/sentry-xcframeworks/...` appear under CAS prefix mapping because LLDB `.swiftinterface`
  copies are skipped for virtual prefix paths. Treat them as non-fatal as long as
  `ios-symbol-verification.json` reports `download-verified` (or `offlineIosSymbols` passes all three
  targets in dry-run).
- **Isolating a suspected cache regression**: set repository variable `CHERRY_DISABLE_XCODE_CAS=1`
  or `CHERRY_DISABLE_ANDROID_CCACHE=1` before starting a new dry-run or release build to compare
  against the previous non-CAS / uncached path without changing code.

## Release Status

Keep one `release-status.md` per version outside the repository, with a row for each channel:
GitHub, GitCode, TestFlight internal, TestFlight external, App Store, Google Play, HONOR, Xiaomi,
OPPO, and vivo. Track the Feishu version page for stable releases in the same file. Each row
records the version/build, the status in the platform's own wording, when it was observed, and a
link. Update a row whenever its channel changes state. Uploaded, submitted, approved, and available
are different states; record `unknown` rather than inferring one, and do not infer the external
TestFlight result from App Store approval. Open an issue for anything left unfinished after the
release, such as fixes that have not reached `main`.

Record separate dates for completion of the release operation and confirmed availability.
The workflow summary and Mac archive identify what was built and uploaded. The download sites,
tester groups and store consoles establish what their users can access.

## References

- [Local EAS builds](https://docs.expo.dev/build-reference/local-builds/)
- [Upload an AAB to Play Console](https://developer.android.com/studio/publish/upload-bundle)
- [Google Play Android Publisher API](https://developers.google.com/android-publisher)
- [App Store Connect upload tools](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds)
