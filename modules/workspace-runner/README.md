# Workspace runner

Cherry's optional Expo binding for [downloadable workspace plugins](../../src/backend/services/runtimePlugins/README.md).
Both base modules are inert without build-owned metadata. No JS engine, kernel, root image, plugin
catalog, language runtime or dependency archive is vendored here.

## Channel integration

- On iOS the system JavaScriptCore host requires iOS 27.2 or newer. Put the channel's
  `workspace-runner.json` contents in the signed `CherryWorkspaceRunner` property.
- Android requires API 37 or newer, arm64 and a signed `workspace-runner.json` asset.
  The app includes the Javet V8 Android library in its base module. Only an approved
  workspace operation creates a V8 runtime on the native worker.
- The JSON object supplies numeric `protocol` (1), guest `architecture`, numeric `kernelAbi`,
  `hosts` (approved host script SHA-256 digests) and `catalogs` (current catalog first, then
  accepted older pins). Each catalog pin follows the
  [runtime manifest](../../src/backend/services/runtimePlugins/catalog/manifest.ts) asset schema.
  The app supplies the channel identity, private root and fingerprint. Catalog or project files
  cannot add trusted host scripts. Never publish local validation pins.

The config plugin embeds the same approved catalogs, host scripts, kernels and root
images in both apps. Android materializes missing or damaged files from the APK for
random access. iOS reads the signed bundle directly. The app keeps writable project
disks, tool installations and selections outside these resources.

## Offline session lifetime

iOS (JavaScriptCore) and Android (V8) start their workers on demand. Each can retain one
successfully committed offline kernel on its owning thread, sleeping between calls. File
handles are reopened and verified for each command. Leaving a chat does not end the session.
Switching storage generations releases it. After process death the next approved command
boots from disk.

On iOS a memory warning releases the idle context or schedules its release after the current
command. Android also checks system memory after each eligible command and on background
memory callbacks. Backgrounding alone does not force a reboot. Neither worker runs a guest
timer loop between commands.

Use an updated host from the producer below and sign its new digest into the channel to enable
reuse. Older pinned host scripts still run one command per instance. They cannot opt in through
a project or an over-the-air change.

## Authenticated host artifact

The producer works outside Metro and the app dependency graph. Use reviewed, extracted
packages under `$TOOLS`, named `unkernel` (tested input `0.3.0-261211-8c60aa6`),
`fast-text-encoding` (1.0.6), `web-streams-polyfill` (4.2.0) and `esbuild` (0.27.0,
with a working platform binary). The SDK's web entry and its own uncompressed sparse
disk seed are bundled with the guest bridge. The matching Wasm kernel stays separate.

Prepare `$INPUT/recipe.json` with a `tag` and `releases` following the
[manifest schema](../../src/backend/services/runtimePlugins/catalog/manifest.ts).
In the recipe, replace each asset object with its single local filename. Use `host.js` and
`kernel.wasm` for the generated inputs. Supply an approved Alpine root image and the full
set of signed Alpine `.apk` packages for each tool, including transitive dependencies for
the guest ABI. Reference shared inputs by the same filename. Keep exact Linux requirements
and executable checks such as `[["node","-v"],["npm","-v"]]`. User project dependencies
are resolved separately at install time.

```sh
node --experimental-wasm-jspi scripts/bundleRuntimeHost.mjs "$TOOLS" "$INPUT"
pnpm exec tsx scripts/stageRuntimePlugins.ts "$INPUT" "$OUTPUT"
export CHERRY_RUNTIME_ASSETS="$OUTPUT"
export CHERRY_RUNTIME_CHANNEL="$(cat "$OUTPUT/workspace-runner.json")"
```

These commands write local files only. Review the host, licenses, pinned versions and
catalog digest before signing. Keep earlier catalogs and Linux files for existing projects.
Only the tool packages under `$OUTPUT/<tag>/` need to be published on the built-in mirrors.

For local development, serve the tool packages at
`http://127.0.0.1:18867/CherryHQ/cherry-studio-app/releases/download/<tag>/<name>` and
start Metro with `EXPO_PUBLIC_RUNTIME_FIXTURE=1`. Reverse this port for an Android emulator.

The host receives file handles by name. Only package installation uses the socket bridge and
the selected service in `registries.json`. The guest terminates TLS. A package that needs another
download host or an incompatible native binary can fail. No project setting can change the
built-in routing list. Keep the release host's copy aligned with the selecting client.

## Before enabling a channel

Verify distribution rights, signing, asset delivery, cancellation, storage pressure, crash
recovery and physical-device memory. The project journal currently grows with changes.
A project can only reopen against its original system digest. Project migration and journal
compaction remain separate release work.
