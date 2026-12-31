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

## Linux session lifetime

iOS (JavaScriptCore) and Android (V8) start their workers on demand. Each can retain one
successfully committed Linux kernel on its owning thread, sleeping between calls. File
handles are reopened and verified for each command. Leaving a chat does not end the session.
Switching storage generations releases it. After process death the next approved command
can recover a matching installer snapshot or boot from the current disk.

On iOS a memory warning releases an idle context immediately. A warning during a command
schedules release after the command. If enough memory remains at commit, the worker can
wait up to three seconds for the normal idle checkpoint to start. Only this checkpoint can
reuse the outgoing context. Another warning releases the waiting context immediately.
Android also checks system memory after each eligible command and on background
memory callbacks. Backgrounding alone does not force a reboot. Neither worker runs a guest
timer loop between commands.

Use an updated host from the producer below and sign its new digest into the channel to enable
reuse. Native code requires the environment version in both the app request and the signed
host response for interactive commands. This prevents older offline-only clients from silently
running an online root command.

## Runner inputs

[Branch and test builds](../../docs/guides/local-builds.md#workspace-development-builds)
and [native releases](../../docs/guides/cloud-releases.md#workspace-runtime) use the
[same action](../../.github/actions/prepare-workspace/action.yml) to generate the host,
channel and base resources from the selected source before EAS starts. Both platforms
receive `CHERRY_RUNTIME_CHANNEL` and `CHERRY_RUNTIME_ASSETS`.

With no override the Mac arm64 runner reads [the pinned inputs](../../scripts/runtimePlugins/inputs.json).
It fetches the unkernel SDK, Alpine root image, encoding and streams support and the native
esbuild tool over HTTPS. It checks byte counts and digests before extraction and checks the
kernel before producing `host.js`. The cache is disposable. The same inputs produce the same
channel on both platforms. Only the signed metadata for optional tools goes into the catalog.
The client fetches these packages directly from Alpine or its Tsinghua mirror, in regional
order, and checks every file. Upstream may retire a package during a security update. Refresh
the reviewed package set together or provide a retained channel before retiring old builds.

### Custom archive with retained releases

To support previously pinned projects, supply a reviewed archive with the older catalogs
and bases. Its SHA-256 identifies the toolchain and Linux inputs independently of the branch.
Start from the extracted tools and recipe below. The tar root contains these directories.

- `tools/` contains `unkernel/`, `fast-text-encoding/`, `web-streams-polyfill/` and `esbuild/`.
  Include a working, executable `esbuild/bin/esbuild` for the runner architecture.
- `input/` contains `recipe.json`, the root image and the declared Alpine packages. Give the
  recipe a plugin tag prefix such as `cherry-runtime`. Reserve `host.js` and `kernel.wasm`
  for generated outputs. Do not include either output in the recipe directory.
- Optional `retained/` contains the previous `workspace-runner.json` and the catalog and Linux
  objects under every tag it still accepts. Supply this history for channels with pinned projects.
  Retiring a previous version requires a migration plan. Keep downloadable packages on the mirrors.

After reviewing the source files, run the following from the input archive root on the Mac.
Use `COPYFILE_DISABLE=1` to exclude macOS extended attributes. Keep credentials outside this tree.

```sh
cache="${XDG_CACHE_HOME:-$HOME/.cache}/cherry-studio-app/runtime-inputs"
mkdir -p "$cache"
tmp="$(mktemp "$cache/inputs.XXXXXX")"
set -- tools input
if test -d retained; then set -- "$@" retained; fi
COPYFILE_DISABLE=1 tar -cf "$tmp" "$@"
digest="$(shasum -a 256 "$tmp" | awk '{print $1}')"
mv "$tmp" "$cache/$digest.tar"
echo "$digest"
```

The runner copies the selected archive into a private job directory, checks the digest before
extraction, then runs the checked-out host producer. Each generated tag combines the recipe prefix
with a digest of the approved input pin and generated host bytes. Retries with identical inputs
and host bytes yield the same paths. A changed host gets a new path. The channel places the new
catalog first and keeps compatible older pins. Invalid inputs or incomplete history stop the job.
Publish any custom tool packages under the current tag. The runner removes its extracted
tools and input copy before passing the channel to the native build.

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

Commands and package installs use guest root and the IPv4 TCP bridge. The OS resolves
hostnames. The trusted host checks each numeric destination, including direct IP connections,
before native code opens that same address. Loopback stays inside Linux. Internet and LAN downloads
use the phone’s network permissions. TLS terminates in the guest. Connections close between commands. Setup, probes and
verified plugin extensions stay offline. The npm and pip shortcuts still choose a registry from
`registries.json` using the client's network region.

## Before enabling a channel

Verify distribution rights, signing, asset delivery, cancellation, storage pressure, crash
recovery and physical-device memory. Include a kill between the library commit and disk
confirmation, both with and without journal compaction. A project can only reopen against
its original system digest. Migrating to a different disk recipe remains separate release work.
