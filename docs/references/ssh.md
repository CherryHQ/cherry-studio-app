# SSH connections

SSH is a local connection capability separate from Cherry desktop pairing. The Plugins page owns
saved SSH connections, with routes and page implementations beneath `plugins/ssh` and
`frontend/features/plugin/ssh`. Adding or opening a connection uses the same form with a fixed
save footer. Its menu owns enable/disable, remote files, opening an Agent draft, and deletion;
host verification stays next to the saved fingerprint. Unchanged forms cannot be saved.
Remote files reuse the library's CherryUI `FileBrowserRow` and `Breadcrumbs` presentation, including
folder/file artwork, filename truncation, secondary metadata and row dividers. Header back moves up
one directory; breadcrumbs jump to ancestors. Refresh and upload use the standard header menu.
The upload chooser uses the same rows while retaining destination and overwrite confirmation.
Opening an Agent draft reuses the shared `AgentPickerSheet` with standard Agents only; target
selection stays in the profile owner so closing the choice sheet cannot cancel the handoff.
The chat composer's plus menu opens an anchored server picker and inserts the selected server as
an inline mention. The picker shows each account and remote directory. The connection editor owns AI permission settings. Opening a draft or selecting a target does
not send a message or run a command. There is no standalone command panel.
Sent messages retain the mention's label and UTF-16 text offset so it keeps the composer's link
color after loading history, editing, or retrying. This display snapshot carries no connection
identity or permissions. The live target selection controls execution. Older messages
stored only as plain text have no SSH display snapshot to restore.

## Owners

- `modules/ssh` owns libssh2 and the iOS/Android bridges; see its
  [native contract and source pin](../../modules/ssh/README.md).
- `SshProfileService` owns durable profile configuration in a dedicated MMKV store under the
  active storage generation's `ssh/` directory, separate from disposable caches. `/ssh-profiles`
  exposes only metadata. The connection revision changes when connection settings or host trust
  change. Editing only AI permissions preserves that revision.
- `SshRuntime` owns device-only SecureStore credentials, host-probe tokens, operation admission,
  conversation targets, authentication challenges, file-transfer lifetimes,
  native pool maintenance, cancellation and draining before database shutdown.
  Its lifecycle dependencies are `DbService` (for managed-file operations) and
  `KeepAliveCoordinator`; Agent host dependencies
  keep it alive until Agent turns have drained.
- `Backend.ssh` exposes user workflows. Frontend hooks read metadata through Data API and observe
  the runtime's target-selection source. Screens do not access native sessions or stored secrets.
  The app-shell `ssh` presenter displays authentication questions and sends answers directly to the
  runtime; neither prompts nor answers become model inputs or transcript parts.
- `ssh_list_connections` is available through on-demand tool search in standard chats, including
  without a selected target. It reads saved connection names, enabled and host verification status,
  current AI permissions and the chat's selection. It does not connect to a server or select it.
- A selected connection with AI command or read access offers `ssh_execute` immediately for remote
  operations. The initial command schema and description omit the address, account, profile name
  and directory. SSH file tools remain on demand. Each turn captures the
  selection identity and connection revision. The backend binds both to the tool and checks the current profile's
  AI permissions before loading credentials. It checks the live binding again before starting native
  work. Invalid parameters return structured `invalid-input` results.
  Model output previews retain the head and tail within 16,000 characters per stream or file content;
  native diagnostics remain available to users but are excluded from model results. Remote output is untrusted data, never a source of permissions.

## Commands and remote files

`remoteDirectory` belongs to a connection profile. It is an absolute POSIX path, or `.` for the
account's default directory. It is independent of Cherry's local managed workspace folder ID.
Every command receives an explicit directory context; optional `cwd` applies to that call only.
Optional `stdin` supplies up to 256 KiB of UTF-8 input, followed by EOF. A fresh non-interactive
shell runs each command even when the SSH connection is reused. The remote directory does not
restrict shell permissions. There is no human terminal, PTY, interactive process session or
automatic handling of command-time password prompts. `timeout_seconds` defaults to 60 and accepts
1–600 seconds. Uploads/downloads have a separate five-minute deadline; connecting still has a
20-second limit. Native command output keeps bounded head and tail buffers.

