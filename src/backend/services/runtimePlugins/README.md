# Runtime plugins

This service prepares Linux environments for [#2786](https://github.com/CherryHQ/cherry-studio-app/issues/2786).
It contains no engine, release catalog, kernel, root filesystem, language runtime or project dependencies.
The [device binding](../../../../modules/workspace-runner/index.ts) is optional. Until a supported
client supplies that module and trusted release pins, device creation returns `null`.

## From selection to offline launch

1. The signed app supplies every approved catalog, host script, kernel and root filesystem.
   iOS reads its resource bundle directly. Android restores a seekable private copy from the
   APK when missing or corrupt. Both verify the pinned digests and byte counts locally.
   Only optional tool archives use the regional GitCode and GitHub mirror order.
2. A project records the catalog digest and exact tool builds. The catalog fixes the Linux build
   each tool needs, including guest architecture, system library and kernel ABI. An installation
   preview resolves conflicts and counts shared files once. Unspecified expansion size stays unknown.
3. On both platforms, a fresh profile starts with the bundled Linux selection. A first approved job can
   prepare its private system image under the same writer as an explicit install. Opening the
   plugin list does not start a VM. Existing selections and project bindings take precedence.
   Only an explicit install or repair downloads missing tool archives. Successful objects survive cancellation
   and process death. An interrupted object starts over. The engine prepares a separate system image,
   closes its writers and boots it offline to run every declared check. Only then does the installer
   record the image hash and move the candidate into the installed directory.
4. Opening uses the same pinned selection and rechecks local bytes. An engine fingerprint change
   requires a fresh probe. Missing or damaged tools require explicit repair. A failed upgrade
   leaves other build keys intact. A project must retain its former selection until it accepts a
   successfully installed replacement.

The catalog describes trusted runtime distributions. For a new online package install, the backend
orders its built-in npm or pip endpoints by the current network region and probes a fixed public
package with a credential-free HEAD request. A failed probe can switch endpoints before launching
the installer. Once started, the job is never automatically replayed. Neither the UI nor Agent
chooses an endpoint. Existing offline projects do not probe package sources. Project dependencies never supply host
code or mirror pins. Network authorization, package scripts, project layers and publishing file
versions belong to the workspace operation.

## Native obligations

The signed module owns channel eligibility, a private persistent root excluded from device backup,
and a fingerprint covering the app, OS and engine. iOS uses the system JavaScriptCore engine. Android uses
V8 in every distribution. The module must return no configuration on an unverified platform.
Reading configuration must leave engines unloaded.

The service hashes profile and active storage identifiers into a scope. Under that scope, use
`objects/<sha256>` for immutable downloads, `installations/<key>.part/system.img` for preparation
and the read-only offline probe, and `installations/<key>/system.img` for the published image.
The native boundary must resolve the keys under its own root, reject links and escaping paths,
and verify opened object handles. Only trusted host code can hold the file bridge. Keep the guest
isolated from app paths and place all mutable project writes outside the installation.

Each native call takes a fresh attempt ID. Cancellation must interrupt pending and running work on
an independent path. Close the call's handles and sockets before settling. A caller can then
reclaim the candidate safely. For an approved offline command, a compatible native runner may
keep one idle kernel after committing the journal. It must stop driving timers between jobs.
The next call must reopen verified handles and match the original scope, project, installation
and committed length. Failed or interrupted attempts always discard the running state.

## One project per workspace folder

The plugin page lists compatible tools and previews missing bytes before a user starts a download.
The active installation is the default for new projects. The first approved job binds its folder
to exact builds before executing, so changing the default cannot change an existing project's base.
An installed superset can extend an existing folder on its next operation. The installer checks
the additional archives and mounts them offline against the original system and project journal.
Only a successful install, probe and sync can advance the native cursor. The separate tools receipt
then avoids repeating setup. Missing archives leave the original environment usable. Replacing or
removing a pin never rebases project blocks. For the first device catalog, a replacement host can
reopen its existing disk key only when the full disk recipe still matches the reviewed digest.

`run_workspace` loads on demand after a user selects a folder on a supported device. Exact local
metadata probes use fixed BusyBox applets. Other offline runs follow the Agent's approval setting.
Network installs require explicit consent even in automatic mode. In an interactive chat the user
can separately remember offline runs, npm installs or pip installs for this Agent and folder.
The grant lives in the current conversation lane in memory. Restarting, changing models or
discarding the lane clears it. Imports and exports always require a new decision.

Ordinary commands have no network. Only their selected
UTF-8 file revisions appear in the read-only `/workspace` mount. An optional stdout destination
uses the existing `write_file` owner for authorization, version checks, conflicts and artifacts.
This is explicit import and publication. It does not synchronize every file in a folder. A failed
publication leaves a successful local command committed, so the caller must inspect the result
before retrying. A package job receives the selected registry and no mounted Cherry files.

Each successful command syncs Linux and the block device before publishing the project's committed
byte length. Uncommitted tails are discarded on the next open. A host fingerprint change requires
a new offline probe against the existing image. A project rejects a different system image digest,
including a rebuilt image with the same version. Moving such a project requires explicit migration.
Install archives are optional at execution time. The catalog, authenticated host, kernel, root
filesystem and installed image remain necessary.

## Release boundary

The [native module](../../../../modules/workspace-runner/README.md) has no published catalog pins.
Eligible builds still require channel delivery, licensing review, real-device resource and
interruption checks, and acceptance with the actual distribution channels. Local developer
testing uses a development client and local assets. It does not establish store availability.
