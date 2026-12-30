# Experimental Pi Durable Migration

The local entry uses `PiDurableAgentRuntime` behind `MobileAgentHost` and `DurableAgentHost`.
Cherry owns history and Pi owns disposable execution working copies. See
[Validation Status](#validation-status) for local checks and pending device acceptance.

## Active Packages

The root [`package.json`](../../../package.json) is the source of truth for the exact
`@earendil-works/*` pins (`pi-durable`, `pi-ai`, `pi-codemode` and `chord`). The
[lockfile](../../../pnpm-lock.yaml) records transitive resolutions, and
[`pnpm-workspace.yaml`](../../../pnpm-workspace.yaml) registers the patches applied to the pins.

## Ownership

| Data | Owner |
| --- | --- |
| Sessions, names, complete message parts, errors, timing, file references, search | `cherry.db` |
| Saved compacted/reset model context at a Cherry turn boundary | Cherry message `contextCheckpoint` |
| Admitted inputs, tasks, progress, execution recovery and active model context | `pi-agent.db` |
| Accounts, permissions, managed resources and usage ledger | Cherry application services |

One application generation owns one Pi Harness and one independent `pi-agent.db`. Upstream
`SqliteStorage` owns its schema and migrations. `AgentSqlDatabase` supplies a queued Expo SQLite
connection and exposes SQLite's changed-row count through `runCounted()`. The data layer imports
no Pi types. A failed rollback poisons the connection. The application does not edit upstream tables
or depend on their deletion order.

Pi is a durable execution working copy, not the long-term transcript owner. A running copy must be
preserved until its tasks settle and their results reach Cherry. Display, search, selection and
export read the complete Cherry rows directly, including before the Host is ready or while it is
suspended. Live Pi events overlay the currently executing answer.

## Admission And Settlement

1. Prepare current model/tools, managed-file authorization and input. If no current Pi copy exists,
   rebuild it from Cherry without running a model or historical tools.
2. Atomically reserve the Cherry session (for an initial input) and its user/assistant pair. The
   assistant is `pending`; its fresh `turnId` is also the native request identity.
3. Commit the Pi display metadata and admission together with `conversation.admit(tx, draft)`.
   Execution checks that the Cherry owner and history revision still match.
4. On native completion, write full parts, status, token counts in `stats`, error, timing and
   checkpoint in one Cherry transaction. Publish terminal message/turn events only after that transaction commits.

Each `pending`/`streaming` assistant row is its own durable settlement receipt. No single
`projectedThroughRequestId` cursor can skip a failed write. Before another submission, on startup,
and before backup, reconcile these rows against Pi: copy a matching terminal result, preserve a
matching queued/running task, or mark an unadmitted reservation interrupted. A failed Cherry write
leaves its row unsettled and the Pi result intact for retry. Late results cannot finalize a
replacement execution because finalization checks `turnId`.

This intentionally reserves Cherry identities **before** Pi admission: a crash may leave an
interrupted placeholder, but never requires recreating a deleted session from Pi metadata. There
is no creation-seed replay or cross-database text-index repair. SQLite triggers maintain FTS from
settled message rows. Pi serializes execution and accepts queued follow-ups, so multiple pending
assistant reservations are allowed; one active execution is enforced by Pi's scheduler.

The composer observes queued inputs separately from active execution. Waiting reservations stay
out of the transcript, and an explicitly withdrawn input with no native input boundary has its
Cherry reservation removed without changing the runtime revision. Reconciliation repeats that
cleanup if a process stopped after native withdrawal but before the Cherry write.

Pi's `afterFailedRun: 'continue'` advances the next queued input after a terminal model
failure. Waiting inputs of an ownerless conversation whose previous run already ended are not
repaired on open; see [Scheduler And Recovery Semantics](#scheduler-and-recovery-semantics).
Existing live runs and task-owned conversations retain their normal recovery paths.

`PiDurableObserver` projects live state from `Conversation.watch()` and buffers committed submission
changes from `observeCommits()`. It reads the complete terminal turn slice with `turnEntries()` on
the presentation queue, outside the synchronous commit callback. This catches runs and queued
withdrawals between watch frames and keeps later turns out of settlement. Terminal IDs prevent
duplicate settlement within a mount. Detach drains outstanding work and suppresses late events.

## Integrated Pi Durable APIs

1. **Durable approval gates.** The `beforeTool` hook checks current Cherry policy and the specific
   call's arguments before Pi records unsafe execution intent. When approval is required, Cherry
   records the pending task and Pi parks it on `ToolApprovalSignal`. Every MCP tool binds its
   `executionSettingsKey` (derived from the server's secret-free connection key or endpoint) into
   the offered blueprint and persisted approval signal, so changing an MCP endpoint or credentials
   across recovery blocks the stale approval. On reopen, the hook fails closed whenever a parked
   call is disabled or changes its `approval` policy (including relaxing `ask` to `auto`) or its
   `executionSettingsKey` (when defined on the offered template), clearing stale pending entries;
   when recovery hits a transient `RuntimeToolDiscoveryError`, parked approvals stay intact and the
   tool retries with bounded backoff. An already persisted denial on `ToolApprovalSignal`, or a
   denial or cancellation while waiting, clears any stale pending entry and settles the call
   without executing the capability.
   The same gate applies to nested Code Mode tool calls: upstream Code Mode parks the parent
   script on `ToolPark` (`wait`) once only sleeping or waiting children remain, using its
   `CodemodeDeadlineTask` (`pi.codemode.deadline`) to wake timed scripts at their original
   deadline. Mobile keeps a minimal deadline capture into `PiCodemodeDeadlineDoc` so child tools
   reject post-deadline writes across sleep gates, and forwards `createCodemodeExtension()`'s
   `tasks` and `hooks` (including `scriptOnlyHint` for direct calls of script-only tools).
2. **Durable `ask_user_question`.** The tool rechecks capability availability and policy before
   parking, stores the question, and parks on `UserQuestionAnswerSignal` using `ToolPark`. The Host
   restores the prompt from Pi's pending record and validates the answer against the stored
   question before signaling the task. After wake, the same call returns the answer to the model.
   Its idempotent `cancel()` clears the pending question when a user stops a parked call. An
   ordinary shutdown preserves unanswered questions for the next launch.
3. **Model-facing tool images.** The Host supplies `createNativeModelImageProcessor` to
   `@earendil-works/pi-durable/images/fit`. Mobile inspects image headers before native decode,
   omits unsupported, multi-image, or non-upright containers that native decoding would misread or
   drop frames from (such as HEIC/AVIF/APNG and animated GIF/WebP), decodes supported still images
   with Expo ImageManipulator, keeps supported upright images byte-for-byte within Pi's pixel and
   base64 limits, and resizes or converts images that exceed the limits, carry non-upright JPEG
   EXIF orientation, or need a model-supported format (single-frame GIFs and BMPs can be converted
   within the model limits). Pi adds a diagnostic for resized, converted, or omitted images.
   The fitting hook runs after Cherry's tool hooks and before Pi commits model-visible output.
   Nested tool results and managed output files retain their original bytes. The native Metro
   dependency-graph guard rejects `@earendil-works/pi-images` and `.wasm` references, keeping the
   transitive WebAssembly image implementation out of the app bundle.
4. **Per-server MCP namespaces.** Turn preparation snapshots one `Extension.namespace` per
   enabled plugin connection or bound remote server. The executable catalog's server IDs decide
   tool membership. Code Mode lists the short description even when discovery fails and the
   namespace is empty. The [bundled plugin guides](../../../src/backend/services/builtInMcp/README.md#plugin-guides)
   include each plugin's short overview. `describeNamespace()` exposes the connection-specific
   `load_workflow` workflow-ID instruction on demand. The workflow loader and authorization hooks
   still govern tool use.
   Recovery reinstalls extensions from the stored snapshot before work resumes and retains loaded
   tools and instructions. Older snapshots without per-server metadata keep the shared
   `cherry.mcp` extension.
5. **Conversation compaction policy.** `configure({ compaction })` persists the override in
   `pi.agent`, where Pi applies it during automatic compaction decisions and inherits it at
   forks. Image-generation working copies force `enabled: false` because their scheduler does
   not send language-model history. An explicit conversation disable takes precedence over the
   harness model override. Language conversations use the model policy by default.
6. **Transactional submission reads.** `Tx.submission(id)` resolves the queued successors and
   the latest placed input inside the same Pi commit that withdraws a queued input or promotes
   it to a steer. Pi's transaction reads and writes the parent chain with the inbox and
   submission updates, so a concurrent boundary or promotion cannot make the Host repair the
   chain from a stale UI snapshot. Promotion commits the new steer's admission and settles the
   superseded submission in that same transaction.

Tools return model-visible `output` and can expose structured output to scripts. Stored
`ToolResultMessage.content` and Cherry's full result details retain their own formats. Parameters
use ordinary JSON Schema, including its additional-property semantics. Final tool arguments must be
complete JSON objects after supported string repairs. Truncated input fails validation with
`argumentsError`, and unoffered tools cannot execute. Error results retain their diagnostics.

## Subagents

A supported standard single-model turn offers five model-only tools for starting, listing,
messaging, stopping and retrying delegated work. The selected native web route can exclude
function tools. A child gets its own normal Pi conversation, provider affinity, permission
checks, managed files and usage attribution. Children cannot delegate.
A fresh child sees the task prompt. A fork imports the origin branch through the question
and uses the origin model. A live native continuation or a restored checkpoint already owns
that history.

Pi owns each new private conversation through the task that created it. A task memo
keeps the Cherry Session ID and the two message IDs stable across a restart. On replay
the Host reattaches to the child answer if it exists. If the call was interrupted
before reservation, the Host can admit it while the parent answer is still open.
The normal Pi replay policy applies to tools run by the child.

Live controls track active attempts in memory. Independent children run concurrently,
with no mobile limit on child count or tool rounds. Each follow-up or retry has its own
answer ID. When Pi requests a continuation after a restart, the Host checks the owner
and the original call on the current branch. Rebuilding model history from Cherry omits
delegation calls and their results. There is no startup scan to resubmit past calls.

Stopping an answer cancels its running and queued work, including preflight. Only the
parent owns background presentation. Questions and approvals still resolve against
the requesting private session.

The task summary reads the child transcript and its ordinary usage projection. It returns
the report and managed outputs without copying intermediate tools or billing the parent
again. Session search and history hide child sessions. Private transcripts survive answer deletion
and are removed when the parent Session is deleted.

## Deferred Pi Durable APIs

- **`SubmissionDraft.notify` and `executeTool(..., { wait: false })`.** Code Mode keeps its existing nested-call lifecycle.
  The Host coordinates private sessions through the original parallel tool calls.
- **`afterTools` and `onYield` `HookTask`.** These hooks can schedule work at tool-round or
  generation boundaries. Mobile already projects Pi's durable tool and turn results to Cherry.
  A boundary task would need a defined user-visible purpose and ownership for failure, replay,
  and cancellation when a turn yields, stops, or finishes.
- **`SubmissionDraft.onAbort: "keep"`.** Pi can retain an input queued by a sender that cannot
  withdraw it, such as another agent. Mobile's queue holds user follow-ups. Conversation Stop
  withdraws that queue so a later message cannot revive stopped inputs.
- **`FileSystem.openFileSearch`, per-tool Code Mode namespaces, subagent catalog priming, and retry
  countdown UI.** Deferred pending product contracts and UI integration.

## Rebuilding Model Context

The fixed application prompt is the leading `cherry-runtime` system section. The local calendar
date is a separate `current-date` section, rendered when Pi prepares a model request rather than
frozen at input admission. For language conversations with a model ID, Mobile also appends a dynamic
`<model>` section beside `current-date`, so switching models updates that section while preserving
unchanged prompt prefixes. Durable appends only changed sections and tool definitions in a single
`pi.system` update (order-only changes emit nothing, and compaction restores the configured order in
its fresh baseline). On official DeepSeek Responses and Chat Completions endpoints, `deepseek-flash`
and `deepseek-v4-flash` retain these updates in place, preserving the earlier request prefix across
midnight, queued inputs and process restarts. `deepseek-v4-pro` and other models without
mid-conversation system message support fold the updates into the leading system message.
Compaction and history import restore the current date through Pi's normal system baseline;
no separate date state is stored. The system baseline leads the context even when the retained
transcript starts with assistant messages.

Recovery resends an already prepared request with its persisted context cutoff, including the
date at preparation. It does not rebuild that in-flight request across midnight or an upgrade;
the next preparation refreshes the date. Queued inputs have not reached preparation yet and use
the date when their request is prepared.

Configuration v2 removes the automatic date block from released v1 prompts. Before resuming an
unfinished v1 conversation, recovery saves the migrated configuration and clears Pi's former
`instructions` field in one commit, preserving loaded tools and retained Skill/plugin instructions.
The next prompt preparation replaces the old section through Pi's normal system update mechanism.

A working copy is rebuilt when missing or incompatible with the current prompt mode. Examples
include entering or leaving pure mode, a fork, retry or turn deletion, and removal of the Pi file.
The rebuild imports the latest usable Cherry checkpoint and the following transcript tail,
normalizing stored parts into paired model/tool messages. Stored parts carry no provider
signature, so the rebuild omits historical reasoning and keeps visible answers and tool results.
File access is rebuilt from managed-file references in the Cherry transcript. Importing even
oversized history only appends entries. The next actual Pi turn owns compaction.

The `pi-durable-context-v1` checkpoint stores the retained messages from Pi's public `ContextView`.
Current configuration supplies system text. Standard and minimal modes share managed snapshots.
Across the managed/raw boundary, only a whole-turn compaction with a verified text-only source
can supply a standalone summary. Tool use, attachments, inherited context and unknown boundaries
rule out that projection. An existing target-mode checkpoint that covers more turns takes priority.
Fallback queries read the mode from the checkpoint header or the older payload tag. Untagged
snapshots belong to managed mode. Legacy `pi-context-compaction` summaries that split a turn
require that turn to follow the anchor on the selected branch. If it is missing, Cherry replays
the branch in full. A split offset recorded against a native replay retains the whole reconstructed turn.

Direct image turns keep the checkpoint and replayed history together for subsequent chat turns.
Image generation still uses the configured instructions and the current request's text and images.

The settled Cherry turn remains the checkpoint owner for invalidation. If removing non-web
diagnostics leaves a payload above 1 MiB, Pi can instead save the summary and every retained
message before the first retained input if it maps to a standalone user question. This preserves
partial assistant and tool sequences. Cherry replays that user message and all following turns.
If no such prefix fits, Pi tries removing inline images from the full snapshot and skips the
write if it still exceeds the limit. Transcript files retain references, so recovery without
saved pixels may require a new `read_file` call.

Settlement exports context at the settled turn boundary (and commits it atomically with the
terminal assistant status for both completed and non-completed turns that entered model context).
When background compaction commits later on an idle lane, the Host captures the updated checkpoint
under session serialization rather than waiting for backup. Before backup, the Host also captures
current context to include any remaining background compaction. There is no stored model
replay: the Pi working copy itself keeps signed content between launches, and Cherry keeps only the
transcript. The pre-Pi MMKV replay cache is cleared once when the Host dependencies become ready.

For language conversations with automatic compaction enabled, Mobile starts background compaction
at 80% of the default input budget, following ordinary Desktop chat. The budget takes the lower
of the model's independent input limit and its context window after
the default reply reservation and safety margin. Pi runs blocking compaction above that budget
when it finds older context to summarize.
The compaction hook uses AI Core's bounded summarizer with the conversation's Pi model and
credentials. Pi still owns range selection, scheduling, and the committed context head. An
unsuccessful summary leaves the original head and settles the native task as failed. A failed
blocking summary fails the generation before it can send an oversized request. Compaction progress
and failure are shown in chat and restored from Pi's snapshots. A successful summary clears the
failure state.

The context-usage panel can request a native manual compaction of the selected answer's working
copy. It waits for both the task and the summary write. For a completed answer, the Host also saves
the resulting checkpoint when it fits the existing checkpoint size limit.

The composer reads current context usage separately from persisted request and billing statistics.
At each committed transcript boundary, the observer reads Pi's public `Conversation.context()` and
passes its effective messages to pi-ai's `estimateContextTokens`. This includes measured input,
cache and output plus estimates for the following messages; after compaction, reset or reply edits,
the same read uses the newly retained context. Background compaction updates usage even when no
answer is running. Reattachment restores the current count. For rebuilt normalized replies, the
display estimate ignores synthetic input-only usage and counts retained content instead. A reply
can merge several provider responses, so adding its full text to the final request's input would
count earlier response text twice. Execution history keeps its existing input measurement;
composer estimation does not rewrite usage or change execution's compaction thresholds.

Each usage value names the answer of its newest placed input. The Host exposes current copies in
`contextUsages` and replaces that list with `context.usage.updated`; the composer selects only the
current branch's newest answer and still requires the selected model to match. No value is inferred
from cumulative billed usage. Streaming-only progress does not reread the committed context on
every text delta. Content-only and trailing-message estimates carry `estimated: true`, displayed
with `≈` instead of implying a fresh provider measurement.

If the selected branch has no working copy, observation estimates from the same validated Cherry
checkpoint and normalized tail used by rebuild. This is an in-memory read: it opens no Pi copy,
resolves no credentials or tools, and makes no model call. A measured prefix already includes its
system prompt; content-only recovery adds the current base Agent instructions. Future tool
configuration and reloaded attachment content can change the next request, so this fallback is
explicitly approximate. A new native context supersedes it. Clearing the working file refreshes
existing observers too; switching or editing a branch refreshes its stored estimate.

## Branches, Fork, Retry And Delete

A Cherry Session's message tree runs on up to eight Pi conversations (working copies), one per
fixed slot. Slot 0 keeps the bare Session id as its Pi key, so every pre-branching Session is
unchanged; slot n uses `${sessionId}#${n}`. The key is private to the Pi adapter: runtime calls take
a typed `RuntimeLane` (`{ sessionId, slot }`), and execution identities always carry the Cherry
Session id plus the slot, so a working copy cannot be mistaken for a Session. Finding a Session's
copies probes its eight slot bindings once per runtime, and every binding change discards that
reading; no Session operation scans every copy in the engine.

A question below answer P continues the copy whose newest queued, running or settled answer is P,
natively forks the copy that executed P at P's answer boundary otherwise (shared history and
compaction state, no rebuild), and rebuilds from the Cherry branch when no current copy holds P.
Engine tails are read only until that choice is made. Several answers needing a rebuild rebuild one
copy, for the model that keeps the most history, and fork the rest from it; their preparation runs
concurrently and reads each attached image once.
A new copy takes a free slot, or replaces the least recently used idle copy. Copies are disposable:
Pi stores no Cherry identity mapping, and an empty or deleted Pi database only means every branch is
rebuilt from Cherry messages on its next use. A multi-model question gives every further answer its
own copy, runs them in parallel with only automatically approved read tools, and keeps the Session
busy until all of them settle; meanwhile further input is rejected rather than queued (Pi queues
input but not per-input configuration, and Cherry keeps no queue of its own; see
[Agent Protocol](./agent-protocol.md)). Rebuilds
restore the messages and history, not loaded tool instructions or Skill sections.

"Branch to a new chat" copies the selected branch into a new Cherry Session with new message/turn
identities. Checkpoints are cleared because their old turn anchors are not valid in the copy. The
new session creates an independent Pi conversation on its first submission.
The Host remembers newly created forks in memory and triggers the existing title policy on their
first admitted user message. This does not override a manual rename or persist workflow state.

[Manual answer retry](agent-protocol.md#manual-answer-retry) defines when to fork the answer,
rebuild the working copy and import completed tool results.

Ordinary session deletion follows the [Trash lifecycle](../data/trash.md). Directly deleting
an owned subagent removes it permanently. Both paths stop execution and retire affected Pi
bindings. Independent forks survive.
Deleting a settled turn removes both Cherry rows, clears checkpoints that may include it, and
increments `runtimeRevision` in the same transaction. Retry increments this revision too. A stale
copy is rejected after a crash even if retirement failed. A missing Cherry session never reappears.
Deletion does not undo tool side effects or erase the independent usage ledger.
For a question with alternative answers, the message-scoped delete removes only the chosen answer
subtree and selects a surviving continuation. The shared question and sibling answers remain.

`retireDoc` detaches application bindings; the unreachable upstream entries stay in the Pi file.
Retired Pi bytes remain inside the app sandbox. The
file is never part of a backup, and switching or resetting storage deletes it with `cherry.db`.
There is no raw SQL erasure, archive tombstone, hidden-turn document or descendant-reclamation chain.

## Editing A Completed Reply

`editMessage` edits text parts of any successful answer while the Session is idle: prose between
tool calls and the final result. Reasoning, attachments, completed tool receipts, message identities
and billed usage remain intact. Later turns are kept and not regenerated. Each part carries its
original text for optimistic concurrency. The store checks the answer, absence of unfinished
messages, every original text and the history revision again inside its write transaction.
Translation caches are cleared, and so is every context checkpoint whose anchor is not strictly
before the edited turn, because it may retain the old answer verbatim; the same rule protects
deleted turns.

Each native copy whose current context still contains the answer's text blocks stops background
compaction and appends one public Pi `ContextEdit` replacement per changed entry at its tail; every
part replaces only its own text block. The original entries remain immutable, and provider session
identity, earlier signed content and tools are preserved.
The copy's newest answer records the edit as its answer boundary, so forks after that answer keep
the edit natively. A fork through an earlier answer cannot inherit an edit appended later, so that
answer reports no native boundary and the new copy is rebuilt from the edited Cherry transcript.
Changed text blocks no longer carry the original provider text signatures, except OpenAI Responses
signatures, which identify the output item and phase rather than its content. Native web replay,
imported parts, copies that do not hold the answer and compacted-away targets fall back to
rebuilding. Context replacements clear the edited answer's obsolete measured usage; Pi measures
context from the newest remaining usage, so editing an earlier answer is reflected only after the
next request. Transcript projection and Cherry's invocation ledger retain the original billed usage.

Following Pi semantics, an answer already summarized by compaction keeps its old meaning inside that
summary in a native copy; only its displayed text changes. When an edited copy's context begins at a
compaction or reset, its refreshed context is saved as the checkpoint of that copy's newest answer.
Any other rebuild falls back to an earlier checkpoint and replays the edited Cherry transcript.

The native replacements and binding revisions advance before the Cherry transaction commits the same
revision with the edited text and refreshed checkpoints. A crash between those commits leaves
mismatched working copies that recovery discards. Every copy that was not edited becomes stale;
failed retirement cannot make it current. `message.edited` is published only after Cherry commits.

Provider prompt caches can reuse an unchanged prefix before the edited answer; the edited portion and
the following context need a new matching cache. Preserving native copies avoids an additional
provider-session change. The fallback rebuild retains the reconstruction limitations described
above.

## Clearing The Working File

Pi Durable has no public conversation deletion. Copying only live conversations into a new file
is not lossless through the public Storage interface either: forks and rewinds read documents at
an entry's commit sequence, and commit history is not exposed. Reclamation therefore removes the
whole file, which Cherry ownership makes safe.

Clearing is manual only: **Settings → Data → Storage → Clear conversation runtime cache**, which
shows the file size including SQLite sidecars. Nothing clears it automatically, and the file stays
outside OS-purgeable cache directories: it also holds running and queued inputs, pending approvals,
undelivered usage receipts and settled answers that Cherry has not projected yet.

The Host runs the normal backup quiescence (idle native work, reconciled rows, drained usage and
captured context checkpoints), closes admission, suspends the runtime, deletes the file and reopens
an empty one. Busy work rejects with `BackupError('busy')` and leaves the file open. A failed
deletion reopens the existing file. Afterwards each Session rebuilds its working copy on its next
continuation, with the rebuild caveats above: historical reasoning is omitted and the provider
session identity is new. Supported schema upgrades migrate the existing file in place. See
[SQLite Working Files](#sqlite-working-files) and [Code Mode Replay](#code-mode-replay) for the
limits on rollback and recovery across package changes.

## Startup And Background Work

Open both stores, reject unsupported old ownership bindings, discard missing/stale Cherry owners,
reconcile unsettled rows and drain the usage outbox. The Pi file persists across launches, so idle
working copies keep their native context, signatures and compaction state; continuing a conversation
after a restart never rebuilds it. Reconstruct dependencies for unfinished sessions, attach observers
and only then resume scheduling.

Ordinary shutdown closes invocations without abort marks. Finite UIKit window expiry does the same
only when no continued-processing or audio protection remains. Foreground startup reopens retained
tasks. Expiry of an iOS continued-processing task also suspends the Host and preserves unfinished
work for foreground recovery: the native signal cannot distinguish system revocation from
system-UI cancellation. See
[Background Activity Presentation](../background-activity-presentation.md). Explicit user stop invokes
Pi abort. Unsafe tools do not automatically re-execute after interruption. Current accounts, tool
implementations and approval policy are reconstructed; credentials are resolved at request time and
never serialized. Runnable native task demand, including background compaction, holds the KeepAlive
lease. Tasks sleeping until a future wake time, such as a retry backoff, and blocked tasks remain
unfinished work without holding that lease on their own.

Pi uses its default 1,000 ms window to coalesce streaming progress writes. Normal close flushes
held progress. An abrupt process death can lose deltas from that window. Explicit stop projects
the partial answer recorded in `pi.live` as aborted. `restart_limit` settles an input as failed
and `interrupted` settles it as interrupted. The
[Host projection](../../../src/backend/ai/agent/host/durableHostProjection.ts) preserves
`isPaused: true` on a running turn when the runtime supplies it. The
[Pi observer](../../../src/backend/ai/agent/runtime/pi/PiDurableObserver.ts) reports `isPaused: false`
on active turns. Mobile does not call `harness.retryTask()`. The Harness owns sleep timers and task
wakeups.

Usage has a durable idempotent outbox; compaction usage belongs to the session rather than an
invented assistant turn.
If SQLite exhausts memory during the optional answer lookup, the Host writes usage to
`cherry.db` with session attribution. Pi acknowledges the receipt after the write.
Other conversation-scoped read failures due to SQLite memory exhaustion leave that receipt
pending while delivery continues.
Working-copy retirement attempts delivery before removing input metadata. The startup drain
retries pending receipts independently of stale-copy cleanup.

A guarded storage failure closes the shared Pi session, releases its work lease, and suspends the
Host. In the Android foreground the Host tries one automatic reopen before notifying open chats of
failure. On success it publishes `runtime.recovered` so open chats reread their Session snapshots,
preserving unfinished receipts and reconciling existing work. When that automatic reopen fails or
repeats before new input is admitted or `resumeSuspended()` succeeds, the Host publishes
`runtime.failed` with `retryable: false`; retry observation and foreground resume still share the
same reopen path.

## Backup And Compatibility

Backup format v1 contains `cherry.db` and managed resources. Capture blocks new mutations, requires
native work to be idle, repairs unsettled rows, drains usage and captures the final context before
copying Cherry. Restoring starts with an empty Pi file and rebuilds working copies on demand.
`pi-agent.db` is never a backup entry; experimental paired format v2 is rejected.

The earlier experimental Pi-authoritative branch is not a supported migration input: some of its
Cherry rows contain text indexes rather than complete messages, and its `0003` migration differs.
The current lineage keeps main’s `0003_align_agent_fields`, appends `0004_agent_message_replay`
for runtime revisions and queued-input reservations, and `0005_drop_agent_message_replay` removes
the interim `replay` column that `0004` added before stored replay was abandoned.
A Pi binding without a valid working-copy revision causes initialization to fail while preserving
the file, rather than deleting potentially unique history. Such experimental data needs a separate
explicit conversion; do not delete its Pi file to bypass the guard. Ordinary pre-experiment Cherry
history gains revision zero through the additive migration.

### SQLite Working Files

`SqliteStorage.open()` upgrades the retained working file from schema v2 to v3 in a transaction.
Indexed task kinds, submission request IDs, document kinds and document keys use plain text, and
`submissionByRequest` binds the plain ID. A v2 indexed string with an escaped lone surrogate or
NUL causes migration to fail and roll back. For new values, identity validation uses
`isWellFormed()` for kinds and request IDs. Document keys use `toWellFormed()` to replace lone
surrogates before validation. Keys and request IDs reject empty and NUL-containing values. The
empty `key_value` is reserved as the internal singleton-document sentinel.

Pi applies document and task format migrations separately during recovery. The active formats are
`pi.live` v4, `pi.tool` v5 and `pi.generation` v3. Pi materializes an old `pi.live` v3 document as
v4 and persists v4 at the next write, setting `retry.from = retry.at` for earlier pending generation
or compaction backoffs while new backoffs record their actual scheduling time. Mobile logs the
generation retry delay from `retry.at - retry.from` and projects `retryAt` on the turn contract
while a backoff is scheduled, clearing it when Pi starts the next request (retry countdown UI
remains deferred). Recovery migrates retained tool v3 and v4 inputs and checkpoints to v5,
which adds an optional namespace and resolved tool name. Existing parked calls keep their
checkpoints. Generation v2 tasks remain migratable. An older Harness can block newer tasks as `task_too_old` or misinterpret a signal-only sleep
even if the SQLite schema was readable.

Before a planned rollback, finish or explicitly stop active and queued work, settle Cherry receipts
and capture context with the current runtime. The
[cache clearing action](#clearing-the-working-file) deletes the working file and reopens an empty
database at SQLite schema v3. Pi 1.8.0 supports schema v3 but rejects persisted `pi.live` v4
documents. It can open the cleared file and rebuild from Cherry history as long as no new
`pi.live` v4 document is written before rollback. Runtimes limited to SQLite schema v2 must start
with the reopened v3 file removed so they can create a compatible database and rebuild from Cherry.
A compatible Cherry backup excludes the Pi file. Keep unsettled or failed working files for
recovery under a compatible runtime. Upgrades never delete them automatically.

### Code Mode Replay

Pi 1.11.0 keeps SQLite schema v3, `pi.live` v4, `pi.tool` v5, `pi.generation` v3, and the
same Code Mode module version/prelude fingerprint as 1.10.0. Native parking for timed scripts
registers `CodemodeDeadlineTask` (`pi.codemode.deadline`) via `createCodemodeExtension()`;
finish or stop active parked timed scripts before downgrading to 1.10.0, which does not register
that task.

Pi 1.10.0 adds pending namespaces to the native prelude arguments. Its changed driver
fingerprint also prevents replay of an unfinished 1.9.1 script that recorded a fingerprint.
Finish or explicitly stop scripts before upgrading, and check completed tool receipts before
retrying interrupted scripts. Finish v5 tool tasks before downgrading to a v4 runtime.

The native QuickJS bridge uses the Code Mode prelude and host protocol from `pi-codemode/native`.
Mobile requests `inlineBudget: 0`; the upstream prompt lists namespaces and eligible tool names and
provides `api()` for signature lookup, while existing scripts can still call `searchTools()`,
`describeTool()`, and `describeNamespace()`. The prelude invokes a zero-argument script and resolves
unambiguous alternate spellings (such as `tools.Bash`) and namespace member calls (such as
`tools.mcp.calendar.list_events()`). Script-local `const api`, `const tools` and `const console`
shadow the bindings on `globalThis` before their initializers run, so scripts must use other
variable names for lookup results. Clients without the native bridge can read stored `run_js`
results but cannot offer the JavaScript capability.

A started script journals discovery answers from the live catalog and reuses persisted discovery
data on same-version replay. Upgrading from Pi 1.8.0 to 1.9.1 changes the Code Mode prelude included
in [Mobile's native driver fingerprint](../../../src/backend/ai/agent/runtime/pi/piCodemodeSandbox.ts).
Pi 1.9.1 rejects resuming an unsettled 1.8.0 script with a recorded fingerprint and reports a
sandbox error before issuing new calls. Completed child tool calls keep their effects. Check their
receipts before rerunning the script. Before deploying 1.9.1, finish or explicitly stop unsettled
scripts and settle their results in Cherry while the 1.8.0 runtime still owns the working file. Use
the [normal clearing flow](#clearing-the-working-file) if discarding settled working copies is part
of the upgrade plan.

## Maintained Patch Contracts

The Pi, GenAI and Anthropic Vertex patches target the dependencies registered in
[`pnpm-workspace.yaml`](../../../pnpm-workspace.yaml). The Mobile AI runtime owner maintains this
inventory with [#1345](https://github.com/CherryHQ/cherry-studio-app/issues/1345). The queue fix
originated in [#1318](https://github.com/CherryHQ/cherry-studio-app/issues/1318) and
[#1322](https://github.com/CherryHQ/cherry-studio-app/pull/1322).

### Scheduler And Recovery Semantics

The generation and startup-repair hunks were removed in the 1.4.0 upgrade:

| Retired hunk | Replacement or scope decision | Retained regression source |
| --- | --- | --- |
| `generation.js`: `failNoModel`, `failModelError`, terminal `classify` | Upstream [`a30c2a81`](https://github.com/earendil-works/pi/commit/a30c2a81df8ee89dfe47ee2855a0c1aa9a7d9533), first released in 1.4.0, with `afterFailedRun: 'continue'`; default `keep` is not equivalent | [PiDurableRuntime.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/PiDurableRuntime.test.ts): admitted-run reopen with missing model and failed blocking compaction; [PiDurableAgentRuntime.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/PiDurableAgentRuntime.test.ts): final failure advances the queue, transient post-tool retry does not repeat the action |
| `harness.js`: `openTasks` orphaned-inbox scan and ownership guards | No upstream replacement. The explicitly chosen clear/rebuild scope does not preserve old orphaned queues; the idle-inbox repair fixture is replaced by normal admitted-run recovery | Same runtime suite retains existing-run and task-owned conversation exclusions. This is a scope retirement, not a claim of backward-compatible orphan repair |

The Pi Durable patch owns exact-name tool search admission and the host Code Mode output hook with
its final store-commit budget guard, while the Pi Code Mode patch (`ranking.js`) owns the Segmenter
fallback and Han search terms shared by Code Mode discovery and `tool_search`. If the bounded
summarizer fails, the compaction hook can fail the native task before Pi falls back to an unbounded
request. It uses `{ kind: "failure", failure, detail? }` alongside the upstream `decline` and
`summary` tags, and blocking compaction and overflow recovery preserve structured provider failure
detail (#2238).

The [Pi Durable 1.12.0 patch](../../../patches/@earendil-works__pi-durable@1.12.0.patch) also retains
two-stage payload-overflow recovery. It selects how much prior history to keep by UTF-8 byte budget
and protects the current run, including its input. If the rebuilt request still exceeds payload
limits, a second pass can compact up to the protected boundary when eligible history remains.

In the 1.11.0 patch review, all four upstream patch files remain required (Hermes numeric array
key handling in `chord`, `./native` and Han tokenization in `pi-codemode`, native OAuth / Vertex /
structured diagnostics / reasoning replay / `ultra` thinking in `pi-ai`, and storage payload
budgets / `writeOutput` / payload-overflow compaction / exact-name `tool_search` /
`waitForEntryPublication` in `pi-durable`). App-side custom Code Mode parking in
[`piDurableTools.ts`](../../../src/backend/ai/agent/runtime/pi/piDurableTools.ts) was retired in
favor of upstream native parking and `CodemodeDeadlineTask`; `ToolRegistration.subject()` feeds
`details.calls` and `ToolProgress` (including live progress and failed/timed-out scripts),
`CodemodeToolOptions.maxOutputTokens` dynamically sets the default script output token budget via a
getter (explicit script `// @options` `max_output_tokens` still takes precedence),
`CodemodeDeadlineTask` (`pi.codemode.deadline`) is installed once on the shared `Registry` at
runtime open, `piModelResolver.ts` forwards catalog Google `compat` flags (`thinkingConfig`,
`requiresToolCallId`, `supportsStrictMode`), and `PiDurableRuntime.abort()` returns upstream's
`ConversationAbortResult` (`{ withdrawn }`) directly.

`Tx.waitForEntryPublication()` uses Pi's conversation creation and append gates without loading a
transcript entry. Cold history reads only load bodies for the selected turns. `SqliteStorage` accepts
`maxPayloadReadBytes` (2 MiB on Android, matching the CursorWindow budget, and unset on iOS).
Entry, task, and submission scans and transactional document revision replay use a shared
`octet_length()` window query to read a byte-bounded prefix per SQLite call. A scan continues
within the requested range until it fills the public page and checks for a next item, or exhausts
the results. Each read can return one oversized row by itself so that the scan can advance.
Budgeted task and submission pages hold one SQLite transaction across their chunks.
Ordinary scans and byte-budgeted record reads use Chord's bound `LIMIT +?` for statement reuse.
Document revision replay keeps its fixed chunk limit. Cherry's current-only documents generally
checkpoint on each change. Managed-file grants and Code Mode artifact lists write a new base on
the next change after 32 deltas, replacing their prior revisions.
When a conversation-scoped payload read exhausts SQLite memory, it rejects with
`StorageRequestError` and preserves the original error as its `cause`. Cherry can isolate
that conversation while the shared Pi Session continues to serve healthy conversations.
If SQLite already rolled back the transaction, the connection remains usable. A failed rollback
that leaves the connection state uncertain disables it and fails the shared Pi Session.
OOMs from commits and unscoped task or submission scans also fail the shared Session.
Large bound inserts also cap the combined text at 512 Ki UTF-16 code units and keep the existing
100-parameter limit. An oversized row is sent in its own statement.
The `declarations` import is upstream in 1.5.0. Upstream
[conversation reclamation #11026](https://github.com/earendil-works/pi/issues/11026) is a separate
storage-lifetime concern. Mobile's manual whole-file clearing
([#1219](https://github.com/CherryHQ/cherry-studio-app/issues/1219)) remains described in
[Clearing The Working File](#clearing-the-working-file).

### Private Working Materials

Intermediate scripts, research data and confirmed file receipts use upstream Code Mode `store/load`
(`CodemodeStoreDoc`), with its existing conversation history and fork semantics. They stay in the
disposable runtime cache, never the file library or backups. A requested deliverable continues to
use managed artifacts; original conversation records retain their normal history policy.

Store writes commit only when the entire script succeeds. Preparation therefore uses separate,
short successful calls: save the first source/data chunk, append or locally replace the next chunk,
then execute using `load(key)` without printing or re-emitting the source. After creation, store its
returned `value.fileEntryId` and finish that call successfully before inspecting or editing the
existing file in a separate call. A later inspection failure cannot roll back an earlier successful
call's cache writes. Interrupted model text and failed preparation calls are not checkpoints.
Missing cache values after rebuild/clearing must be recreated; missing receipts do not establish an
uncertain side effect's outcome. This is an instructed workflow using existing tools, not a new
cache-file API or automatic scheduler.

Text console overflow also goes into `CodemodeStoreDoc` through the existing host output callback,
under a task-specific key. The returned `store:<key>` is read with `load(key)`; output exceeding the
native 256 Ki-character JSON value limit or the host's 768 Ki-character total cache budget is not
saved, reserving 256 Ki characters for scripts and receipts. Admission counts both current values
and the successful script's pending writes. The final script transaction checks the merged store
against the native 1 Mi-character total limit, including writes another task committed in between.
If that budget is exhausted, none of the script's cache writes apply and its stored outcome reports
the failure; completed tool calls are not undone and their receipts must be checked before retrying.
Existing keys are retained; the model receives an error rather than a dangling reference.
Values stay as raw JSON values in the document; the sandbox serializes them before `load()` reads
them. Saving overflow commits
independently of the parent script's outcome. Explicit image outputs keep the existing managed-artifact
path. Execution inputs are not automatically duplicated and historical tool arguments are not
rewritten for model requests.
New calls reuse short references; historical context compaction remains upstream-owned.

The Code Mode wrapper distinguishes parked tools from settled results. Signal-only sleeps have no
timed wake, and an `any` join runs once its first child settles. Parked nested tools display as
pending. Pi records duration through result settlement, including parks and restarts for tasks with
a start timestamp. Cherry derives start time from the stored completion timestamp and duration
and preserves older recorded durations.

Upstream attaches `nested_output_truncated` diagnostics when it truncates nested results without an
output schema. The host's final quota check preserves those diagnostics even when it returns a
failure. Cherry tools with `structuredOutputSchema` bypass that truncation path.

The supported `afterTool` hook bounds invalid-argument diagnostics before settlement: at most five
issues / 2,000 characters, without the full `Received arguments` echo. Nested tool progress retains
the existing 1,000-character argument preview for detail readers. Upstream validation and Code Mode
may still serialize arguments internally; this change does not patch those paths or claim to
eliminate their allocation cost.

[piCodemodeSandbox.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piCodemodeSandbox.test.ts)
covers staged source reuse and the separate creation/checking bridge contract;
[piDurableTools.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piDurableTools.test.ts)
covers native-store overflow persistence, pending writes and final-commit quota races, unchanged
inputs and bounded direct/nested validation.
See [Validation Status](#validation-status) for the runtime regressions. The earlier 46-second
inspection delay remains unattributed, and device performance checks remain pending.

### Other Behavioral And Platform Adaptations

| Package/hunk group | Classification and invariant | Existing regression source / retirement evidence |
| --- | --- | --- |
| Pi Code Mode `ranking.js` and Pi Durable `tool-search.js` | Chinese whole names and adjacent Han pairs remain discoverable with or without `Intl.Segmenter`. A query consisting entirely of exact deferred names with no `limit` loads only those tools. Mixed queries and explicit limits retain ranked results after exact names, which always survive a smaller limit. | [piToolSearch.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piToolSearch.test.ts) covers Chinese and Latin searches, exact batches and ranked fallback. Require upstream parity before removing the patch. |
| Pi Durable `writeOutput` and store-commit budget | Host boundary: textual console overflow stays in the private working cache, with pending writes counted at admission and the merged store bounded atomically at script settlement; explicit image outputs use managed artifacts. Neither path exposes an unmanaged device path | [piDurableTools.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piDurableTools.test.ts); require an upstream host-output API with atomic store quotas and cancellation/artifact ownership preserved |
| Pi Durable `harness/compaction`, `harness/generation`, and `harness/types` | Payload-overflow recovery compacts older history to a byte budget, protects the current input, and tightens the compaction range if the rebuilt request still exceeds payload limits and eligible history remains. The hook can rule out overflow without disabling Pi's normal retry policy. | [piPayloadCompaction.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piPayloadCompaction.test.ts) covers streamed throttling, current-input preservation and escalation for local and provider payload limits |
| Pi AI structured diagnostics and retry | Preserve safe provider status, code, type, cause and retryability, including streamed terminal errors. Explicit subscription limits remain terminal. Transient failures, including transient 429s, retain retry classification alongside upstream continuation and error handling | [piProviderStreamErrors.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piProviderStreamErrors.test.ts), [PiDurableAgentRuntime.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/PiDurableAgentRuntime.test.ts); require candidate parity for those failure categories |
| Pi AI Google signatures over Chat Completions | Protocol compatibility: capture streamed `extra_content.google.thought_signature` in the existing durable tool-call field and replay it only for the same provider, model and API; legacy encrypted reasoning remains in `reasoning_details` | [piApiAdapters.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piApiAdapters.test.ts); retire when upstream preserves Google tool signatures through streamed response parsing and replay, with cross-model isolation unchanged |
| Pi AI Mistral thinking chunks over Chat Completions | Protocol compatibility: parse nested thinking/text chunk lists without coercion, retain optional reasoning signatures and closure metadata in Pi's existing signature field, and replay structured thinking only for the same provider, model and API; scalar reasoning and OpenRouter details keep their existing formats | [piMistralReasoning.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piMistralReasoning.test.ts); retire when upstream preserves streamed Mistral content and persisted reasoning through follow-up requests and tool continuations, with cross-model isolation unchanged |
| Pi AI encrypted reasoning over Chat Completions | Visible text or a tool call closes the active thinking block. The adapter stores `encrypted_content` and optional assembled `reasoning_details` in the replay block's signature on completion or error, even when metadata arrives after the block closes. Upstream indexed delta assembly keeps distinct indexes separate. When the assistant message is included in a follow-up for the same provider, model, and API, the adapter replays these fields alongside plain `reasoning_content` when available | Retire when upstream preserves late replay metadata on completion and error, and keeps the same replay and Mistral block boundaries |
| Pi AI `ultra` thinking level | Model schemas and OpenAI and Codex Responses effort options accept `ultra`. A reasoning model advertises the level only when its `thinkingLevelMap` provides a string for `ultra`. Google still resolves mapped values to its own supported levels | Retire when upstream supports the same declarations, schema validation, and explicit model opt-in |
| Pi AI legacy JSON preview fast path (retired) | No production caller found in Mobile or the six published 1.5.0 Pi packages; providers use upstream `ToolCallArgumentsStream`. Final arguments still use unchanged `parseToolCallArguments` | [piStreamingJson.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piStreamingJson.test.ts) now covers the consumed incremental path, string repair and final validation |
| Pi AI native OAuth; Pi Code Mode native exports | The native OAuth export and browser map use host credentials and provider-scoped fetch and PKCE, preserve manual callbacks and refresh error causes, and keep desktop dependencies outside Metro. Code Mode's `native` entry supplies the protocol and prelude for QuickJS. The `portable` entry reaches the WASM launcher | [piReactNativePatches.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piReactNativePatches.test.ts) and native OAuth adapter sources; require equivalent native exports and platform acceptance |
| Pi AI Google transport and Vertex bearer authentication | Gemini and all Vertex client branches use instance-scoped `httpOptions.fetch`. Vertex resolves the service-account bearer token in Mobile for each invocation and uses the Web SDK. Google message, image, tool and thought-signature conversion stays upstream | [piProviderStreamErrors.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piProviderStreamErrors.test.ts), [piVertexNative.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piVertexNative.test.ts) and [piModelResolver.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piModelResolver.test.ts). The [GenAI Web patch](../../../patches/@google__genai@3.6.1.patch) supplies host authentication; retire it once the Web client accepts that authentication upstream |
| Anthropic Vertex native Google auth browser map | Platform compatibility: the official SDK receives host-owned `authClient` credentials; Metro redirects its `google-auth-library` import to a guard that requires injection. Node retains its ordinary auth path. Pi's public `stream()` client injection and the SDK's Vertex request shaping are unchanged | [piVertexAnthropic.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piVertexAnthropic.test.ts), [piVertexNative.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piVertexNative.test.ts) and local [metroResolution.test.ts](../../../scripts/__tests__/metroResolution.test.ts); the [0.22.0 patch](../../../patches/@anthropic-ai__vertex-sdk@0.22.0.patch) can retire when the official SDK offers a native-safe injected-auth entry, followed by native acceptance. This SDK version shares Pi's pinned Anthropic SDK 0.129.0 |
| Chord numeric array keys | Hermes compatibility: JSON changes to array indexes are interpreted consistently | [piChordPatch.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piChordPatch.test.ts); require the behavior on Hermes, not only Node |

Upstream now supplies instance-scoped fetch for Gemini and all Vertex client paths, replacing the
local custom-fetch hunks. Mobile keeps explicit Gemini `v1beta` URLs for preview models and passes
the complete Vertex project/location URL. Host-owned bearer injection and structured provider
failures remain patched. An SDK HTTP error callback alone does not carry Mobile's
`provider_response_failure` details. See [Pi #12103](https://github.com/earendil-works/pi/pull/12103),
[Pi #12108](https://github.com/earendil-works/pi/pull/12108) and
[Pi #12376](https://github.com/earendil-works/pi/issues/12376).

Three platform hunks were retired after checking the pristine 1.4.0 packages:

| Retired hunk | Upstream 1.4.0 evidence | Retained guard |
| --- | --- | --- |
| Pi AI `utils/model-runtime.js` and adapter imports | `models.js` is now the registry, not the catalog; its auth imports are the same native-safe modules, and Mobile already imports `pi-ai/models` directly. The removed copy matched upstream `calculateCost`/`clampThinkingLevel` | Runtime graph guard in [piReactNativePatches.test.ts](../../../src/backend/ai/agent/runtime/pi/__tests__/piReactNativePatches.test.ts) |
| Pi AI `provider-env.js` Bun fallback removal | The `require("node:fs")` is inside `try`; Expo's `allowOptionalDependencies` makes Metro skip it, and it runs only under Bun | The graph guard allows only that try-wrapped require; any other Node import still fails |
| Pi Durable tool-search `Type` import | The `pi-ai` entry adds only `auth/helpers.js`, `auth/types.js` and other import-free modules; its `auth/context.js` uses the native browser-map variant | Same guard's auth module list |

### Upgrade And Retirement Evidence

1. Compare the candidate's public APIs, scheduler semantics and persisted-task migration with each
   inventory row. Keep the package family compatible and inspect the actually consumed entry points.
2. Record the upstream issue/commit and first release containing any replacement. Review normal
   shutdown, explicit abort, queued inputs and unsafe tool intent across restart, including inputs
   created with the previous shipped version. Document downgrade limits.
3. With verification authorization, run the named behavior suites against the candidate with the
   relevant hunk removed, plus patch/hash and Metro graph guards. Add a dedicated failure fixture
   for any branch not covered above. Native export/Hermes changes also require platform acceptance.
4. Remove a superseded hunk or explicitly narrow the supported upgrade scope, record that decision
   with the lockfile, and retain the applicable product regression. Clearing the working file must
   be an explicit upgrade choice through the existing lifecycle, not an unexplained workaround for
   a failing check. Do not read/write private upstream SQL. Storage ownership remains unchanged.

## Validation Status

Automated coverage includes admission and settlement, reopening seeded working copies with
unfinished tasks, SQLite schema v2-to-v3 migration and transaction rollback, `pi.live` v3-to-v4
retry migration, Code Mode replay, `api()` discovery, normalized/namespace member calls, and local
binding shadowing, Han tokenization without `Intl.Segmenter`, explicit deferred-tool admission,
provider adapter behavior, and the native Metro dependency graph. The
[patch contracts](#maintained-patch-contracts) name the behavior and retirement checks. The image
fixtures mock Expo codecs, and the storage fixtures seed the formats used by shipped runtimes.

Device acceptance remains pending for the following checks.

- Verify `String.prototype.isWellFormed()` and `String.prototype.toWellFormed()` on Hermes.
- Exercise Expo `ImageManipulator` with real native codecs on iOS and Android.
- Make live provider calls through the native runtime.
- Reopen and resume an actual on-device working file from a shipped app, including schema v2
  migration. Check normal close and process death separately. Acceptance requires reopening files
  with queued inputs, retry backoff, recorded unsafe tool intent, nested calls, active compaction,
  and unsettled results still awaiting writeback to Cherry.
- Verify that backup creation and restore both reject while native work is unfinished. Once native
  work is idle, verify that backup reconciles unsettled results into Cherry, drains usage, and saves
  context checkpoints before copying `cherry.db`. Restore the backup and verify the settled results
  are present and working copies rebuild on demand from Cherry.
