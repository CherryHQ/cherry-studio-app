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
for the approved operation. Only a dependency install can receive a network backend. Mount
user-authorized text files read-only for exactly one command. Standard output can become a
versioned file through Cherry's existing write owner.

The native caller opts in with `reuse`. Only an offline project command can return `reusable`.
After publishing that checkpoint, keep the realm idle without pumping timers. Reopen and validate
the handles for every command. For the same trusted host, `workspaceResume` starts a command only
when the scope, project, installation, system and committed journal length match. A false return
allows a fresh boot. A thrown error or a failed command must never trigger automatic replay.
Release the entire realm on cancellation, an unsuccessful commit, memory pressure or disposal.
Older hosts and clients still use a fresh realm per invocation.

After success, flush the file and atomically publish the returned length with the project
identity. Failed or interrupted work leaves the old cursor unchanged. Ignore the uncommitted
tail on the next open. The journal does not reclaim obsolete ranges yet. A production channel
needs compaction, explicit space checks and a native cancellation path before enabling it.
The tests here cover the storage and invocation protocol. They do not exercise distribution
signing, the platform bridge, native network access or platform process isolation.
