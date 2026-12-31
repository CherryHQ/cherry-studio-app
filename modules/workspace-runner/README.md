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

## Authenticated host artifact

The release producer builds a separate host script. Run `guest/environment.js` first, then
provide UTF-8 encoding with streaming and fatal decoding, Latin-1 decoding and web streams.
Bundle `guest/host.js` with the matching unkernel web SDK and uncompressed KWsparse data-disk
seed. The entry calls `installWorkspaceHost(sdk, () => seedBytes)` once. Use a local file URL
for the bundled SDK. The kernel and root filesystem remain separate authenticated objects.
The SDK disk adapter depends on the tested CowDisk flush API. Repeat the prepare, offline probe,
online package install and fresh-engine recovery sequence before accepting another SDK build.

The host receives file handles by name. Only package installation uses the socket bridge and
the selected service in `registries.json`. The guest terminates TLS. A package that needs another
download host or an incompatible native binary can fail. No project setting can change the
built-in routing list. Keep the release host's copy aligned with the selecting client.

## Before enabling a channel

Verify distribution rights, signing, asset delivery, cancellation, storage pressure, crash
recovery and physical-device memory. The project journal currently grows with changes.
A project can only reopen against its original system digest. Project migration and journal
compaction remain separate release work.
