# Application Updates

Cherry Mobile uses `expo-updates` and EAS Update for compatible JavaScript and ordinary asset
changes on iOS, Google Play, domestic Android stores, and the public APK distributed through
GitHub/GitCode. Existing installations must first install a new native package containing this client. Development and
Storybook disable automatic OTA updates and continue using Metro.

## Startup And Compatibility

The native client checks asynchronously on cold launch, downloads a compatible update, and uses it
on a subsequent cold launch. `fallbackToCacheTimeout: 0` keeps startup from waiting for the network.
This OTA path has no application-owned reload call, update dialog, foreground polling, or background task.
The separate installed-package updater can remind users and handle explicit update actions.
Active conversations are not restarted. Offline launches use available downloaded or embedded
code; incomplete downloads do not become runnable updates.

Keep OTA terminology, runtime fingerprints, update IDs, and channel names out of user-facing UI.
These details belong in diagnostic bundles and crash reports. Visual acceptance markers must stay
in isolated local test fixtures and must not enter application source or published updates.

`runtimeVersion.policy: fingerprint` derives compatibility from dependencies, native modules,
configuration, and config plugins. A changed fingerprint requires a new native package before
that runtime can receive updates. Never override a runtime to force compatibility.
`fingerprint.config.js` excludes Expo version/build-number fields because EAS assigns native build
numbers remotely; these numbers do not change the JS/native interface. It also excludes AnyDoc's
version-pinned `ios/AnydocCore.xcframework` download, which exists only after installation on macOS
but is included in Android's package-directory hash. This keeps Android fingerprints consistent
across macOS and Linux; AnyDoc's package version and native sources remain compatibility inputs.
Generated `node_modules/.bin` command shims are also excluded because pnpm embeds absolute install
paths in them, which differ between the checkout and EAS's temporary build directory.
Permissions, widgets, extensions, reporting policy, native dependencies, and plugins remain
compatibility inputs.
Other conservative fingerprint inputs, including package versions, `eas.json`, `patches/`, and files
imported by `app.config.ts`, can also require a new package. Only edits confined to application
source, translations, and ordinary assets are OTA candidates; `pnpm update:check <target>` gives
the authoritative answer for the current checkout.

Keep persisted data and migrations compatible with previous working and embedded code: after a
failed launch the client can fall back to older code, which does not undo SQLite or user files.
OTA publication must comply with store review rules and cannot bypass review requirements.

## Distribution Channels

| Build profile and platform | Update channel | EAS environment | Direct APK checks |
| --- | --- | --- | --- |
| `preview`, Android/iOS | `preview` | `preview` | Disabled |
| `production`, Android | `production-apk` | `production` | Enabled |
| `production-google-play`, Android | `production-google-play` | `production` | Disabled |
| `production-domestic-stores`, Android | `production-domestic-stores` | `production` | Disabled |
| `production`, iOS | `production-ios` | `production` | Disabled |
| `development` / `development-simulator` | None | `development` | Opt-in flag |

Platform-specific channels in `eas.json` preserve existing build profile names and release
workflows. GitHub and GitCode distribute the same APK and use `production-apk`. Channels separate
distribution configuration; matching runtime versions additionally enforce native compatibility.

APK checks use the cached network region: `GLOBAL` selects GitHub; `CN` or unknown selects GitCode.
On iOS, StoreKit supplies the current App Store storefront for Apple's release lookup. Without a
storefront, the check reports unavailable rather than guessing from the network or device settings.
Store update channels remain tied to the installed distribution.
Its APK strategy compares the installed
version from `expo-application`, rather than an OTA manifest's version, and packaged builds enable
APK downloads only on the native channel `production-apk`, which an OTA cannot change. A development client
can opt in with `APK_UPDATES_ENABLED=true`. About, diagnostics, analytics, and backup manifests use
the native version/build. See the [APK update service](../../src/backend/services/appUpdate/README.md).

## Local Android OTA integration

`pnpm ota:local build` builds an internal ARM64 Android app named **Cherry Studio OTA** with
`com.cherryai.cherrystudio_app.ota`. It uses a separate fingerprint and the `production-apk`
request header. The signed manifest supplies every bundle and asset URL. The app ships only the
manifest address and the public verification certificate. It does not need admin credentials,
storage endpoints, or a second download implementation. Existing EAS profiles and release
workflows continue to use their own settings.

