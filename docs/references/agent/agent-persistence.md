# Agent Persistence

Cherry owns the complete durable transcript in `cherry.db`: message parts, checkpoints, usage and
lifecycle metadata. The [Pi Durable integration](./pi-durable-migration.md) uses `pi-agent.db` for
resumable execution working copies. Reads and search use Cherry directly; backup format v1 includes
Cherry and managed resources. Pi copies persist across launches, are rebuilt from Cherry when
missing, and are never a backup input.

Local message translations are optional reading aids in `agent_session_message.data.translations`.
The shape is `{ sourceHash, results: { [language]: { content, createdAt } } }`.
Old rows without this field remain valid. History reads carry it with the message; the message-owned
translation mutation validates the current source and merges one completed language transactionally.
Retry retains the reading aids until a successful answer has different source text. Forking, deletion,
backup and restore follow the message data. Runtime history assembly consumes only `parts`.

This document defines the durable SQLite schema and production adapter behind the Host-owned
[`AgentSessionStore`](../../../src/backend/ai/agent/sessionStore/AgentSessionStore.ts) port. It
implements the storage side of the [Agent Protocol](./agent-protocol.md) and follows the authority
model direction of
[#568](https://github.com/CherryHQ/cherry-studio-app/issues/568): mobile SQLite is the complete
record for mobile-originated Agent Sessions only.

## Scope

- Six Agent-owned tables cover definitions (`agent`), tool bindings (`agent_tool_binding`),
  Sessions (`agent_session`), message envelopes (`agent_session_message`), ordered parts
  (`agent_session_message_part`), and deferred results (`agent_session_tool_output`).
  A separate FTS index serves message search.
- A message-centric `AgentSessionStore` port: the protocol's Turn is a Host projection over the
  assistant message plus Host-held live state. Starting from a Draft atomically inserts the Session
  and its first user/assistant message pair.
- A `SqliteAgentSessionStore` adapter that is the only `AgentSessionStore` binding. Store and Host
  tests run it over a real migrated in-memory database rather than a second adapter, so they
  exercise the same SQL, foreign keys, and workspace checks as production.
- Agent CRUD plus cursor-paginated Session and transcript reads through the Data API, and an
  Agent-table-backed `AgentDefinitionSource` used by the production Host. Session renames and
  removals delegate to the Host so an active turn is cancelled and drained before the row is
  hard-deleted.
  The `agent` table intentionally starts empty; retired Assistant data is discarded rather than
  migrated.

Messages form a tree in the Session (aligned with Desktop's `message.parentId`,
`siblingsGroupId` and `topic.activeNodeId`), so in-place branch switching, parallel multi-model
answers and regenerated answers stay in one Session. "Branch to a new chat" remains a fork that copies
the selected branch into a new Session ([Agent Protocol](./agent-protocol.md#branching)).

Out of scope: broader Pi provider coverage. Mobile Skill persistence and
loading are documented in [Agent Skills](./agent-skills.md).
The Host projects Agent-specific MCP bindings into each Runtime snapshot.
Built-in tool availability resolves per turn from application settings and model support.
The retired `disabled_capabilities` JSON column remains for storage compatibility; current Data API
reads project it as an empty array, and create/update inputs no longer accept it.

The Agent's `mode` is either `standard` (the creation and migration default) or
`minimal`. Minimal mode supports chat, direct image understanding when the model supports it,
and built-in web search and page reading by default. Both modes use the same web policy to route
search and page reads through model-native or application-provided web tools according to the app's
web settings and the selected model and provider. The Host skips all other application tools,
Skills, MCP bindings and plugins in minimal mode. Queued input uses the active turn's web
configuration, and the durable runtime saves the turn configuration for interrupted executions.
Minimal mode rejects new document attachments and image generation and uses a compact application
prompt. Approval, Skill and MCP binding preferences stay stored when modes change, so switching
back to standard restores them. Mode changes apply to subsequent turns and preserve the transcript.

## Current limitations

The Agent Data API, `Backend.agent`, and frontend surfaces share these current constraints:

- Session observation confirms the Agent has not been soft-deleted, while turn preparation
  resolves a model from the turn override, Session model override, or Agent default. Soft-deleting an
  Agent therefore makes its existing Sessions unavailable through the public Host API even though
  their rows remain durable, and clearing `agent.model` blocks only turns without a Session or
  per-turn model. The Data API's static Session and transcript reads remain available without
  resolving an executable Agent definition.
- Batch reorder callers must provide unique Agent ids. Duplicate ids can currently be reported as
  `NOT_FOUND`, despite the underlying ordering helper otherwise using the last move for an id.
- Agent deletion is soft so historical Sessions retain their definition and avatar reference.
  Replacing an avatar deletes the previous file, but soft deletion does not reclaim the current
  avatar; no orphan cleanup exists yet.

## Decisions

**No persisted Runtime identity.** There is no `runtime_binding` column. Runtime ids never appear in
protocol values or application data ([Agent Runtime](./agent-runtime.md), protocol invariant 10).
Mobile Agent has one execution target and one engine: `local → Pi` in this mobile app. Application
composition injects Pi directly into the Host, so there is no implementation choice to persist. The
PC Agent Controller does not represent PC execution as a local Runtime binding or extend the
current local execution-target value. PC Agent Sessions remain authoritative on the PC. A mobile
adapter may map them into Agent Protocol values for the application, but it does not copy them into
these tables as a second source of truth. Any offline cache or projection requires a separate
versioned adapter and invalidation design.
`contextCheckpoint` does not change this decision: it is a versioned, Runtime-produced content
artifact anchored to a durable turn, not an engine id, resumable Runtime instance, provider cursor,
or routing choice. The Host treats its payload as opaque. Pi owns resumable task state outside
these business tables; `runtimeRevision` only invalidates stale execution copies.

**Cherry stores no model-side replay.** Signed thinking and raw provider content live only in the
Pi working copy, which persists between launches. A missing copy is rebuilt from normalized parts;
historical reasoning is omitted because stored parts carry no signature. Migration `0005` drops the
interim `replay` column, and the pre-Pi MMKV replay cache is cleared once at startup.

**Workspace is a library relation.** `agent_session.workspaceFolderId` optionally references a
library folder. It is independent of Session ownership and survives folder rename, move, and trash;
trash makes it unavailable until restored, and permanent folder deletion clears the reference.
Forks copy the binding. A turn captures the folder id, while each operation rechecks its availability
and each write checks destination ancestry in its transaction. This is a logical namespace over
managed files, with no shell, execution-target column, or device working directory.

The Host initializes a turn resource ledger from managed ids in current input and Session history,
then adds validated artifacts created during that turn. Workspace membership supplements that
ledger for reads and edits. Approved outside-library reads permit copying the source into the
workspace but do not grant general ledger access. No generic `resource_scope` column is added.

**Turn is a projection, not a table.** Decomposed by requirement, a V1 Turn is three things and
none of them needs a row of its own:

- a *correlation id* pairing one submission's user and assistant messages — a shared `turnId`
  column on both message rows;
- *live lifecycle state* (`running`, `awaiting-approval`, `cancelling`) — Host memory by
  definition: Pi persists task recovery and the Host reconstructs presentation from it;
- *terminal facts* — turn terminal statuses map one-to-one onto message statuses
  (`completed→success`, `failed→error`, `cancelled`, `interrupted`), usage already lives on the
  assistant message, `startedAt`/`endedAt` come from its `stats.runtimeTiming`, and the turn-level
  error gets an `error` column on the message row.

The Host synthesizes `AgentTurnView` from the assistant message row plus its live state; the
protocol keeps Turn as a UI-facing concept unchanged.

**Approval decisions are not reusable grants.** Pending UI callbacks live in Host memory. Pi owns
execution interruption/recovery; current tool and approval policy is reconstructed before resume.
Completed decisions appear in terminal ToolPart state and normalized output. Missing native work
is reconciled as interrupted, closing unfinished parts rather than replaying a dead callback.
No `agent_approval` table is needed.

**Avatar stores an emoji, a bundled avatar key or a stable file reference.** The initial Cherry
Agent and the onboarding fallback store `🍒`, matching Desktop's Cherry Assistant. DeepSeek imports
use `builtin:deepseek` for the bundled whale image. Uploaded avatars follow the user-avatar pattern
([File Model](../data/file-model.md), `userAvatarStorage.ts`): processed to
WebP under `{documentDirectory}/agent-avatars/`, referenced as
`agent-avatar-file:{agentId}.{uuid}.webp`, never as an absolute `file://` path. `file_entry` is for
user-visible library content with independent lifecycle; an avatar is replace-in-place and remains
attached to a soft-deleted Agent for historical Sessions.

Implemented as `agentAvatarStorage.ts` over the parameterized `userContentImageStorage`, driven by
`PUT /agents/:id/avatar`: store the new image, write the column, then drop the previous file, with a
column-write failure compensating the new file. Creation accepts validated emoji or
`builtin:deepseek`. Updates reject direct avatar writes, and managed file references always use
the image workflow.
The uuid rotates on every replace so the uri, which doubles as the image cache key,
changes with it.

Emoji and bundled avatars render from `Agent.avatar` without a managed image URI. File references
project into a device-local `Agent.avatarUri`, rebuilt per read because the absolute path does not
survive container relocation. That projection happens at the Data API
boundary, not in `AgentService`: resolving it is file-system work under `backend/services`, which
`backend/data` must not depend on. `createAgentAvatars` owns both directions and is injected through
`dataApiDependencies`, the same channel `mcpServerMutations` uses.

**Delete semantics.** Both `agent` and `agent_session` use soft delete (`deletedAt`) for 30-day
recovery in [Trash](../data/trash.md). Trashing an Agent quiesces its active Sessions and moves the
Agent together with its active Sessions (`trashedWith = agent.id`) into trash; permanent removal
(or 30-day expiry) hard-deletes remaining trashed Sessions and the Agent row (removing managed
avatars best-effort and preserving `agent.local_seeded` so startup does not recreate the initial
Agent). Pre-trash retired Agents keep `purgedAt` while historical Sessions remain. Trashing an
individual Session aborts execution, drains settlement/usage, promotes active direct child forks to
independent roots, advances `runtimeRevision`, retires the Pi binding, and hides the Session until
restored or permanently deleted. Forks are independent row copies and survive source deletion.
Retired upstream bytes remain in the Pi file until the user clears the conversation runtime cache in
Data settings. No raw upstream SQL or archive tombstone is involved.

The deletable message unit is a whole settled turn, keeping tool calls and results paired. Deleting
its Cherry rows also clears checkpoints that may include the turn and increments `runtimeRevision`
in the same transaction. The old Pi copy is then retired; a crash cannot make that stale revision
usable. Deletion does not undo external tool actions or erase the independent usage ledger.

**MCP bindings are mobile-owned Agent configuration.** `agent_tool_binding` stores a stable MCP
`(serverId, rawToolName?)` identity, its enabled state, approval policy, and an optional display
snapshot. A missing `rawToolName` is the server default; a specific row overrides it. MCP server ids
deliberately have no foreign key, so deleting a server atomically disables but does not erase its
bindings. Partial unique indexes enforce the stable identities and the service preserves row ids
during upsert/replace. Third-party MCP writes default to `ask` and the binding Data API rejects `auto`;
display names never resolve or retarget a dangling binding. The Host reads the effective MCP
projection; Pi does not read persistence. The data resolver deterministically selects a specific
MCP tool row before its server default and reports missing Server/discovery facts as effective
unavailability without deleting or retargeting the row. Runtime projection is described in
[Agent Tools And Controlled Resources](./agent-tools-and-resources.md#tool-catalog-and-bindings).
The Agent row's separate `toolApprovalMode` may promote the resulting per-turn `ask` policy to
`auto`; it does not rewrite bindings or make an unavailable tool executable.

The physical table and typed Data API accept only MCP bindings. Built-in tool availability is
resolved from system and service gates rather than stored in this per-tool relation.

Skill installations and Agent bindings live in Cherry; the Host resolves their instructions and
resource scope. Pi reads neither tool nor Skill persistence directly.

**Naming and types.** DB columns use the protocol vocabulary (`name`, `isNameManuallyEdited`), not a
second synonym set. Timestamps are integer epoch millis via `createUpdateDeleteTimestamps`; the
store maps to the protocol's ISO strings at the boundary. `agent` uses UUID v4 (like `assistant`);
`agent_session` and `agent_session_message` use time-ordered UUID v7 (`uuidPrimaryKeyOrdered`).
For chat sends, the send action allocates these IDs before asynchronous preparation so the displayed
rows and persisted rows have identical identities. The store inserts those supplied IDs inside the
existing reservation transaction; it still creates a new Session together with its first message
pair. Record timestamps and turn IDs remain store-generated. Primary-key collisions reject the
transaction without overwriting records or leaving a partial Session.
Agent and Session updates advance `updatedAt` with `max(previous + 1, wall clock)` inside the
serialized write transaction. The composer can therefore use it as a strict row version when
reconciling optimistic model selection with concurrent edits, model removals, and inactive query
caches.
Each reply reservation checks its prepared model against the owning Agent's current organization
pool in the same write transaction. A pool update committed during preparation can therefore reject
the reservation before it records a new reply.

**Desktop divergence is documented.** Mobile shares the desktop table names and the
`agent → agent_session → agent_session_message` shape but owns its columns, per the #568
authority split and the schema README's alignment rule: columns that presume a resumable
external runtime (execution targets, delivery, resume tokens) are deliberately absent, while
`turnId`/`error` and Agent soft delete are mobile-owned.

## Tables

### `agent`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | text | PK, UUID v4 | |
| `name` | text | NOT NULL | |
| `instructions` | text | NOT NULL DEFAULT `''` | System instructions |
| `avatar` | text | NULL | Emoji, bundled avatar key or stable file reference. NULL uses the name fallback. |
| `model` | text | NULL, FK → `user_model.id` ON DELETE SET NULL | `UniqueModelId` |
| `defaultSshProfileId` | text | NULL | Device-local [SSH profile](../ssh.md) to bind in new standard Agent drafts |
| `defaultWorkspaceFolderId` | text | NULL, FK → `file_folder.id` ON DELETE SET NULL | Default folder for new standard Agent drafts. Trashing preserves the preference so it can be restored. |
| `toolApprovalMode` | text | NOT NULL DEFAULT `auto` | `default` preserves tool policy; `auto` promotes effective `ask` to `auto` and withholds `ask_user_question` |
| `orderKey` | text | NOT NULL | `orderKeyColumns` fractional index |
| `createdAt` / `updatedAt` / `deletedAt` | integer | helper defaults | Soft delete via `deletedAt` |
| `purgedAt` | integer | NULL | Set on pre-trash retired rows or tombstones retained for surviving active Sessions |

Indexes: `orderKeyIndex('agent')`, `agent_created_at_idx`.

### `agent_tool_binding`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | text | PK, UUID v4 | Preserved across stable-identity upserts |
| `agentId` | text | NOT NULL, FK → `agent.id` ON DELETE CASCADE | Hard Agent cleanup removes bindings; soft delete does not |
| `source` | text | NOT NULL, CHECK `mcp` | MCP bindings only |
| `mcpServerId` | text | NOT NULL, nonempty, no FK | Survives server deletion |
| `rawToolName` | text | NULL | NULL is the MCP server default |
| `enabled` | integer (bool) | NOT NULL DEFAULT `true` | Server deletion sets related rows false in the same transaction |
| `approval` | text | NOT NULL DEFAULT `ask`, CHECK `auto`/`ask`/`deny` | MCP Data API writes admit only `ask`/`deny` |
| `displayNameSnapshot` | text | NULL | Repair-only UI context; never authority |
| `createdAt` / `updatedAt` | integer | helper defaults | Stable row timestamps |

Partial unique indexes enforce `(agentId, mcpServerId)` for MCP server defaults plus
`(agentId, mcpServerId, rawToolName)` for specific MCP tools. Plain indexes cover Agent
listing/cascade and MCP server delete-time disabling.

### `agent_session`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | text | PK, UUID v7 | |
| `agentId` | text | NOT NULL, FK → `agent.id` ON DELETE RESTRICT | Agent soft-deletes first |
| `model` | text | FK → `user_model.id` ON DELETE SET NULL | Session model override. Unset Sessions inherit the Agent's model. Forks copy the override. |
| `name` | text | NOT NULL DEFAULT `''` | |
| `isNameManuallyEdited` | integer (bool) | NOT NULL DEFAULT `false` | |
| `workspaceFolderId` | text | FK → `file_folder.id` ON DELETE SET NULL | Optional shared library workspace; retained while trashed |
| `runtimeRevision` | integer | NOT NULL DEFAULT `0` | Incremented on turn deletion/retry to invalidate Pi working copies |
| `lastActivityAt` | integer | NOT NULL | Session recency: reservation time or terminal `stats.runtimeTiming.completedAt`; can rewind after a turn deletion |
| `lastPos` | integer | NOT NULL DEFAULT `0` | High-water mark for allocating message positions in the Session |
| `rootSessionId` | text | NULL | Root of the fork family, derived from `forkedFromSessionId` |
| `familyLastActivityAt` | integer | NOT NULL DEFAULT `0` | On roots, the maximum `lastActivityAt` of the family, including the root itself |
| `createdAt` / `updatedAt` / `deletedAt` | integer | helper defaults | Soft delete via `deletedAt` (30-day trash) |
| `trashedWith` | text | NULL | Owning `agent.id` when trashed with its Agent; `NULL` when trashed independently |
| `ownerSessionId` | text | FK → `agent_session.id` ON DELETE CASCADE | Owner of a private delegated Session. Catalog, search, and Trash readers exclude owned Sessions; they mirror their owner's trash/restore state and cascade on permanent delete. |
| `spawnToolCallId` | text | NULL | Identifies the original tool call when checking whether a requested child belongs to the current branch. |
| `forkedFromSessionId` | text | FK → `agent_session.id` ON DELETE SET NULL | Fork lineage; `NULL` for an ordinary Session and reset to `NULL` when the source is deleted |
| `forkBoundaryMessageId` | text | NULL | Message inside the fork that closes the copied prefix; maintained atomically with lineage and not a cross-table FK |
| `activeNodeId` | text | NULL | Selected leaf of the message tree; the visible transcript and model history are its ancestor chain. Application-owned, like the fork boundary; `NULL` only without messages |

Indexes: `agent_session_agent_id_idx`, `agent_session_last_activity_at_idx` (list ordering is
recency; no `orderKey`).

Migration `0020` backfills family membership and recency. SQLite triggers maintain both when a
Session is inserted, promoted to a root, deleted, or has its activity changed. The grouped catalog
reads indexed root recency directly, while individual Sessions retain their own activity time.

### `agent_session_message`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | text | PK, UUID v7 | Stable identity; transcript follows parent order, including queued inputs promoted to Steer |
| `sessionId` | text | NOT NULL, FK → `agent_session.id` ON DELETE CASCADE | |
| `parentId` | text | NULL, FK → `agent_session_message.id` ON DELETE CASCADE, indexed | Previous message in the tree; `NULL` only for a Session's first question. Migration `0012` chained existing linear transcripts |
| `siblingsGroupId` | integer | NOT NULL DEFAULT `0` | `0` for an ordinary branch; `>0` for the answers of one multi-model question under the same parent |
| `turnId` | text | NULL, indexed | Correlation id shared by a question and every answer to it; nullable per protocol |
| `pos` | integer | NOT NULL DEFAULT `0` | Stable storage order allocated from `agent_session.last_pos` |
| `replyId` | text | NULL | ID of the user message answered by this assistant message |
| `role` | text | NOT NULL, CHECK `user`/`assistant`/`system` | No virtual root: the first question has no parent |
| `data` | text (json) | NOT NULL | Message-owned metadata, including optional translations |
| `status` | text | NOT NULL, CHECK in 6 protocol statuses | `pending` … `interrupted` |
| `stats` | text (json) | NULL | Desktop-aligned `MessageStats`; current executions persist wall-clock, tool-execution, and approval-wait spans in `runtimeTiming`, and the latest positive measured request input in `contextTokens`, which need not be the final request or a post-compaction size |
| `error` | text (json) | NULL | Terminal `AgentErrorView` diagnostics, including cancellation reasons with no inline error part; historical Turn views are not reconstructed from this column |
| `contextCheckpoint` | text (json) | NULL | Versioned opaque Runtime context artifact on settled assistant rows whose turns entered model context. `finalizeAssistantMessage` persists it atomically on `success` rows and on settled non-success rows when explicitly opted in (`persistNonSuccessCheckpoint`). Later capture after background/manual compaction, during quiescence, or before eviction of a current idle working copy can also save a checkpoint on an eligible row. |
| `modelId` | text | NULL, FK → `user_model.id` ON DELETE SET NULL | Model selected when the assistant placeholder was reserved |
| `inferenceSnapshot` | text (json) | NULL | Versioned Agent inference snapshot; raw JSON retained for unknown versions |
| `searchableText` | text | NOT NULL DEFAULT `''` | Visible plain text of `text` parts, written by the store |
| `ftsRowid` | integer | NULL, UNIQUE | Stable FTS5 `content_rowid`, trigger-assigned |
| `createdAt` / `updatedAt` | integer | helper defaults | Physical row timestamps; hard delete via session cascade |

Migration `0026` adds the parent Session reference and the originating tool call ID to
`agent_session`. A child keeps its own ordinary messages and stays out of the public catalog
and search results. Deleting a question or answer leaves the private transcript intact.
Deleting the parent Session cascades to its children and their messages. Pi owns pending
work and supplies stable message IDs when it replays an unfinished call.

Indexes include `(sessionId, createdAt)`, `(sessionId, pos)`, `turnId`, `status` for settlement
recovery, and unique `ftsRowid`. Multiple pending assistant rows represent queued inputs.
Pi's scheduler serializes execution within each working copy. Migration `0004_agent_message_replay`
removed the original partial unique index on unsettled assistants.

Migration `0019` adds `last_pos`, `pos`, and `reply_id`. It backfills positions in tree-depth,
creation-time, and ID order within each Session and derives assistant reply links from the nearest
user ancestor. New message positions are allocated transactionally and survive edits, retries, and
parent changes. Branch selection and history traversal follow the parent tree. The partial index
`agent_session_message_reply_idx` covers linked replies. The partial index
`agent_session_message_pending_reply_idx` covers linked assistants in `pending` or `streaming`,
with the newest reservations first for each question.

FTS mirrors the chat `message` architecture (external-content FTS5 table keyed on
`ftsRowid`, idempotent statements in the schema module, executed via `customSql.ts`) and indexes
`text` parts only. The store writes `searchableText` as the parts' visible plain text, with Markdown
formatting removed and code content kept. Triggers mirror that column into FTS. The assistant's
streamed text enters the index when the message settles. When custom SQL changes, startup
re-derives settled rows whose stored text still contains Markdown markers, including restored
backups indexed by an older trigger.

`reserveSubmission` writes the selected `modelId` and `AgentInferenceSnapshotV1` on the assistant
placeholder in the same transaction as the user/assistant pair. The existing nullable columns from
the Agent Session schema are reused, so this contract requires no table rebuild. The column does
not store the Chat `MessageSnapshot` shape. Reads validate known versions with the Agent-specific
schema, return `null` for old rows, and retain unknown raw JSON behind an `unsupported` projection.
Model deletion may null the foreign key but never rewrites the historical snapshot.

### `agent_session_message_part`

Migration `0003_align_agent_fields` removed the old `data.version` and aligned the original part
fields. It renamed `tool` to `dynamic-tool` with `toolName` and `title`, aligned file
`filename` and `data-error`, and preserved part order, tool states, and result envelopes. It also
renamed the inference column to `inference_snapshot`, consolidated message `usage` into `stats`,
removed the constant local execution target, and aligned the approval default while retaining
saved modes.

Migration `0018` moves the former `data.parts` array into one row per part and removes the array
from `agent_session_message.data`, retaining message metadata. The table uses a global UUID primary
key, an owning message and Session, a unique `(message_id, seq)`, a part type, a JSON payload, and
physical timestamps. The payload keeps the logical `AgentMessagePart.id` used by live events and
transcript readers. That ID can appear in different messages. Reads assemble the protocol's
[`AgentMessagePart`](../../../src/shared/contracts/agent/views.ts) values in `seq` order. The partial
index `agent_session_message_part_approval_requested_idx` added by `0019` covers tool parts with
valid JSON whose state is `awaiting-approval`.

### `agent_session_tool_output`

Migration `0018` also splits eligible tool outputs larger than 32 KiB of UTF-8 JSON into this table.
Each result is keyed by `(message_id, tool_call_id, part_id)`, where `part_id` is the part row's
global ID. `MessagePartBody` enforces single ownership of the full result. It is stored inline
or in the output table with a compact reference in the part payload. The reference binds the
Session, message, storage part, and tool call. Tools whose structured result is required inline
retain that result in the part. Transcript lists can carry the reference and summary, and
`readToolOutput` hydrates the full result on demand. Runtime history and recovery use full parts.

## Store port and adapter

Manual retry adds `reserveRetry`: the Session's last answer and its user row receive a fresh
shared turn id in one transaction, with the same message ids and transcript position. The
transaction re-reads the two trailing rows and rejects anything else, so a message that stopped
being the last one between preparation and reservation cannot be replaced. The assistant is reset
to `pending`, its error and context checkpoint cleared, runtime timing reset, and any retained
tool results saved immediately. Retained part ids are reissued so new Runtime output cannot
collide with them. The transaction increments `runtimeRevision` to invalidate the old Pi copy. Only the replaced answer's own checkpoint is dropped — it is the last message,
so no earlier summary can describe it, and earlier compaction work stays reusable. Invocation
ledger totals remain intact. Preparation must finish before this operation; a rejected preflight
does not clear the old answer. A restarted answer begins with empty parts; a resumed one keeps its
recorded prefix. Retry never creates a Session or inserts another user message.

Editing a user question uses the normal `reserveSubmission` transaction with an explicit
`parentMessageId` equal to the edited question's parent (`null` for a root question). The Host
checks that the edited row is a user message and rejects busy Sessions before preparing the new
submission. Shared reservation inserts the new sibling question and its pending answer or answers,
then selects the new branch. The original question and descendants are untouched. The normal
lane planner preserves native continuation or forks at the chosen parent, with its rebuild fallback;
editing does not create another Session or advance `runtimeRevision`.

This differs from `editMessage`, which edits assistant reply prose in place and has its own
conflict check. Neither operation uses a dedicated edit-reservation method.

The `AgentSessionStore` port reshapes to message-centric operations; the Host owns the Turn
projection:

- *Reserve* inserts the user message and assistant placeholder (shared fresh `turnId`) in one
  `DbService.withWriteTx()` transaction (invariant 2). *Finalize* settles the assistant message —
  status, parts, token counts in `stats`, `stats.runtimeTiming`, turn-level error and an optional validated context
  checkpoint — in one write (invariant 5). Finalization writes `NULL` for the checkpoint on failed,
  cancelled, and interrupted rows unless the caller opts in via `persistNonSuccessCheckpoint` for a
  settled turn that entered model context. Failed turns write the same `AgentErrorView` to the inline part and
  diagnostic column. Cancellation retains its reason only in the column; historical rows without
  a failure snapshot remain valid. Reservation advances
  Session `lastActivityAt` to the assistant placeholder's `createdAt`; normal finalization advances
  it to `stats.runtimeTiming.completedAt`. Message and Session `updatedAt` remain physical row
  modification timestamps.
  Startup reconciliation is administrative recovery and preserves the reservation activity time.
  `deleteSession` explicitly clears surviving forks' source and boundary metadata, advancing their `updatedAt`, before
  clearing the source messages' parent edges and cascading the source delete to its messages.
  Clearing those edges avoids SQLite's recursive-trigger depth limit for long histories.
- Pi observation supplies live messages, including streaming text and tool progress. The Host
  queues a Cherry write when a completed part appears or changes, including for background and
  sibling replies. Each write is scoped to the matching pending or streaming assistant execution.
  It keeps omitted parts and their sequence slots. For example, a tool at `seq = 2` can finish
  before the part at `seq = 1` and still be saved at its original position. The Host serializes
  snapshots per execution and retries failed incremental writes on a later live update. Token
  deltas with unchanged completed parts leave the database idle. Mid-stream writes leave search
  indexing, Session recency, and transcript invalidation to settlement.
- Settlement drains the execution's pending part writes and saves the authoritative full answer.
  The writer matches logical IDs within the message, reusing storage rows, keeping `created_at`
  and preserving `updated_at` for unchanged rows. It also reconciles parts added, changed, or
  omitted by the final answer. Terminal events and transcript invalidation follow the committed
  transaction. Startup, next submission, and backup can retry settlement from a matching native
  turn. When the native turn is missing, reconciliation reads the saved parts from Cherry,
  settles the message as interrupted, adds the interruption error, and indexes recovered text.
  Deferred tool output stays available through `readToolOutput`. Administrative recovery keeps
  the reservation activity time.
  At startup only, a reservation whose stored parts or native terminal projection fails schema
  validation is logged as `ai.reconcile / invalid_reservation` and left unchanged while other
  reservations recover. Ordinary Session commands and backup reconciliation remain strict;
  cancellation, database and other non-validation failures still abort startup.
  Native results are resolved before promoted input parents are repaired as a batch. If a native
  read or that repair fails validation, startup skips settlement for the affected Session rather
  than exposing a partially repaired chain; other Sessions still recover. Output validation after
  the parent repair continues to isolate individual reservations.
  Startup observation is a separate validation boundary: when an unfinished copy cannot be
  observed, the Host isolates its entire Session for that runtime generation. It releases any
  sibling observations, leaves that Session's Cherry reservations and parent links unchanged,
  and rejects new submissions and model/tool execution through the existing execution-owner
  ports. Healthy Sessions still recover and accept work. Pi scheduling remains global and may
  record internal failure outcomes; isolation is not a per-conversation scheduler pause or a
  compatibility migration. Backups and runtime-cache clearing remain strict. A fresh runtime
  generation retries the original data; ordinary refresh does not repeat the same failed attach.
  The affected Session reports `SESSION_RECOVERY_FAILED` with translated new-conversation and
  diagnostic guidance. Non-validation observation errors and startup cancellation remain fatal.
- History readers walk `parentId` upward from a leaf with a recursive query: transcript pages, model
  history, checkpoints, Skill and workflow receipts, and fork copies all read the selected branch.
  Reservation places the question below the selected leaf and selects its first answer; a
  multi-model question reserves every answer in one new sibling group. Regeneration, including
  answering with another model, reserves a sibling answer to the same question. Editing a settled
  question reserves a sibling question under its parent plus its requested answers, and selects
  the first answer;
  the edited row and its answers stay in the tree. Selecting a message
  keeps the leaf when the message is already on the selected branch, otherwise it selects the
  newest leaf below it, as Desktop's branch navigation does. Transcript pages attach `siblings`
  wherever the branch passes a parent with several children. A search result is selected once when
  its conversation opens; a window read around a message that has since left the selected branch
  reads around its nearest ancestor still on it.
- `forkSession` inserts the new Session and every copied message in one `withWriteTx` transaction.
  It copies `isNameManuallyEdited` from the source, takes `name` from the caller
  or else from the source, sets
  `forkedFromSessionId`, records the reissued copied anchor as `forkBoundaryMessageId`, and copies
  `lastActivityAt` from the source assistant's `stats.runtimeTiming.completedAt` at the inclusive
  fork point, falling back to the anchor's `createdAt` when it has no completed runtime. Creating
  the fork is an administrative row mutation, not conversation
  activity, so it does not move the fork to "now" in the recency list. Startup recovery preserves
  the original reservation activity because it is not new conversation activity. Copied rows keep
  `createdAt`, `role`, `data`, `status`, `stats`, `error`,
  `modelId`, and `inferenceSnapshot` verbatim; only the anchor's ancestor chain is copied, as one
  straight branch with sibling groups reset; `turnId` is reissued through a per-fork map so pairing
  survives without colliding across Sessions; `contextCheckpoint` is forced to `NULL` because a
  checkpoint anchors to a turn that no longer exists. Keeping `createdAt` deliberately breaks the
  "never set timestamps by hand" rule: copies retain the original history times rather than
  appearing newly created. Transcript order follows the source parent chain, including steered
  inputs whose execution order differs from reservation time; the copied rows reconnect that chain
  with their reissued IDs.
  `searchableText` is copied; `ftsRowid` is left to the insert trigger, which is race-free because
  the whole copy runs inside the serialized write transaction. Copies are inserted in chunked
  multi-row statements with ids generated in transcript order.
  The boundary is Session metadata rather than a synthetic Message, so it does not enter FTS,
  transcript pagination counts, Runtime history, or recursive fork copies.
- A turn is a question with all of its answers. Deleting one moves the questions below its answers
  to the turn's own parent before the rows go (so the FK cascade removes nothing else), and a
  selected leaf inside the deleted rows moves to the newest surviving leaf below that parent.
- Deleting a turn increments `runtimeRevision` and clears, in the same transaction, every checkpoint in that Session whose anchor
  does not sit strictly before the deleted turn — including anchors the deletion itself orphans.
  A summary covers everything up to its anchor, and its text is opaque to the store, so a
  checkpoint that may have absorbed the deleted content cannot be replayed without putting that
  content back in front of the model. The cost is a full replay, and usually a fresh compaction,
  on the next turn. The Session's own `forkBoundaryMessageId` is cleared when it names a deleted
  row, and `lastActivityAt` is recomputed as the maximum surviving message activity: an assistant's
  `stats.runtimeTiming.completedAt` when present, otherwise the message's `createdAt`. Parallel
  answers may finish out of creation order, so deleting an older turn retains their latest
  completion; deleting the latest activity allows recency to rewind. The FTS delete trigger keeps
  the index consistent with no extra work; `ai_usage_record` rows are a separate ledger and
  deliberately survive.
- The latest settled assistant row with a non-null checkpoint on the selected branch is the replay
  candidate. Retry preparation excludes the answer being replaced, and retry reservation clears
  that row's own checkpoint. The Host validates
  schema version, anchor membership, and the 1 MiB payload ceiling. Invalid, incompatible,
  oversized, or orphaned candidates are classified in logs and ignored; execution receives full
  history instead. The store resolves anchor membership and loads rows after the anchor directly;
  it also returns a lightweight full-transcript file-reference index, so the Host does
  not materialize the complete transcript merely to discard its checkpoint-covered prefix.
- Turn reads and live-status transitions leave the store: the Host holds the active turn's live
  state (`running`/`awaiting-approval`/`cancelling`) in memory and synthesizes `AgentTurnView`
  from it plus the assistant message row. Terminal statuses derive from the message row alone,
  so transcript-history turns need no extra reads.
- Every unsettled assistant row is a durable settlement receipt. The Host compares its message and
  turn identity with Pi before accepting another input, at startup, and before backup. A failed
  settlement cannot be skipped by a later cursor advance. Deleted owners and obsolete revisions
  are retired, never reconstructed from Pi. Finalization rejects a mismatched retry turn id.
- Approvals stay in Host/adapter memory, cleared on destroy — live-process state by design (see
  Decisions), not a missing table.
- Row ↔ view mapping converts epoch millis to ISO strings and validates `data` against the
  protocol schema on read paths that leave the store.

The store suite runs against that migrated database. The Agent Protocol, including `AgentTurnView`, its events, and its invariants, remains
independent of the Host-private storage boundary.
