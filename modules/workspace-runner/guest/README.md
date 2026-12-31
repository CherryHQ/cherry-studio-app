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
setup, execute the requested catalog checks on a fresh offline VM during the probe, and use `executeProject`
for the approved operation. Commands and dependency jobs use guest root and outbound TCP through the phone network.
Setup, probes and verified tool extensions run offline. A linked folder is the writable working
directory at `/workspace`. Without a folder, commands run in `/data/project`. Install shortcuts
run without a project mount. A folder key directs npm and pip to the project's own dependency
directory. Without a key they use the shared disk. Run Node.js or Python directly from the
linked folder. CommonJS scripts outside the folder can also find its modules via `NODE_PATH`.

The Agent sends compatible named packages together in one approved action. A reusable
kernel retains at most one installer per manager. A preloaded worker is unbound
until its first request. Its subsequent requests require the same dependency
directory and registry. Each action still selects its registry,
checks cancellation and commits separately. A command in the same folder runs in a
separate process while the installer stays idle outside the mount. Before the next
install, compare the working directory and tool entry points against their original
file metadata. Changing scope or replacing a tool discards the worker. The process
check excludes only the owned worker PIDs and their kwtty parents, so an unrelated child
still prevents reuse.

The Alpine npm 11 worker loads npm's private CLI implementation once, constructs a new
command per action and clears network agents between actions. Only this worker limits
V8 tiering on the emulated CPU. Its loaded modules survive in the snapshot, so it
does not request an extra temporary compile cache. The isolated Python parent
preloads pip and forks a fresh child to run each CLI invocation. Named installs use
`--no-compile` so Python compiles modules as projects import them. Direct shell
commands retain the tools' normal defaults. Check both integrations
when updating tool packages. If a worker cannot initialize, use the regular CLI only
before sending any packages. A lost response after dispatch cannot trigger a retry.

The device adapter logs kernel start or resume, the reason a session was discarded
when available, and installer startup or reuse. The readiness timer ends at the
worker handshake, before package arguments are sent. Later imports and package work
remain part of the operation. Lifecycle data stays out of the tool response.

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

Before syncing a reusable session, the guest samples the dirty and cached file pages in
`/proc/meminfo`. If dirty pages account for more than half of the cache and at least 16 MiB,
it asks Linux to release clean file pages after a successful sync. This makes pages reusable
inside the running guest. The host process may retain physical pages. Read-heavy commands
such as npm and pip keep their caches. The disk flush and publication checks still apply.

Both native hosts run one guest CPU. Additional CPUs require an SMP kernel and workers
that share its Wasm memory. For commands and package installs, unkernel's JIT compiles
frequently executed ARM64 instructions to Wasm when the reported headroom qualifies for
a tier above the minimum. Its code cache consumes host memory. Low or unknown headroom
keeps the interpreter. Offline installs keep their fixed guest memory and network policy.

For execute jobs the app keeps up to 1,024 block fingerprints in the active profile's
disposable cache. They contain no instructions, paths, arguments or executable code. A
fresh VM can shorten an interpreter countdown once after matching the live block's
address and instructions. A warm VM retains its compiled code. Only successful, synced
jobs return hints to the device adapter, which removes them from the command result.
Eviction and cache I/O failures have no effect on disk recovery.

The pinned SDK has no public profiling hook. `hotspots.js` observes the per-instance
compile callback and uses the verified wasm32 layout of
[kwemu](https://github.com/pithings/unkernel/blob/8c60aa6/src/emu/kwemu.zig#L180-L197) and
[jitcore](https://github.com/pithings/unkernel/blob/8c60aa6/src/emu/jitcore.zig#L163-L198).
A different kernel digest or unexpected compile buffer disables hints. When updating
unkernel, verify the offsets and replay a fresh VM before enabling hints for the new
digest. The ordinary compiler still owns code generation, invalidation and eviction.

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

## Idle recovery

After tool installation, the backend can preload npm and pip in sequence on the
normal execution profile. After an extension the newly added tools go first.
A matching install waits for the in-flight preload under the same writer.
Other foreground work interrupts speculative preload. A
successful action with a dirty journal and live installer requests a coalesced
idle checkpoint under the same writer, after library publication. No timer
runs in the paused guest. The installer uses a detachable raw terminal, with
stderr on an unlinked descriptor and a fresh response delimiter per request.

The host seals the exact journal generation while Linux is paused. The producer
exports the pinned SDK's worker helpers `sentSnapshot` and `receivedSnapshot`
from the same module as the kernel. Native streams only the 64 KiB chunks marked
live in that map. This avoids a second large encoded buffer and preserves holes
on restore. Shared buffers, buffers of 2 GiB or more and snapshots without a map
use the SDK's contiguous encoding. Check the worker helpers and chunk size on
SDK upgrades. Native writes a compressed private candidate
and publishes it only after the corresponding committed cursor. The candidate
can contain guest memory and never goes through the React Native bridge.
On a cold request the host checks identity, cursor, disk generation and headroom
before decoding. It reconnects the exact terminals without replay, probes the
process set and mounts current project files on demand. A rejected cache allows
a fresh boot only before dispatch. Cancellation releases the VM. A memory warning
never starts its own save. The native worker can allow the pending idle
checkpoint to finish before releasing a recovered session.
