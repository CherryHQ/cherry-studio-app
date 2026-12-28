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
the installer. Once started, the job is never automatically replayed. The npm and pip shortcuts own this selection.
Ordinary commands can use network tools directly without probing package sources. Project dependencies never supply host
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
reclaim the candidate safely. For an approved Linux command, a compatible native runner may
keep one idle kernel after committing the journal. It must stop driving timers between jobs.
The next call must reopen verified handles and match the original scope, project, installation
and committed length. Failed or interrupted attempts always discard the running state.

## One Linux environment per profile and storage generation

On clients advertising `environmentVersion: 1`, the first execution pins one disk under the
existing exclusive writer. The profile and storage generation determine the native root.
`environment.json` references an existing disk key under `projects/`. On upgrade the current
folder's disk takes precedence. If it has none and there is exactly one old disk, use it. If
there is no unambiguous match, start a fresh disk. Other disks remain untouched. Independent
ext4 journals cannot be concatenated. A corrupt reference or missing selection stops the job.

The selected system image remains read-only. New system files, changes to installed software
and downloads live in its persistent writable overlay. The next command can add compatible
plugins from verified local archives without replacing that image. The tools receipt is recorded
only after installation, checks and sync. The original device catalog keeps its old disk key
only when the complete disk recipe still matches the reviewed digest.

The Agent can discover `run_workspace` before a folder is selected. Commands run as Linux root
under ordinary tool approval. The disk is mutable, so a command name alone no longer proves an
executable is trusted. Package installs keep their existing consent. Conversation grants are
scoped by Agent, linked folder and operation. They do not travel with the disk. File publication
and individual imports always require a fresh decision. Older binaries retain offline per-folder
execution and the earlier tool schema until the native app is updated.

The working directory defaults to `/data/project`. Downloads there, system changes and installed
dependencies are available to other chats and projects in the same profile. A folder supplies
a new read-only `/workspace` view on each run. Only metadata is loaded at mount time. The guest
reads byte ranges on demand. Use `workspace: "private"` to omit the folder or `workspace: "write"`
to work in it and publish a successful batch. With no folder the tool offers Linux and the package
shortcuts without file parameters. Installer shortcuts never mount Cherry files.

The default mount is read-only. With `workspace: "write"`, a successful command publishes new
directories and changed files after unmount. Scratch slots are cleared before use and discarded
afterwards. The file service copies staged bytes into managed storage and commits folder creation,
current version checks and new file entries in a single transaction. It reports managed file IDs
and revisions. A conflict aborts the batch. The normal Linux journal commits independently,
so inspect the latest state after an interruption or error and never replay automatically.
Deleting or moving existing Cherry items remains a library operation.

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
