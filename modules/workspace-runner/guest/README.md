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
run without a project mount. A folder key directs npm and pip to the project's own dependency
directory. Without a key they use the shared disk. Run Node.js or Python directly from the
linked folder. CommonJS scripts outside the folder can also find its modules via `NODE_PATH`.

A project mount exports one snapshot of relative paths through the SDK filesystem interface.
`sourceSize(slot)` resolves the actual length of the opened managed version at first lookup.
`read("source:<slot>", offset, count)` reads a range from the same version. A writable mount
can call `resize(slot, size)` and `stage(slot, offset, buffer)` on private scratch files and read
them back via `staged:<slot>`. No guest path is used as a phone path. On exit zero, after unmount,
the host returns only changed paths and scratch slots. New directories and binary files are
supported. A busy mount or failed file operation prevents publication and reuse. Live entries
track their original paths. The mount keeps a separate record only for removed or overwritten
entries so editor replacements preserve history and unreplaced deletions move to Trash.
The Linux writable layer commits system changes and downloads together.

The native caller opts in with `reuse`. Interactive commands and installs can return `reusable`.
At cold boot the host targets half of the memory headroom, choosing a tier from 128 MiB
to 2 GiB. Android subtracts the system low-memory threshold and caps the tier by usable
physical RAM. iOS reports the current process headroom. The SDK can fall back to smaller
tiers during allocation. A later sample never restarts a warm kernel or replays a command.
In-memory compressed swap (zram) serves short bursts without a swap file in the journal.

The host presents a 16 GiB sparse data disk. The bundled init grows the mounted ext4
filesystem using `kwbox growfs`. Existing installations keep the original seed, block
indices and disk identity. Growth writes go through the same checkpoint as other changes.

After publishing a checkpoint, keep the realm idle without pumping
timers. Disk callbacks release the command's handles and cancellation signal even on failure.
Reopen and validate them for every command. For the same trusted host, `workspaceResume` starts
a command only when the scope, project, installation, system and committed journal length match. A false return
allows a fresh boot. A thrown error or a failed command must never trigger automatic replay.
Release the entire realm on cancellation, an unsuccessful commit, memory pressure or disposal.
The app, both native engines and the signed host must agree on the shared environment version.

After success, flush the file and atomically publish the returned length with the project
identity. Failed or interrupted work leaves the old cursor unchanged. Ignore the uncommitted
tail on the next open. A deferred commit may compact a sparse journal into a separate staged
file. A warm resume must use the published length of that file.
The tests here cover the storage and invocation protocol. They do not exercise distribution
signing, the platform bridge, native network access or platform process isolation.
