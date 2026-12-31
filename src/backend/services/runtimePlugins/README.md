# Runtime plugins

This service prepares Linux environments for [#2786](https://github.com/CherryHQ/cherry-studio-app/issues/2786).
It contains no engine, release catalog, kernel, root filesystem, language runtime or project dependencies.
The [device binding](../../../../modules/workspace-runner/index.ts) is optional. Until a supported
client supplies that module and trusted release pins, device creation returns `null`.

## From selection to offline launch

1. The signed app supplies every approved catalog, host script, kernel and root filesystem.
   iOS reads its resource bundle directly. Android restores a seekable private copy from the
   APK when missing or corrupt. Both verify the pinned digests and byte counts locally.
   Node and Python archives use the regional Alpine mirror order. Up to three distinct archives
   download at once across installs. Shared files count once and retries keep their byte progress.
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
4. Opening uses the same pinned selection and rechecks local bytes. A new OS, runtime engine
   or signed host triggers an offline boot check. On shared Linux, native verification of the
   published system image preserves the tool checks from installation. Other clients rerun every
   check. Missing or damaged tools require explicit repair. A failed upgrade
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
and an engine fingerprint independent of the app build number. iOS uses the system JavaScriptCore
engine and OS version. Android combines the Javet version with the OS build fingerprint.
The module must return no configuration on an unverified platform.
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

The Agent receives `run_workspace` directly when the selected Cherry folder can be mounted.
Preparing the tool starts no Linux process. Without a linked folder, shared Linux stays
discoverable through `tool_search`. A selected SSH server handles remote steps only.
Commands and npm/pip installs follow the Agent's existing approval policy. Manual session grants
are scoped to the Agent, folder and action. They do not travel with the disk. Pre-shared clients
retain offline per-folder execution without access to Cherry files.

The model supplies an action and arguments and may name a connection for a run. The backend
supplies the selected folder and current message's validated attachments. A manual approval
shows the captured folder name and literal arguments. The command runs as Linux root. With no folder it starts in
`/data/project`. System changes and downloads there persist across chats and folders.

### App-managed connections

A connected run uses the Agent's existing approval mode once. Its manual preview includes the
destination and operation. An approval remembered for a plain Linux command cannot authorize
a connected run. Each turn binds the enabled built-in plugin tools after tool policy and workflow
selection. Switching the selected plugin account invalidates a pending decision. Unrelated
plugins leave ordinary workspace approvals intact. Native builds without the request and
reply bridge retain the original command schema. Both platforms check that the signed host
can reply before starting or resuming a connected command.

- For a plugin operation, supply `connection` with a `name` such as `github:search_repositories`
  and optional JSON object arguments encoded as a string in `input`, such as `{"query":"game"}`.
  In a shell, `wget -qO- "$CHERRY_URL"` triggers that operation once and reads its JSON result.
  The guest cannot supply different arguments. Check the result before using the output.
  Files saved by a plugin appear on the next mount.
- For GitHub, use `{"name":"git:owner/repo"}` for clone or fetch and `{"name":"push:owner/repo"}`
  for push with the original remote. See [GitHub authorization](../../../../docs/guides/github-plugin-authorization.md).
  Git needs to be installed in Alpine. Use the plugin for GitHub API calls.

The virtual address is intercepted by the guest network. There is no listening phone port.
Only a transport mode reaches the native job. The worker exchanges one request and reply at a
time, identified by job and request. For Git, this exchange carries the URL path, length,
two negotiation bytes and response metadata. The plugin configures only the waiting native
transfer with the authorized headers. The signed host uses a separate binary handle for the
body. A retained host must support streaming to run a connected Git command.
Completion and cancellation close the transfer and detach the handler. Commands
can persist returned data in Linux. Plugin credentials stay in Cherry and never enter the
guest, its disk, or its installer snapshot. A local failure cannot roll back a remote write.
Direct and connected writes to the same plugin server share the Agent's write queue. An
exception from the plugin stays on the tool result even if the shell exits successfully or
the project fails to save. Verify remote state after an ambiguous failure.

### Project files

Clients with project protocol 2 or 3 mount this message's attachments read-only at `/attachments`
during a run. A linked command starts in a fresh read-write `/workspace`. Cherry owns project
files and versions. Linux owns package caches and dependencies. The npm and pip shortcuts
use the regional registry and a directory keyed by the linked folder, or the shared directory
when unlinked. Neither shortcut mounts Cherry files. Node resolves imports through a Linux
bind mount at `/workspace/node_modules`. Python adds the project's pip target to its module
search path and gets a bind mount at `/workspace/.venv`. Existing Cherry paths take precedence.
Use a command in the mounted folder for a lockfile or an existing managed dependency tree.
Older clients retain their original mount and installer contracts until upgraded.

Protocol 3 identifies each managed file relative to the app's document directory. The native
reader chooses the current container, validates the managed path and opens the file by slot.
Neither the document root nor the relative storage keys reach Linux. Directory slots stay in
the same order as file slots, including when current-message attachments follow project files.

The native reader resolves file lengths and ranges on demand. After a successful command,
unmount and Linux sync, a batch of file edits leaves the disk cursor pending. The backend
records a recovery receipt before moving any staged blobs. One SQLite transaction checks
file versions, applies moves, trashes deletions, publishes new versions and Linux attributes,
and records the receipt token. The writer then confirms the disk cursor. Before the next
operation, including installs and tool extensions, the same writer checks for an unfinished
receipt. A committed token finishes disk publication. Otherwise it drops unclaimed blobs
and opens the previous cursor. Only a matching checkpoint can resume a warm kernel.
Network effects cannot be rolled back. Never replay an interrupted command automatically.

A clean sync reuses the previous cursor. A linked run can repack a journal of at least 16 MiB
when live blocks use less than half its size. The host copies live ranges in batches of up to
512 KiB and publishes the replacement through the same recovery receipt. A failed staging
write leaves the append-only checkpoint usable. Unlinked runs and installers do not repack.

A host fingerprint change requires
a new offline probe against the existing image. A project rejects a different system image digest,
including a rebuilt image with the same version. Moving such a project requires explicit migration.
Install archives are optional at execution time. The catalog, authenticated host, kernel, root
filesystem and installed image remain necessary.

## Release boundary

The [native module](../../../../modules/workspace-runner/README.md) has no published catalog pins.
Eligible builds still require channel delivery, licensing review, real-device resource and
interruption checks, and acceptance with the actual distribution channels. Local developer
testing uses a development client and local assets. It does not establish store availability.