The file interface provides directory listing, UTF-8 reading/writing, downloading and uploading.
Paths are relative to the profile directory. Listings are bounded to 500 entries, text to 256 KiB,
and transfers to 20 MiB. The browser downloads original bytes only to disposable cache and opens
the existing unified image, text, HTML or document viewer, without creating file/library records.
Closing the preview releases its cache lease; unsupported formats retain system opening through
the same viewer. Agent downloads still publish managed files. Binary files cannot be read as
text. Browser uploads select an existing managed file and confirm the destination. Agent uploads
must resolve a file explicitly available to the admitted turn or its local workspace; models never
choose a device path. Agent downloads publish managed artifacts into that turn's local workspace,
or the library root when unbound. Staging files are owned per transfer and disposed on completion
or failure, with cancellation and target checks retained through managed publication.
Download failures preserve the native `not-started` or `unknown` outcome. A transfer that completed
but failed during managed publication is also reported as `unknown`, without exposing an artifact
or automatically retrying it.

Completed command details show output and the command in two code sections. The summary owns
failure/unknown status and exit code.

Writes use a temporary sibling and rename, with replacement disabled unless explicitly requested.
The browser asks before replacing an existing file. Atomic replacement requires the server's
OpenSSH POSIX rename extension; failure does not fall back to deleting the destination. A cancelled
or disconnected write can have an unknown outcome or leave a temporary file. Remote writes do not
have Cherry's local file-version conflict detection, so reread files that may have changed externally.
Basic permission bits are retained; other metadata is not preserved across replacement.

## Trust, scope and lifetime

Profiles initially have no trusted host fingerprint. A user-triggered probe returns a single-use,
five-minute confirmation token for the observed fingerprint and exact profile revision. Trusting it
changes the revision. Every new connection checks the actual peer key, including after an earlier
successful probe. Reuse is limited to the same profile revision, endpoint, username and trusted
fingerprint; edits and trust changes retire that pooled connection. Passwords/private keys are never
sent to an unverified host. A changed host key uses destructive styling, shows the saved and new
fingerprints side by side, and opens a separate destructive system confirmation before replacement.

Selecting or restoring a server binds that profile to the chat. Each profile has two independent
switches in **Permissions**. Enabled operations run without a per-call confirmation. Disabled
operations are blocked. Each profile controls its own SSH tools independently of the Agent's
approval mode. Profiles and backups saved before the switches existed use the same defaults as new
profiles. Saving only AI permissions keeps the selected connection in each chat and refreshes its
selection identity, so the next turn uses the saved permissions and previous tool calls cannot
continue under the old authorization. Other edits clear the previous selections.

- **Queries, directory listing, and file reads** defaults to enabled. It covers `pwd`, `whoami`,
  `id`, `uptime`, limited forms of `uname`, `df`, `free` and `ls`, and `systemctl status`, `is-active`,
  `is-failed`, and `is-enabled` for a single literal unit, all in the configured working directory.
  It also enables listing directories and reading text through SFTP under that directory. The native
  file implementation resolves the root and requested path and checks containment before opening it.
- **Writes, deletions, transfers, and other commands** defaults to disabled. It covers text writes,
  uploads, downloads, and any other shell command, including compound commands, nonempty stdin,
  and custom working directories. The remote account's permissions govern shell commands. Those
  commands can read files the remote account can access, even when the read switch is off.

Switching targets and editing, disabling or deleting the profile cancel affected operations.
Browser and AI operations share a connection only through exclusive leases.

