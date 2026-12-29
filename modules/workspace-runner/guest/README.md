# Linux guest adapter

The distribution build bundles this directory into the verified Linux host asset. The app's
Metro entry must never import the guest, SDK, seed, Wasm or root image. The adapter runs inside
a dedicated engine. No browser storage or web view is involved.

The native owner passes the unkernel web API as `sdk` and supplies `kernel()`, `seed()`
(the decoded data disk from the same kernel), an EROFS `rootfs` reader, the installation
identity, a guest memory budget, and two private handles. `system` is absent during preparation
and read-only thereafter. `project` is a new candidate for preparation, disposable scratch for
probes, or the folder's private journal. Each handle exposes a committed `length` and
`read(offset, count)`. Only the writable handle implements `write(offset, bytes)`. The adapter
uses 4 KiB block records, zero markers and explicit reverts to the seed. The index followed by
its four-byte little-endian length closes an attempt.

Wrap the operation with `withWorkspace`. Use `installTools` for verified Alpine packages during
setup, execute the catalog checks on a fresh offline VM during the probe, and use `executeProject`
for the approved operation. Commands and dependency jobs use guest root and outbound TCP through the phone network.
Setup, probes and verified tool extensions run offline. A linked folder is the writable working
directory at `/workspace`. Without a folder, commands run in `/data/project`. Install shortcuts
always use that shared directory, so dependencies survive a change of folder.

A project mount exports one snapshot of relative paths through the SDK filesystem interface.
`sourceSize(slot)` resolves the actual length of the opened managed version at first lookup.
`read("source:<slot>", offset, count)` reads a range from the same version. A writable mount
can call `resize(slot, size)` and `stage(slot, offset, buffer)` on private scratch files and read
them back via `staged:<slot>`. No guest path is used as a phone path. On exit zero, after unmount,
the host returns only changed paths and scratch slots. New directories and binary files are
supported. A busy mount or failed file operation prevents publication and reuse. Commands such
as `cp` may unlink and recreate a destination in one operation. An unreplaced deletion aborts
the batch. Creating links is unsupported. The Linux writable layer commits system changes and
downloads together.

The native caller opts in with `reuse`. Interactive commands and installs can return `reusable`.
After publishing that checkpoint, keep the realm idle without pumping timers. Reopen and validate
the handles for every command. For the same trusted host, `workspaceResume` starts a command only
when the scope, project, installation, system and committed journal length match. A false return
allows a fresh boot. A thrown error or a failed command must never trigger automatic replay.
Release the entire realm on cancellation, an unsuccessful commit, memory pressure or disposal.
The app, both native engines and the signed host must agree on the shared environment version.

After success, flush the file and atomically publish the returned length with the project
identity. Failed or interrupted work leaves the old cursor unchanged. Ignore the uncommitted
tail on the next open. The journal does not reclaim obsolete ranges yet. A production channel
needs compaction, explicit space checks and a native cancellation path before enabling it.
The tests here cover the storage and invocation protocol. They do not exercise distribution
signing, the platform bridge, native network access or platform process isolation.