Use Node 24, the Android SDK build tools, `rsync`, `unzip`, and the [local EAS prerequisites](./local-builds.md#prerequisites).
Set these variables in the shell or the ignored `.env.local`. Keep both directories outside
the app checkout.

| Variable | Value |
| --- | --- |
| `OTA_PUBLIC_MANIFEST_URL` | HTTPS integration endpoint on `*.workers.dev` ending in `/v1/manifest` |
| `OTA_INTEGRATION_DIR` | Absolute path to the integration kit with `mobile/cherry-ota-integration.crt`, `.env.runtime` and `.env.release` |
| `OTA_SERVER_DIR` | Absolute path to the trusted OTA service checkout with its publishing dependencies installed |

The build copies only the public certificate from the kit into a temporary project. It uses
local versioning and disables reporting and APK installation. Build and export use identical
temporary EAS settings because `eas.json` contributes to the fingerprint. Rebuild and register
any APK that predates native bundle diffing support.

Registration reads `.env.runtime` and publishing reads `.env.release`. Each provides
`OTA_BASE_URL` matching the manifest origin and a role-specific `OTA_TOKEN`. Publishing also
requires `OTA_VERIFICATION_SECRET`. Keep credentials out of the app environment. The service
must support `/admin/v1/updates/patch-bases` and its local `uploadDraft(file, env, embeddedBase)`
must accept the embedded bundle.

1. Run `pnpm ota:local build`, then `pnpm ota:local register`. The script inspects
   `.context/ota/internal.apk` and stages the actual embedded update ID, certificate fingerprint,
   channel, app version, build number and native fingerprint. The build ID is the APK SHA-256.
   The commit field records the local checkout's HEAD, which does not describe uncommitted edits.
2. Install this APK on an isolated Android emulator. Confirm the embedded app launches before
   running `pnpm ota:local distribute`. This step confirms delivery to the integration service.
3. After a compatible change, run `pnpm ota:local export "Describe the change"` and
   `pnpm ota:local upload`. Keep the original APK alongside the export. The publisher extracts
   `assets/index.android.bundle` from the matching distributed APK and passes the temporary
   file, embedded update ID, SHA-256 and size to the service's local upload script. That script
   can generate separate patches from the embedded bundle and the previous OTA. Only the
   target bundle, its assets and useful patches go to storage. The APK, temporary base and
   private source map stay local. Retry a failed upload with the same APK and export.
4. Check `pnpm ota:local status`. Review the generated `.context/ota/activation-<draft-id>.json`
   against the active group. The file starts with `sentryVerified` set to `false`. Confirm
   source-map processing for the exact bundle before setting it to `true`. Activate separately
   with the OTA service's CLI using the release role and the generated activation file.

For a first-update patch, check that `patches` in the upload output contains a `baseUpdateId`
matching the APK's `embeddedUpdateId`. A patch for the previous OTA serves a different base.
Start from the embedded version and check the actual bundle response and applied bytes.
The presence of a patch in a draft alone cannot prove device delivery.
Cold-launch once for the background download. After it finishes, force-stop and launch again.
Compare the running update ID with the activated update and confirm a subsequent check returns
a signed no-update directive. Other channels and fingerprints must not receive this update.
Archive the ignored `.context/ota` directory before starting a different native build.

## One-Time Setup

Use the existing Expo project, authentication, and EAS environments in
[Native Releases](./cloud-releases.md), with the pinned release CLI version, currently `27.11.0`.
The OTA Update workflow uses the existing `EXPO_TOKEN` Actions secret.

Run `eas channel:list`, then create any missing channels and their same-named branches:

```bash
eas channel:create preview
eas channel:create production-apk
eas channel:create production-google-play
eas channel:create production-domestic-stores
eas channel:create production-ios
```

Keep `PROFILE`, `APK_UPDATES_ENABLED`, `DOMESTIC_STORES_ENABLED`, `ANDROID_COMPRESS_NATIVE_LIBS`, and
`EXPO_PUBLIC_STORYBOOK_ENABLED` out of shared EAS environments; remote variables can otherwise
override publication configuration. Build profiles in `eas.json` own `PROFILE` and
`ANDROID_COMPRESS_NATIVE_LIBS`. `APK_UPDATES_ENABLED` additionally controls native APK installation permission: the APK build
profile enables it and Play/domestic store profiles disable it. It remains an opt-in development
switch at build and Metro time. `DOMESTIC_STORES_ENABLED` is enabled only by the domestic Android
profile and is forwarded unchanged by the OTA target resolver. Native SDK selection must not use
the worker-only `EAS_BUILD_PROFILE`, which is absent during build submission and OTA fingerprinting.
`EXPO_PUBLIC_STORYBOOK_ENABLED` is a local development switch. Packaged apps route update
actions using the embedded native channel.
Other service settings and credentials still come from the selected environment. Client/config
values must be readable during both builds and updates; Secret-only values cannot be read by
EAS Update.

The native [release workflow](./cloud-releases.md) builds on Mac Studio. The OTA publication
check still queries finished EAS cloud build records by platform, channel and runtime. A runtime
introduced only by a Mac Studio build has no matching cloud record and the check stops publication.
A development client also needs
rebuilding after adding these native dependencies. Account configuration, native builds,
publication, and device acceptance are separate explicitly authorized actions.

## Publishing

Native releases stay on version tags. OTA publication is a manual GitHub workflow for
JavaScript-only fixes between tags; branch pushes and tags never publish updates.

1. Merge the fix to `main` as usual.
2. Create a hotfix branch from the release tag that installed builds run, cherry-pick only the
   fixes to deliver, and push it. Publishing from `main` would also ship unreleased features:

   ```bash
   git switch -c hotfix/v0.3.0-ota v0.3.0
   git cherry-pick <fix-commit>
   git push -u origin hotfix/v0.3.0-ota
   ```

   Optionally run `pnpm update:check apk` (or `google-play`, `domestic-stores`, `ios`) on the branch
   first.
3. In GitHub Actions, run [OTA Update](../../.github/workflows/ota-update.yml) with the branch as
   `ref`, the targets (`all` by default), and a message.

`all` includes `apk`, `google-play`, `domestic-stores`, and `ios`. Every selected channel must have
a finished EAS build with the same runtime before anything publishes. Until the domestic channel
has its first compatible build, select an existing target explicitly; `all` fails the receiving-build
check. The native tag workflow currently skips domestic builds. Adding native vendor integrations
requires a [native release](./cloud-releases.md#domestic-android-stores) before publishing compatible
JavaScript-only fixes to that channel.

The workflow pins the commit, then:

- **Check** lists the commits since the nearest version tag, and rejects a ref that is the tag
  itself. For each target it resolves the runtime fingerprint with the build profile's
  `eas.json` env and requires a finished EAS build on that channel with the same runtime. Any
  failing target stops the run before anything publishes: the change needs a native release.
- **Publish** runs one job per target from the checked commit. It checks again, publishes with the
  pinned CLI, verifies EAS used the checked runtime, uploads that export's source maps to Sentry
  (three attempts), and keeps `dist/` as a 90-day artifact.

The run summary records the commits, receiving app versions and build numbers, runtimes, and update
group IDs. Every update reaches all compatible installations on its channel; there is no staged
rollout or rollback. Fix a bad update by publishing a corrected one. Reverting Git does not change
running clients; only a newly published update does.

If a publish job fails after its update was published (for example, the Sentry upload), re-run
that job: it republishes identical code as a new group and retries the upload. Export artifact
names include the run attempt, preserving each publication's files without collisions on retries.
Inspect adoption and failed installs on the EAS update page.

`scripts/publishUpdate.ts` implements both steps and refuses to publish release channels outside
GitHub Actions. Its fixed targets reject overriding channel, branch, environment, input directory,
JSON output, or platform. Source maps upload through
`eas env:exec production "pnpm exec sentry-expo-upload-sourcemaps dist"`, which needs the existing
`SENTRY_AUTH_TOKEN` readable in the production EAS environment. Preserve native Sentry release/dist
values; filter a group's events by the `ota.update_id`, `ota.channel`, and `ota.embedded` tags. A
backported debug-meta integration fills missing Hermes bundle debug IDs for SDK 7.11. See
[Observability](../../src/frontend/appShell/observability/README.md).

Preview packages are built locally and are not recorded on EAS. Publish to them from a clean
checkout with `pnpm update:preview --message "..."` (both platforms; add `--platform` to select one);
there is no runtime check or source-map upload. Do not republish a preview bundle to production.

## Download Size

SDK 58 supports bundle diffing, explicitly enabled here. EAS serves a patch when available and
sufficiently smaller than the new bundle, and unchanged assets are reused. Patches are not
guaranteed for every update pair or immediately after publication. A first update through
EAS needs the installed build's embedded bundle as a patch base. Without a matching patch
the client downloads the full JavaScript bundle and any missing assets.

For [local Android integration](#local-android-ota-integration), the exact embedded bundle
supplies the first patch base on the publishing machine. The client requests a patch from
the signed manifest's launch URL and verifies the reconstructed bundle against its hash.
When a matching patch is unavailable or cannot be applied, the client can download the full
JavaScript bundle. Full APK and store updates remain separate.

## Acceptance

Before the first production publish, cover newly built eligible clients on iOS, Google Play,
domestic Android stores, and public APK:

- Download and activation on the subsequent launch, including offline and interrupted downloads.
- Channel/runtime isolation; Play and domestic store clients remain unable to open APK downloads
  even with an enabled OTA flag.
- No active-chat reload, and retained drafts/history through an update.
- Native version/build display, diagnostic update ID/channel/runtime/embedded-launch status, and
  Sentry source-map matching for the exact published export.
- Actual bytes transferred for a small fix, distinguishing patches from full JavaScript bundles.
  Expo update logs can confirm a successfully applied patch.

Source regressions cover installed-version comparisons and distribution gates. Native activation,
fingerprint parity, and measured savings require authorized builds and device/server
checks; source changes and lint do not establish these outcomes.

Domestic store checks use vendor client queries or the existing GitCode query as described in
[Domestic Android Store Updates](./domestic-store-updates.md).

## References

- [EAS Update setup](https://docs.expo.dev/eas-update/getting-started/)
- [Runtime compatibility](https://docs.expo.dev/eas-update/runtime-versions/)
- [Download strategies](https://docs.expo.dev/eas-update/download-updates/)
- [Bundle diffing](https://docs.expo.dev/eas-update/bundle-diffing/)
- [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/#software-requirements)