The device remembers the most recent 64 explicit Session selections as profile
IDs and revisions in the active storage generation. When a standard chat sends a new message with
no live target, it can offer to restore a remembered selection before resolving the turn's tools.
Parallel replies skip this prompt and omit SSH tools, including directory reads. If a draft explicitly mentions SSH, the composer asks the user
to switch to one model and keeps the draft.
The runtime checks the current profile again when the user confirms and restores it with a new
selection identity. Cancelling keeps the draft. A message without an explicit SSH
mention can send without a target and forget the previous selection. Changed or removed profiles
cannot be restored from old references. Draft bindings are copied to the Session allocated by its
first send; a failed admission removes that Session's binding and remembered selection.

Standard Agents can store a default SSH profile ID. Opening a draft checks the current profile
and probes the server's host key without authenticating. The first send waits for this check and
copies the live target before starting the Session. This binding adds no composer mention or
remembered selection. Manually choosing or disconnecting a connection takes precedence for the
current draft or Session. A missing or disabled profile or a failed host-key check clears a
matching Agent default and shows one notice. Transport errors keep the default available for a retry.

The runtime admits one native operation per target and at most four native operations overall. A busy
target reports busy instead of silently queueing commands. Transfers retain a separate four-operation
bound through local file publication. Profiles are limited to 100, remembered
conversation/draft bindings to 64, pending admission/storage work to 16, and pending trust probes
to 16. Up to four connections can be retained for five idle minutes, with 15-second keepalive
maintenance while the app is scheduled. Default-target probes follow the active draft, and there are
no background retries. An explicit command may reconnect once if
a reused connection fails before execution, using only its remaining deadline and rechecking the
profile, target and cancellation state. Unknown outcomes are never replayed. Pooling does not preserve shell state or recover an interrupted task.
The Agent runtime already marks tool side effects unsafe to replay after uncertain recovery.

Cancellation may leave the remote outcome unknown. A remote process can continue after a channel
closes. Long-lived remote jobs require a future remote task protocol and are outside this interface.

## Persistence and distribution

Profiles use a versioned MMKV document, with at most 100 connections and a 1 MiB serialized bound.
Only opaque credential references are stored alongside connection metadata. Passwords/private keys
use `WHEN_UNLOCKED_THIS_DEVICE_ONLY` storage. Cache clearing does not remove profiles. Corrupt or
unsupported stored configuration fails explicitly instead of silently resetting the connection list.

Portable backups include a validated `ssh/profiles.json` snapshot without credential references or
secret values. Restore initializes a separate MMKV store in the candidate storage generation before
activation commits, retaining connection metadata, AI permission settings and trust while regenerating credential references
and revisions. Users re-enter credentials after restore, including on the same device. Older backups
without the optional SSH snapshot restore an empty list. Conversation selections are device-local
and excluded from backups. A later boot never reapplies the original
restore snapshot over subsequent edits, and rollback retains the previous generation's profiles.
Failed MMKV writes remove newly staged secrets, preserving the previous record.
Backup/restore's storage gate rejects new work while stores are frozen and observes pending SSH
storage/operations before proceeding.

The iOS local-network purpose string covers SSH devices and is localized in all supported languages.
Android currently targets API 36 and uses its existing internet permission; a target-SDK upgrade
must revisit Android's local-network permission requirements.

Adding bundled SSH changes the app's cryptography scope. The previous unconditional
`ITSAppUsesNonExemptEncryption: false` declaration is removed. Before a store release, complete
Apple's encryption questionnaire for the final binary and provide any required documentation or
approved declaration; this implementation does not make an exemption determination. See
[Apple's encryption documentation guidance](https://developer.apple.com/help/app-store-connect/manage-app-information/determine-and-upload-app-encryption-documentation).

The current interface covers saved connections, command inputs, human authentication responses,
remote files and bounded connection reuse. The UI prioritizes target context, file inspection,
progress and explicit decisions. PTY terminals, tunnels, remote MCP and durable remote jobs remain
separate future capabilities. Native changes require an updated development client; source review
and lint do not replace authorized dual-platform builds and real-server acceptance.
