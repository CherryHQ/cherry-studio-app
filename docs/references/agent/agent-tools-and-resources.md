# Agent Tools And Controlled Resources

> Status: as-built. Mobile Agent execution is device-local only.

The system catalog ships device calendar and reminders, iOS HealthKit reads, location, web search and fetch, image
generation, `download_file`, plain HTTP requests, Agent management, `ask_user_question`, `write_file`, `edit_file`, `read_file`,
`create_document`, `create_workbook`, `create_presentation`, and
the JavaScript capability `run_js`, all using the settled `ToolRef` and `{ value, artifacts }`
contracts. For each turn the
Host resolves that catalog against model tool support, platform, OS permission and app
configuration, then combines it with globally connected plugins and the Agent's persisted executable
remote MCP bindings. Built-in tools, including Health and Reminders, follow the user's conversation
task without per-Agent editor switches. System permission, service configuration, approval and
managed-resource gates still apply. The file tools, Office tools and `run_js`
belong to every turn on a client that can execute them, and `ask_user_question` to every turn unless the Agent uses automatic approval. An
enabled tool is offered automatically when its remaining gates pass — the model decides from the
request whether to call it.
Office generation, structural reads, integrity checks and bounded editing use the native QuickJS compute sandbox.
Desktop Office fidelity remains a separate acceptance concern. See [Office Tools Design](./office-tools-design.md)
and the [Office service](../../../src/backend/services/office/README.md). Sections that a shipped
tool still diverges from carry an **As-built** note.

This document defines how Cherry Mobile exposes application capabilities to Pi. Pi remains the
sole conversation engine and owns the model → tool → result loop. Application services own every
side effect, credential, system permission, managed file, and provider-specific capability.

## Dependency Rule

```text
Mobile Agent Host
    ├─ resolves the shared system capability catalog
    ├─ resolves globally connected plugins and Agent-specific remote MCP bindings
    ├─ creates a Host-owned turn resource ledger
    └─ builds an immutable RuntimeTool[] snapshot
            ↓
        Pi Runtime
            ↓ RuntimeTool.execute()
    application capability adapter
            ├─ Streamable HTTP MCP
            ├─ device capabilities
            ├─ web search and fetch
            ├─ image generation → AiService / @cherrystudio/ai-core / AI SDK
            └─ managed-file write
```

Pi never imports `AiService`, AI SDK, Expo modules, SQLite services, or MCP persistence. A
capability adapter closes over the narrow application service it needs and is exposed to Pi only as
a [`RuntimeTool`](./agent-runtime.md#tools). AI SDK and `@cherrystudio/ai-core` are model-capability
implementations behind those adapters; they never become a second conversation Runtime.

## Tool Catalog And Bindings

The application owns two different representations:

- A durable **tool binding** says which remote MCP source an Agent may use and its approval policy.
- A turn-local **Runtime tool** contains the provider-safe name, description, JSON Schema, approval
  mode, and execution callback Pi can use for one immutable turn.

Every executable tool also has an application-stable identity:

```ts
type ToolRef =
  | { source: 'builtin'; capabilityId: string }
  | { source: 'mcp'; serverId: string; rawToolName: string }
```

`ToolRef` is the approval and audit identity, and the persistence identity for MCP. The
provider-safe function name is a turn-local execution alias derived deterministically from the
stable ref; server display names and generated aliases are never authority. Alias generation
includes the source namespace and a stable digest, rejects collisions within the snapshot, and
never falls back to display-name matching. The Host snapshots a display name separately so
historical UI remains understandable after configuration changes.

Every system capability has a stable `ToolRef` whose `capabilityId` doubles as its provider alias,
which is unambiguous because the catalog is Cherry-owned and collision-free.
`src/shared/data/builtInTools/catalog/index.ts` is the single catalog consumed by the Host. Its descriptors
own platform, permission, application-configuration, base approval and auto-approval eligibility.
The Agent editor cannot change the base policies; its approval preference only changes whether
effective `ask` calls show an interactive prompt. `generate_image` is never
auto-approval eligible: tool availability is not consent to spend provider quota. Personal-health
reads are also ineligible: each call requires explicit consent to share health data with AI.
Public HealthKit type discovery contains no personal data and can run automatically.

`web_search` and `web_fetch` additionally require a selected default web search provider. Fresh
installations select hosted Exa MCP for search and Jina Reader for page reading; neither default
requires a user API key.
Calls use only the configured provider. A failed lookup stops its service for the turn and keeps
successful content and failure details. The other tool can continue when its authorized service is
known to be independent and the failure is specific to the first service. See [Web Search](../web-search.md) for the request and partial-result policy.
`generate_image` additionally requires a configured drawing model. An OS permission scope
that can still be requested keeps a device tool available as `ask`; execution prompts after
in-app approval, including after a denial when the OS allows another request. Permanently denied,
unavailable, or unreadable permission states remove dependent tools for the turn.
The inference snapshot records the tools that entered the immutable turn. Discovering a tool
does not itself request OS permission.

The logical binding model is:

```ts
type AgentToolBinding = {
  agentId: string
  source: 'mcp'
  serverId: string
  rawToolName?: string
  enabled: boolean
  approval: 'auto' | 'ask' | 'deny'
}

type AgentToolApprovalMode = 'default' | 'auto'
```

`default` preserves every Runtime tool's resolved `auto` / `ask` / `deny` policy. `auto` promotes
only effective `ask` tools to `auto`; existing `auto` and hard `deny` policies remain unchanged.
This preference lives on the Mobile Agent rather than on an execution target and applies from the
next turn.

Connected plugins are system-wide: permitted tools and their bundled guides are available to every
Agent, independent of legacy plugin bindings or composer mentions. A mention adds message intent.

Custom remote MCP bindings retain their per-Agent isolation. The editor shows only enabled bindings;
Add MCP opens a separate picker of enabled, supported servers. Server connection management remains
on the plugin page. Disabled bindings and per-tool rules are not implicitly enabled by discovery.

All retired built-in capability deny-list entries, including Health and Reminders, are ignored
when reading old Agents. Historical Agent tool results omit these switches on read without
rewriting their stored payloads.

For remote MCP, omitting `rawToolName` defines the server default and enables discovery subject to the
server-level disabled-tool list; a specific `(serverId, rawToolName)` binding overrides that
default. There is at most one MCP server default per `(agentId, serverId)` and one specific binding
per `(agentId, serverId, rawToolName)`. A deleted server or tool leaves a disabled/dangling binding
for explicit user repair; it never retargets by display name.

The physical SQLite shape and typed Data API are implemented in `agent_tool_binding` and accept
only MCP bindings. MCP server ids intentionally have no foreign key: deleting a server disables its
rows without erasing their stable identity, display snapshot, or approval. Upsert and replace preserve
the row id for a stable identity, reject duplicates atomically, and cannot create authorization for
a missing server unless that exact dangling identity already exists. Bindings belong to Cherry
persistence, the Host resolves them, and Pi must never read them directly.

The data resolver chooses a specific tool row before its server default, then combines that policy
with the current stored Server state and caller-supplied discovery fact. It reports `unbound`,
`binding-disabled`, `server-unavailable`, or `tool-unavailable` instead of silently falling back.
A temporarily undiscovered tool keeps its stored `enabled` value; only its effective result is
unavailable. This resolver returns configuration facts only and does not create or inject a Runtime
tool.

## Snapshot Resolution

Before admitting a turn, the Host resolves tools in this order:

1. Create the turn resource ledger from controlled current-input and transcript managed-file facts.
2. Project only system capabilities implemented and available on the current mobile platform.
3. Resolve executable descriptors for globally connected plugins and the current Agent's enabled
   remote MCP bindings, then select plugin guide sections whose tool prerequisites are available.
4. Apply system permission state, model tool-calling support, and application policy.
5. Apply the Agent approval preference to the combined system and MCP catalog (`ask → auto` only in
   automatic mode; `deny` remains denied).
6. Freeze stable refs, provider-safe aliases, callbacks, and effective approval modes into `RuntimeTool[]` for
   the turn.

Configuration changes affect the next turn. Permission and resource checks that can change outside
Cherry are repeated inside `execute()` immediately before the side effect. A missing tool, revoked
permission, deleted file, or disconnected server fails closed; the callback never performs a
fallback action with broader access.

Step 4 does not wait on the network for a server that has already been listed. The MCP runtime
reuses each server's last complete `tools/list` result, kept in memory for the current connection
configuration and in a per-server file under the app cache directory, until that server is
invalidated by an endpoint, header, or grant change, a disable, a delete, or a plugin connect or
disconnect. Plugin connection validation collects the full tool catalog before saving the grant;
after the save, the runtime caches those definitions under the new grant without a second network
discovery. A send arriving during that local cache handoff waits for it through the existing turn
preparation path. The temporary validation client is closed; actual tool calls still use a
grant-bound client and its live routing checks.

There is no timed refresh: a catalog is only worth refreshing when a turn is about to use it. A
remote catalog carries a freshness window, the server's `ttlMs` bounded to between five minutes and
one hour, or five minutes when the server supplies none. A turn that finds the window elapsed still
receives the cached catalog at once and, while the app is in the foreground, starts a background
refresh for the next turn.
A tools-list notification and a call the server rejects as unknown or invalid refresh the same way.
Bundled plugin catalogs do not age; their grant changes invalidate them. Nothing refreshes on a
timer or on return to the foreground, and an elapsed window never delays a call. Modern
subscriptions close in the background and reopen in the foreground. A fresh connection lists tools
before its first call, and settings screens read live. A catalog with partial-discovery warnings
is served immediately and never written to disk. Both partial and failed discoveries back off before a send can trigger another attempt;
partial catalogs refresh in the background after that delay. Consecutive failures start at 30
seconds and double to a five-minute ceiling, resetting only after complete discovery. Settings
screens may still probe the server. The file stores a
fingerprint of the connection configuration rather than its headers. Because the frozen tool is
pinned to the catalog rather than to a live connection, it may execute over a reconnected client for
the same configuration; execution still rereads the stored server row, and a tool absent from the
live listing fails closed.

The snapshot contains the real executable callbacks. Pi cannot execute arbitrary application
functions: every target must still exist in the current authorized catalog.

MCP capabilities and built-in tools marked `deferred` (workspace search/folder creation, file-library
search/read/management, Skill creation/installation/adaptation/inventory, Office operations, Health,
Reminders, Calendar, Location, SSH, desktop dispatch, HTTP requests, file downloads, image
generation, and Agent/MCP management) register as upstream `deferred` tools. Web search/fetch, `ask_user_question` and
`load_workflow` stay direct when available. For ordinary standard-mode text turns without a
workspace, files, a selected Skill or a loaded workflow, file operations, bound Skill file readers
and JavaScript execution are discoverable on demand. Attachments, active resource contexts,
delegation and explicit priming retain the normal catalog. This choice uses turn metadata and
never matches words in the request. Pi renders detailed resource guidance when the corresponding
tool is present on the model's current request. The system prompt lists deferred names, including
the provider's `codemode` name for JavaScript.

When browsing is allowed, `browser_open` is available directly to the model. In default mode the first open asks
to browse the site for this turn, including visible text from signed-in pages. Automatic approval
allows that open without asking. The app profile retains website data across chats. Only a live
browser task that has returned a page at an origin can authorize further opens in the same Session
and turn at that origin. Opening another origin requires its own approval in default mode. The
runtime checks access before prompting and again at execution, blocking a fifth tab before
prompting. Each tab remains bound to its own approved origin. Stopping ends access for the turn.
Finishing the turn closes the tabs, and restoring a transcript cannot grant access.

The opening call can include an initial scroll and transfer of control. A successful open offers
`browser_use` for further actions. A failed open, a denial or page content cannot offer it.
Use `next="login"` for an explicit sign-in request even before the page displays a password field.
After the user returns, the agent reads the newly shared view and can continue the requested work.
Handback alone never establishes that sign-in succeeded. Ordinary `next="handover"` still prioritizes
answering from the user's chosen view. Neither path replays an interrupted action.

The model supplies structured commands. The app owns the WebView scripts. A visible snapshot
groups card text with numbered targets, lists permitted actions and reports truncation. `read` can
focus on a referenced region, `find` filters visible content, and `wait` observes text appearing or
disappearing. The runtime validates each targeted action against the last offered revision. The
page checks the original node, destination, visibility and control state again before execution.
Switching tabs, taking control, or replacing a document invalidates old targets.

For simple same-origin GET searches, `search` builds a URL from the supplied query alone. It can
also activate a dynamic search field with Enter or notify a client-side search form. `fill`
only enters public search text so the agent can inspect suggestions or click a search button.
Same-origin links, result cards and browsing controls receive the site's click event. These
programmatic events cannot satisfy a site that requires a trusted user gesture. Neither entering
text nor dispatching an event proves that a search succeeded.

If a target moves, becomes disabled or is briefly covered, the runtime waits a bounded time
before dispatch. A replaced node or changed destination requires a fresh read. Cross-origin HTTPS
links report `reason: "cross_origin"` rather than `click`; when an `href` is listed, the model can
open it via `browser_open` or read public text via `web_fetch`. An unavailable
action returns its reason and any offered alternatives while the agent keeps control. Only an
explicit handover or a sensitive screen pauses for user control. A scroll can target the window
(omitting `ref` and `revision`) or a listed scroll region. Text waits check the requested condition independently of unrelated
progress indicators. The runtime observes each result with bounded reads. A new revision
alone does not prove a change. Explicit reads include the entire requested view even if a previous
observation suppressed duplicate text. Browser tools are model-only and execute sequentially.
`browser_capture` requires a separate in-app approval for
each screenshot, even in automatic mode. Read again before targeting elements after capture.

The pending reply for the active Session and turn shows the live native tab. Opening the preview
moves that tab to the panel. During manual control the transcript hides the page, and closing the
panel does not hand it back. A settled browser call counts in the process group. Its row displays
only translated action and outcome labels, without raw inputs, page contents or screenshots.
Rendering the preview or a saved receipt never requests a screenshot or restores a tab.

Upstream `tool_search`
ranks names, descriptions and parameter metadata with BM25, then loads matching real tools for the next model
request through `control.addTools`. The default result limit is eight; the query must be nonempty.
Loaded tools remain available in that Pi conversation, including after compaction, so the prompt
asks for exact names with `limit` equal to their count. Cherry patches the search so Chinese service
and capability names can be searched and exact deferred names load before ranked matches; plain
BM25 otherwise ranks a shorter tool that mentions the name, such as `agent_get` for `agent_list`.

Cherry no longer maintains empty-query browsing, coverage counters, distinct-term ranking tiers,
`tool_describe`, a per-turn inspected-name ledger, or the `tool_call` dispatch/correction wrapper.
Pi owns schema validation and tool exposure. Every direct or nested capability call still resolves
its stable ref through the Host, checks current policy, requests approval when required, admits
verified artifacts, and participates in the turn's budget and failure-group policy. Historical
`tool_call` entries remain readable; reconstructed history uses real provider aliases.

`tool_search` is a model-only meta tool. Code Mode uses upstream `searchTools`, `describeTool`, and
`describeNamespace` against the callable catalog. Tool visibility does not grant execution: upstream
`callers` independently controls model and script access. Application callbacks provide structured
`{ value, artifacts }` to scripts while retaining their model output and display details separately.
For MCP calls, `value.content` contains the bounded model-visible content, including serialized
structured output and managed image references. UI-only metadata never enters this script channel.
Cherry sets Code Mode's declaration `inlineBudget` to 0. Direct tools already carry their complete
schemas, and any inlined declaration would repeat one of them, so scripts inspect signatures through
the discovery helpers.
The initial prompt retains plugin capability overviews, critical constraints, and shared operation
rules. Complete plugin guides enter trusted system context through read-only `load_workflow`, and a
connection's tools are refused before approval until its guide is present. Loading ends its tool
round; dependent actions are planned only after the next request supplies the complete instructions.
Loaded guides remain for later turns of the Session. Questions and workflow loading need no discovery round.
Skill routing metadata retains the existing catalog budget.

Before every continuation of the model loop, Pi recalculates the complete live context including
the assistant tool request and every tool result. If the next request cannot retain the output and
safety reserves, the Runtime stops with `context_window_exceeded` before contacting the provider.

MCP tools with effective `deny` policy are absent from discovery. The Host still materializes and
freezes the complete executable MCP catalog before the Runtime starts. The inference snapshot
records that real catalog, not Pi's meta catalog tools. Deferred tool discovery reduces model
tool schema and provider tool-count pressure, but does not make MCP discovery or transport lazy.
Configuration changes therefore still affect the next turn only.

Mobile exposes no shell, device working directory, dynamic extension loader, or unrestricted filesystem.
Code Mode can call only the authorized application tools; scripts have no direct network, device,
or filesystem access.

## Delegated Subagent Capabilities

Subagents run through the same Host turn-preparation pipeline under an explicit delegated scope rather
than inheriting the full main-conversation catalog:

- **Main-conversation exclusions (`delegatable: false`)**: app and Agent configuration (`agent_*`,
  `mcp_*`, `list_installed_skills`), Skill-library mutations (`create_skill`, `find_skills`,
  `install_skill`, `adapt_skill`), structural global file-library writes and file-processing scope
  grants (`library_authorize_file`, `library_create_folder`, `library_move_item`,
  `library_rename_item`, `library_trash_item`, `library_restore_item`), SSH
  (`ssh_*`), desktop dispatch (`desktop_*`), direct user questions (`ask_user_question`),
  recursive subagent orchestration, and the interactive UI card prompt (`openui-lang`) are omitted
  on both normal execution and crash recovery.
- **Read-only delegation (`read_only: true`)**: keeps only `effect: 'read'` capabilities, bound
  Skill readers, `load_workflow` for plugins with surviving read tools, and pure-compute `run_js`
  (managed binary output writes and automatic MCP result file-library writes are suppressed).
- **Explicit context transfer & priming**: fresh subagents (`fork: false`) may receive parent-
  authorized `file_entry_ids` (validated against the parent's turn resource ledger or workspace
  before child session creation, with a minimal `## Shared Files` metadata manifest surfaced in the
  child prompt) and up to eight deferred tool names via `tools` (including MCP tools) to expose
  eagerly on round one after all policy filters run.
- **Inherited history (`fork: true`)**: inherits the parent branch's latest valid compaction
  checkpoint, post-checkpoint history, referenced file grants (retained even after the child creates
  its own compaction checkpoint), and the parent's point-in-time active Skill receipts and loaded
  plugin workflow guides (including loads completed earlier in the same parent turn).
- **Private session isolation & fail-closed continuation**: public chat submission, edit, retry,
  fork, and turn-deletion endpoints refuse private subagent sessions; continuations restore the
  canonical host-validated delegation record persisted in the settled `subagent` receipt and fail
  closed if it cannot be verified.
- **Approval identity**: external write or consent approvals triggered by a subagent surface in the
  main chat dock (with task subtitle and exact aggregate pending approval count across waiting
  subagents) and background reply notification labeled with the originating subagent's task
  description across suspend and resume.

## Controlled File Ledger

Mobile uses logical workspace paths over managed storage. Every version has a
[`file_entry`](../data/file-model.md) id; paths resolve through the Session's selected library folder
to its current version. Raw `file://`, `content://`, sandbox, and provider URIs are import sources,
never authority. Absolute paths, backslashes, URI schemes, and traversal above the workspace fail.

The Host creates `TurnResourceLedger` and captures `workspaceFolderId` before freezing the catalog.
`read_file` and `edit_file` may use conversation references or live workspace membership. Listing,
name search, and subfolder creation use `list_workspace`, `find_workspace_files`, and
`create_workspace_folder`. Writes remain in the captured workspace; the commit transaction checks
live destination ancestry. Without a workspace, new outputs use the library root.

Audio attachments are managed references with no audio bytes in the initial model input.
`transcribe_audio` accepts an authorized recording up to 100 MiB and two hours. The selected
engine owns recognition. SenseVoice and the on-device system engine run locally. The system
engine uses platform speech permissions, including Android's `RECORD_AUDIO` for file input.
Selecting DeepSeek sends audio windows to its cloud service. The tool describes the active route.
The voice runtime publishes a separate plain-text file, or a draft SRT with `subtitles: true`.
Each nonempty cue spans the corresponding recognition window of up to 30 seconds. Times are
relative to the input clip. Cancellation discards partial work.
See [Voice Input And Speech](../voice.md#audio-file-transcription).

The `fileLibrary` capability adds library search/read/authorization and management tools, enabled by
default through the Agent's deny-list model. They follow the shared approval rule: reads
(`library_search_files`, `library_read_file`, `library_list_folders`, `library_list_trash`) are
`auto`, while folder creation, move, rename, trash, and restore are `ask` (auto-approval eligible).
`library_authorize_file` is `ask`, `autoApprovalEligible: false`, `delegatable: false`, and
`effect: 'read'`: it requires returning to the app for approval (background notifications do not
offer quick-approve actions, matching Health, SSH, and Browser consent prompts), shows the exact
`name` and local-processing scope in the approval card and expanded details, and puts `name` first
in the collapsed dock strip. After explicit user approval of exact `fileId`,
`fileEntryId`, `revision`, and `name` from `library_search_files`, it records a request-local grant
preserved across in-turn approval refreshes for local file-processing tools
(`WorkspaceFileAccess.resolveOperationRead`) with live re-verification against logical file, active
folder ancestry, and revision before and after reads, revoking the grant on drift or unavailability.
A successful `library_read_file` likewise keeps its separate request-local edit grant across
in-turn approval refreshes to edit that source into a workspace copy while leaving the source
unchanged; neither `library_read_file` nor `library_authorize_file` grants the other's scope or
widens `read_file`, `file_history`, `restore_version`, Office tools, SSH, or desktop dispatch.

Library search/read and the seven management tools are deferred, alongside managed-file and workspace
tools. The initial Tools On Demand section names them for `tool_search`; a loaded
`library_search_files` also names the management tools.
Both file readers carry their own complete parser, pagination and image-delivery instructions,
composed from the same definition; `library_read_file` does not require loading `read_file` first.
`library_list_folders` searches active folder names or lists direct children, returning stable ids
and parent ids with bounded pagination. `library_search_files` returns both the logical `fileId`
and its `folderId`, alongside the current version's `fileEntryId`. Names may be ambiguous: move,
rename, and trash tools accept exact logical file or folder ids, never arbitrary paths or version ids.
`library_create_folder` creates one folder without requiring a Session workspace. It accepts a
safe name and an exact parent id, or `null` (also the default) for the library root. The existing
transaction validates the live parent, rejects duplicate names, observes cancellation and
notifies folder subscribers. The result returns the saved id, parent id and name. It does not
associate the folder with the conversation; workspace association remains a separate user action.
`library_move_item` moves a file with its versions or a folder subtree, and `library_rename_item`
changes only its display name. The existing library service owns cycle prevention, active
destinations, collision rules, transactions, and cache invalidation. Move results report any
collision suffix selected by that service.

`library_trash_item` moves a file with all versions or an active folder subtree into the existing
30-day trash. `library_list_trash` pages recoverable files and folders; `library_restore_item`
restores one group by its exact `kind` and `id`. Both use the host-owned `TrashRuntime`, the same
owner as the library screen, which notifies file subscribers after commit. These tools work without
a selected workspace. Mutations recheck turn cancellation when their write transaction starts and
before it commits; cancellation rolls back the whole change. The Agent cannot permanently purge
items or empty the trash.

`generate_image` still scopes input images to conversation references; outputs use the
workspace, as do direct image generation and managed MCP result files. Code Mode calls these same
authorized tools and has no filesystem of its own.

The ledger also records which entries this turn produced: its **drafts**. Every grant that arrives
during the turn is a draft, because only tool artifacts are granted after the ledger is frozen.
`edit_file` consults that set to decide between rewriting a draft in place and saving a new version
(see Managed File Write And Edit).

For Version 1, the Host derives the initial ledger grants from:

- managed files attached to the current user input;
- valid managed-file refs already visible in the Session transcript (the read callback still
  revalidates that the entry remains available); and
- files created by earlier tools in the same active turn.

History grants follow the selected branch. A native history fork replaces the source copy's
resource grants with the selected prefix and current input's grants, just as a rebuild from Cherry
does. Files introduced after the fork point do not carry over; workspace access remains independent.

The Host creates a `TurnResourceLedger` containing explicit readable and derivable `fileEntryId`
sets. Its initial grants are frozen from input and transcript facts. During the turn it may grow only
when an application capability successfully imports a new file and the Host-owned wrapper validates
and records that id before the callback resolves. The tool catalog and approval policy remain
immutable; only this ledger grows monotonically.

An MCP payload or model-produced string never joins the ledger merely because it looks like a
`cherry://file/` ref. An MCP result is ordinary remote data unless a separate Cherry importer
validates its bytes, creates a managed entry, and records the new id. The ledger never grants access
to the whole file library or app sandbox. Independently, `edit_file` validates a supplied UUID
against active managed storage because its explicit policy treats knowledge of an id as authority.

## On-demand file processing

On a Standard, non-delegated turn, `load_workflow` can load `builtin:files` for multi-file tasks.
The Session records the workflow ID. An explicit load supplies the full guide and examples for
the current turn. Later eligible turns restore its current rules alongside offered file tools,
including tools discovered mid-turn. Reloading replaces that section with the complete guide. Tool
discovery, workspace access and user approvals remain independent of the guide. A script has only
the capabilities offered in its turn. Finish a creation round before reading its new artifacts.

The file operations resolve managed IDs against the current conversation, live workspace, or
explicit turn-local `library_authorize_file` grants (`WorkspaceFileAccess.resolveOperationRead`),
serialize expensive jobs, check source revisions and return bounded results. `file_history` and
`restore_version` stay strictly on `WorkspaceFileAccess.resolveRead` (conversation references and
workspace membership only). Out-of-scope calls return a non-retryable `file_not_in_scope` error
instead of a generic failure. Version history and ZIP directory listings share a separate slot.
Previews, searches and restores still wait for processing. A published output has its own library
entry. An interrupted temporary output has no usable file ID.

| User operation | Tools and limits |
| --- | --- |
| Find events in large logs | `scan_text` reads UTF-8 in 128 KiB blocks with a 1 MiB per-line limit. Literal queries count through the requested range. Suffix reads return relative lines and absolute byte offsets. Sparse line indexes are in-memory hints scoped to an entry revision. |
| Inspect a ZIP | `read_archive` lists, searches or previews selected members. Follow `nextOffset` and report skips. `extract_archive` verifies an exact member before publishing it. No archive path becomes a device path. |
| Rank or reconcile rows | `query_data` filters and aggregates CSV, TSV, JSONL, JSON arrays up to 5 MiB, and XLSX or standalone SQLite up to 20 MiB. Use `create_workbook` for a report. Workbooks use cached values. Imported databases use isolated query-only connections. |
| Compare versions | `diff_files` compares UTF-8 text up to 5 MiB per file. `compare_documents` compares extracted text, excluding layout and signatures. `compare_workbooks` requires unique keys. `file_history` and `restore_version` require individual approval. Restoration checks the expected current version and appends a copy. |
| Prepare PDFs | `process_pdf` combines or reorders pages, converts images, renders pages, extracts direct embedded images or compresses a flattened copy. An unmet byte target returns an error. `read_pdf_page` runs local OCR. Verify delimiter-based table candidates against the page. |
| Prepare media | `process_image` takes a frame or transforms images. Crop coordinates refer to each resized input and masks to the final canvas. `process_media` joins audio or video clips into a 16 kHz mono WAV of up to two hours. Split long inputs before transcription to respect its byte limit. |

PDF and media operations require matching native modules. Older clients omit unavailable tools from
discovery. When a model needs a tool result, the selected excerpts or aggregates can leave the device.

## Tool Results And Artifacts

Every callback returns the typed `RuntimeToolResult` defined by
[Agent Runtime](./agent-runtime.md#tools). Remote MCP JSON is always wrapped as its `value`; it is
never shape-matched as a Cherry result envelope. Only an application capability may return managed
artifacts, and it does so after creating and validating each entry and granting it through the turn
ledger.

Cherry-persisted tool details never contain absolute device paths or image base64 payloads.
Explicit image reads carry pixels only in Pi’s model output, not in those details. Ordinary tools
project their typed outer envelope to the model, so an application artifact's bounded managed ref
remains available for a follow-up tool call. MCP results instead carry an explicit bounded
`modelContent` projection: text excludes `_meta` recursively and user-only content; supported images
reference managed files. Structured content that a text block already serializes is sent once. Text
over the 64K-character budget is cut with both sizes stated, and the whole text is retained as a
managed text artifact the model can page through with `read_file`. The MCP importer alone can
create artifacts from bounded image, audio, and embedded binary content; their managed refs follow
the model content so a follow-up call can read them. Remote JSON never becomes an artifact merely
by resembling one. Temporary `modelImages` bytes reach image-capable models but
are removed from canonical results. Older MCP history uses the same metadata-stripping projection.
Each artifact is also projected into a Runtime file part; the Host persists it as an
Agent Protocol file part with `purpose: 'artifact'` so the transcript retains its reference and
display metadata. Artifact file parts are not implicit later model attachments. An MCP result
may explicitly retain an image in `modelContent`; the Host re-resolves that managed artifact for
image-capable models, with a text fallback if it is missing or unsupported. If the managed entry still exists, a user may explicitly attach it again or the model may
read it through a controlled tool; otherwise the reference remains visible as unavailable.

`write_file` and `edit_file` return the saved version and its revision under `value`. A new entry
also appears under `artifacts` as `created` for a write or `derived` for an edit. Updating this
turn's draft keeps the existing file part and returns no additional artifact. See
[Managed File Write And Edit](#managed-file-write-and-edit) for the save effects.
`read_file` returns a line or code-point window under `value` and never an artifact. `generate_image` returns `{ id, name }` refs under `value` and
each imported image under `artifacts`; each image is named after its prompt (`readableFilename`),
never after an id. Pi projects those artifacts as `purpose: 'artifact'` file parts, and the Host
persists both the result envelope and the file parts. `download_file` follows the same projection
with an imported file. Device capabilities, `web_search` and `web_fetch` return portable JSON.

If a capability delegates work to `JobRuntime`, its Runtime tool still waits for a terminal result
or cancellation during Version 1. A route unmount does not cancel it, but process death interrupts
the Agent turn. Background tool continuation and later turn reattachment require a separate
protocol design and are not implied by the durable job ledger; that design must use the
OS-sanctioned continuation mechanisms described in
[Job Runtime](../job-runtime.md#current-boundaries).

## Capability Rules

### Web Search And Fetch

The Host's web guidance targets one search round and, when source text is needed, one page-read
round for ordinary lookups. Independent queries and page reads should run together. Further
research must address a material evidence gap or an explicit request for broader research; the
model should otherwise answer from the available sources and state limitations. Citation ids resolve
within the message that collected them. Sourced follow-ups read relevant known URLs again to obtain
ids for the current turn; they do not reuse earlier turns' citation ids. This is model guidance, not
a separate hard execution limit.

The turn-local web tools reuse identical pending and completed requests, including citation ids.
Search keys normalize whitespace; page reads cache each URL independently, including across
overlapping batches, and reset with the next turn's catalog. A partially successful batch keeps its
successful pages alongside all failed inputs and applies the same service failure policy. Combining cached
pages still applies the shared page and batch content limits. Failed requests are cached without
retry; cancellation still propagates without becoming a cached failure.

### Streamable HTTP MCP

- Custom remote servers use Streamable HTTP. The official TypeScript client negotiates modern
  `2026-07-28` or legacy protocols automatically; bundled direct-API plugins keep their existing
  adapters. Direct stdio and the separate deprecated HTTP+SSE transport are not exposed.
- `McpRuntimeService` owns clients, live discovery state, connection disposal, credentials, and wire
  errors. Pi receives sanitized tool definitions and callbacks, never MCP configuration secrets.
- Discovery retains every paginated raw tool name and plain JSON Schema. Selected descriptors are
  adapted with deterministic ref-derived aliases, schema revalidation, a 60-second call bound, and
  a 256 KiB JSON result projection. Remote payloads stay under `value`; a separate bounded native
  importer may retain binary results as managed artifacts.
- Tool calls share the server's pooled connection. A failure is classified by what it proves. A
  call that never left the device, an authorization failure, an HTTP client error, and a JSON-RPC
  rejection of the tool or its arguments all mean the tool did not run. After transmission, a
  timeout or transport failure is retryable for a bundled read or a remote tool annotated read-only
  or idempotent, an unconfirmed write for a bundled write, and an unknown outcome otherwise: the
  model retries only when repeating the call is harmless. A wrong remote annotation costs one
  repeated call and never widens approval. No failure replays a tool call.
- A redirect is followed only within the endpoint's origin, or to its HTTPS form, and only when it
  keeps the method, which covers path canonicalization. A redirect to another origin fails with the
  target address so the user can update the connection; headers and tokens never follow it.
- The Host freezes the discovered tools for the turn, including the endpoint URL and the catalog
  generation that produced them. An endpoint edit or invalidation makes an old callback
  unavailable; rediscovery may populate the next snapshot but never silently retargets the active
  catalog, even when the server row keeps the same URL. A transport reconnect for the same
  configuration keeps the frozen callback usable and lists the live catalog before its first call.
- Third-party MCP bindings project to a base per-call `ask` policy. An explicit `deny` remains
  denied, while any legacy binding-level `auto` row is downgraded to `ask`. The Agent's automatic
  approval mode may then promote that effective turn policy to `auto` without rewriting the row.

### Remote Authorization, Content, And Apps

Custom remote connections support headers or browser-based public-client OAuth. The native owner
uses protected-resource and authorization-server discovery, PKCE S256, resource indicators, state
and issuer validation, and endpoint-bound grants. Access and refresh tokens stay in native secure
storage; SQLite keeps only the grant reference and public client ID. Refresh is shared, revocation
wins over a pending refresh, and a rejected token requires authorization again without replaying
an operation. Servers may use a pre-registered public client ID or hosted Client ID Metadata
Document URL; dynamic registration is used only when the server offers it. The app does not publish
a Client ID Metadata Document for every server or replace provider-specific plugin authorization.

The grant reference is validated before persistence and rejects extra fields. OAuth connections
cannot store a manual `Authorization` header. Disabling a connection retains its grant; removing
OAuth authorization clears both the grant reference and client ID and disables the connection.

OAuth metadata, registration, token exchange, and refresh use origin-scoped `HttpClient` routes
through `mcpOAuthFetch`. The shared transport owns query serialization, response bounds, HTTP
timeouts, redirect rejection, and safe transport errors. The native authorization owner retains
the overall operation deadline and grant policy. The initial MCP challenge probe reads only
response headers through streaming fetch, because that endpoint can return a long-lived event
stream; it cancels the body immediately.

Each custom-server catalog discovery lists prompt metadata alongside tools and stores both in the
connection-fingerprinted catalog file, so prompts share the tool catalog's expiry, list-change, and
rejection refreshes. A prompt-listing failure never blocks tools and keeps the last known prompts. A
stored catalog written before prompt discovery refreshes on the next turn. The composer's MCP entry
appears only when the current Agent has an enabled server-level binding to an enabled custom server
with cached prompts. Both the entry and its compact menu read local metadata without connecting or
listing remotely. Selecting a prompt fetches its messages through `prompts/get` on the server's
shared connection, collecting arguments through the existing question bottom sheet when needed,
then inserts the result into the draft. A prompt without arguments shows progress in its menu row;
dismissing the menu abandons it. Required arguments must be answered; optional arguments may be
skipped. The sheet retains answers across navigation and failed submissions, and cancellation
leaves the draft unchanged. There is no separate preview step. The native owner rechecks the Agent
binding and server configuration before resolving a cached prompt. Prompt roles remain quoted user
content.

Tool-returned resource links keep their preview and add content to the user draft only after Add.
Bounded binary content becomes managed attachments; neither discovery nor preview starts an Agent
turn. A link's host-issued `mcpSource` pins the original connection fingerprint, and `resources/read`
sends the URI to that server even when the URI uses HTTPS or is absent from its resource list.
An edited connection cannot reinterpret an old link. Form and URL elicitation need an operation in
flight. A question asked during tool calls belongs to its server, the scope the consent dialog
names: every call in flight on that server pauses its network budget until the user answers, and the
question is withdrawn when none remains. Content reads keep a connection of their own. Both legacy
server requests and modern input-required rounds use the same native consent queue. Discovery cannot
prompt. Cancellation or the ten-minute consent deadline removes the request. Passwords and credentials belong in the
service's browser flow, not in a form.

MCP Apps uses the official `io.modelcontextprotocol/ui` extension and `AppBridge`. Tool visibility
filters the model catalog; a tool's `ui://` resource produces a lazy interactive-view action in its
result card. Opening revalidates the original endpoint/grant fingerprint and Agent binding, reads
`text/html;profile=mcp-app`, and starts a fresh live view. History never executes a tool or restores
an old bridge automatically. Apps can list/call allowed tools and list/read resources on their
originating server. Every App tool call gets explicit consent and repeats availability, binding,
visibility, and schema checks. Duplicate request IDs cannot execute a second write.

The native WebView shell isolates server HTML in an opaque-origin sandbox and restricts network
and resource origins using declared CSP domains. It denies nested frames, custom origins, browser
device permissions, forms, popups, and direct navigation. External HTTPS links and messages require
native confirmation. Messages are staged in the composer; text/structured model-context updates
remain visible and removable until the user's next submission, which carries each as a JSON
envelope labeled untrusted third-party app data. Theme, locale, dimensions, and
teardown use the Apps protocol. Closing, backgrounding, revocation, or route disposal ends the view.
The inline native shell enforces CSP through meta directives; this is a mobile implementation
constraint, not evidence of complete CSP-header or Apps conformance. iOS/Android WebView behavior,
real OAuth providers, protocol negotiation, and third-party Apps still require acceptance.

### System Calendar

- Calendar adapters own Expo/native API calls and translate platform results into portable JSON.
- Read and mutation tools are separate capabilities so policy can distinguish private-data access
  from side effects.
- iOS add-only calendar authorization is separate from full access. Reading, updating, and deleting
  events require full access; adding can use add-only access. Android uses its calendar permission
  group. The Expo Calendar requester patch persists completed full-access inquiries, so Settings
  offer the initial add-only upgrade and switch to system management after refusal, including
  after an app restart. A system privacy reset clears that inquiry history.
- OS permission is not an approval substitute. The callback checks both current OS permission and
  the Runtime approval decision immediately before access.
- A missing platform API or denied permission returns a normalized unavailable/permission result;
  it never falls back to another calendar account or remote service.
- On Android, creation failures before writing may open the system calendar form with the event
  details. The user chooses the destination calendar and saves. A rejected or timed-out creation
  after writing starts has an unknown outcome and must not be retried or open a second creation form.
- Failed Android updates may open the existing event in the system calendar for manual editing.
  Pending writes must settle before another edit; a timeout returns an unknown outcome without
  opening the event. The system form does not prefill updates or reliably report whether the user
  saved. Its result is `requires_user_action`, never confirmation of a successful mutation.
  These fallbacks retain the tool's existing permission and approval requirements.
- Reminder capabilities are iOS-only and are absent from the Android catalog rather than present and
  always failing.
- A device failure settles as a `{ status: 'error', message, retryable }` value rather than a throw,
  because a thrown error reaches the model only as an opaque failure it cannot act on.
- `DevicePermissions` directly implements `PermissionsModule` and serializes system prompts.
  Tool cancellation reaches the queue, which skips cancelled requests and remaining prompts in a
  batch. The tool stops waiting immediately, while an already-open system sheet retains the queue
  until its native callback settles.

### Health And Fitness

Health is an iOS-only built-in tool group, not a separate page. Its tools are deferred and loaded
through `tool_search`. The `health` Agent capability contains these tools:

| Tool | Purpose |
| --- | --- |
| `health_get_summary` | Existing seven-metric overview and sleep-stage hours |
| `health_list_workouts` | Newest-first workout overview with truncation information |
| `health_list_data_types` | Search the public catalog and current iOS availability; no personal data |
| `health_query_data` | Any supported type's original records, quantity statistics, characteristics, activity rings or medication list |
| `health_get_record` | Record details, waveform/route/quantity points and attachments |

All personal-data tools require application approval even in automatic approval mode. Only public
catalog discovery can run automatically. The approval dock names the receiving model service and
explains sharing and conversation retention. It blocks approval when that service cannot be
resolved. The first-run Agent enables health; manually created Agents start with it disabled.
Existing Agents retain their stored preference. Android has no Health Connect bridge or health entry.

The [native module](../../../modules/health-access/README.md) and shared catalog cover the current
public HealthKit types in the iOS 27.1 SDK, including quantities, symptoms, reproductive health,
nutrition, hearing, vision, ECG and medications. Clinical health records, CDA documents and
verifiable health records are deliberately excluded, so the app requests no Health Records
entitlement. Minimum iOS versions are checked per type. Neither a supported type nor a completed authorization request proves that read access
was granted. Empty data cannot distinguish denied access from missing records and must not be
reported as measured zero. No writing, background delivery or extended-history access is requested.

The existing overview retains these units: steps (count), active energy (kcal), walking/running
distance (meters), heart rate and resting heart rate (average bpm), HRV SDNN (average milliseconds),
and asleep time (hours). Other metrics use `health_query_data`; quantity statistics follow
HealthKit's aggregation style, with cumulative sums or discrete averages/minima/maxima and most
recent measurements. Units come from HealthKit. Percent values are fractions: `0.97` means `97%`.

Sleep intervals are clipped to the range, merged and split at local midnight. The total includes
unspecified, core, deep and REM sleep. `stages` separately returns in-bed, awake, unspecified, core,
deep and REM hours; absent stages are null. Days with only in-bed or awake records can have stage
details while asleep duration remains null and `metricStates.sleep` is `no-data`. Each stage merges
its own overlaps, so conflicting sources can make stage totals overlap; never sum them to recreate
total sleep. This does not reproduce Apple Health's source-priority algorithm. First/last sleep
times are the clipped boundaries of the entire requested range. Raw stages are available through
`health_query_data`. Apple exposes no public sleep-score type in this SDK.

Generic samples use anchored pagination and retain their original times, values, UUID, source and
device. They are not chronological or prorated. Continue the cursor with the exact returned dates,
type and workout filter until `hasMore` is false; a full last page may require an empty continuation.
Deleted IDs must be removed when combining pages. Use native statistics for quantity totals rather
than summing overlapping source samples. Quantity series and workout-associated samples support
heart-rate curves and pace/speed analysis. Record details expose workout events, activities and
statistics; route records are queried with the workout UUID, then paged through record details.

`health_list_workouts` retains `{ data, hasMore, limit, startDate, endDate }`, defaulting to 20 and
allowing 50 records. Each row includes a UUID. For a complete list, use the generic `workouts`
type and its cursor. The local native module reads one extra record to detect truncation and
preserves missing distance/energy as null without adding a dependency patch.
Workout quantities and durations describe whole workouts. SDK activity names replace incomplete
library names while unknown future numeric activity types remain available.

Queries default to seven days and allow at most 90 days per request; system history access may
further restrict results. Characteristics and the current/archived medication list ignore dates.
Activity rings cover complete local calendar days. Blood-pressure and food authorization follows
the contained quantities. Vision prescriptions and medications use per-object selection;
medication doses inherit the medication selection's authorization. `reselectRecords` reopens the
selection for `visionPrescription`, `userAnnotatedMedication` or `medicationDoseEvent`. These
selections share the application permission queue.

Changes to the HealthKit native module require a new installation package. Privacy disclosures
must describe the supported health categories and selected AI service.

### Image Generation

- The image tool calls an application-owned generation capability that may use `AiService`,
  `@cherrystudio/ai-core`, and AI SDK internally.
- Pi supplies the validated generation request but does not construct provider SDK options or own
  provider credentials, usage accounting, download, persistence, or cleanup.
- Successful output is imported into managed file storage before the tool reports an artifact.
- Cost-bearing or externally submitted generation uses the application-owned base `ask` policy.
  `generate_image` is never auto-approval eligible, so even an Agent in automatic approval mode
  confirms each call; the tool is absent unless a drawing
  model is configured. A disabled, hidden or non-drawing model counts as unconfigured, so it omits
  the tool rather than failing approved calls. Its description, input schema and request admission
  use one model capability snapshot and the same `createPaintingGenerationStrategy` as painting jobs
  and direct image chat. Custom sizes go in the size field; the paired enum's `custom` sentinel is
  not advertised.
- Reference support is a model capability, not a synonym for the provider's `edit` mode. A
  reference-capable `generate` route stays `generate`; declared image-input endpoints can provide
  support when the detailed capability block is absent. `image_ids` accepts at most one conversation
  image, subject to a stricter model limit, and is required when the model cannot generate without
  an image. Unsupported references fail explicitly rather than becoming text-only requests.
- Request failures retain the sanitized `AiRequestError` facts in `RuntimeToolResult.failure` with
  call scope, so execution, transcript and diagnostics agree on failure. Output-storage failures
  have their own stage instead of being labelled provider failures. Retryability describes the
  cause; it does not authorize automatic replay of an image side effect.
- The Agent selects references from uploaded attachment `fileEntryId`, an earlier `generate_image`
  result's `id`, or an artifact's `ref.fileEntryId`. Users do not need to supply these technical ids;
  an ambiguous reference needs clarification, and an unavailable image needs reattachment. The
  tool reads the original managed image and passes it to the drawing model. A direct `read_file`
  call is needed only when the Agent must inspect pixels that are no longer in context; generated
  results expose reusable references rather than automatically sending pixels to the Agent. When
  the chat model does not accept images, the omission note that replaces an attachment still names
  its `fileEntryId`, so the Agent can edit an uploaded image it cannot see.

### File Download

`download_file` takes a direct HTTP(S) file URL, an optional display name, and an optional
`save_to_library` flag (default `false`). It is a deferred tool for tool-capable models with
`auto` approval. Page-reading tools can supply file links when the selected provider exposes them.

The device retrieves one file by GET, with a 30-second deadline, up to five redirects checked
against the URL policy, and an 8 MiB response cap. The shared HTTP client omits cookies and the
tool accepts no authentication headers. It admits PDF, JPEG, PNG, GIF, WebP and AVIF using the
response's file signature. Image imports also check that the platform can decode the image. For
Word (DOCX) and Excel (XLSX), it checks the ZIP directory, an explicit Office package content
type and the presence of the corresponding main document or workbook part.
For SVG up to 512 KiB, it checks a static SVG element and attribute subset with no scripts,
external resources or stylesheet instructions before passing the original vector bytes to preview.

By default (`save_to_library` omitted or `false`), the downloaded bytes are stored as a
conversation-only managed entry (`library_file_id = null`): the file displays in the conversation
and works with `read_file`, while remaining excluded from the file library and trash. Setting
`save_to_library` to `true` (when the user explicitly asks to download or save the file) stores the
entry in the captured workspace or file library root. From the file viewer, a user can promote any
conversation-only entry into the file library using Save to file library. The tool returns
`fileEntryId`, `filename`, `mediaType`, `size`, `savedToLibrary` and a managed artifact. The
conversation displays images inline and exposes documents as file attachments. AVIF and SVG are
available for user preview; model image reads still use the shared model format policy.

### Office Files

`create_document`, `create_workbook`, and `create_presentation` create new DOCX, XLSX and PPTX entries
from strict version 1 specs. They are core file capabilities with `auto` approval, absent when the
native compute sandbox is unavailable, and discovered through Pi's deferred `tool_search` catalog.
They remain callable from Code Mode and retain the ordinary unsafe replay and child-artifact
receipt rules. Generation uses the separate compute pool, not the waiting Code Mode bridge.

The [Office service](../../../src/backend/services/office/README.md) defines the supported elements,
libraries and limits. Inputs contain only structured data and authorized managed image references.
Results contain managed file metadata and a created artifact, never package bytes or device paths.
Sources and images use `WorkspaceFileAccess.resolveRead`, admitting conversation grants or live
membership in the selected workspace. Outputs are separate logical files in that workspace, or at
the library root when none is selected; storage validates workspace placement at commit.
`inspect_office_file` pages through body paragraphs, sheets or slide shapes. Its `kind: "structure"`
inventories Word blocks/comments/revisions, Excel formula caches/errors, or PowerPoint geometry
and estimated layout findings. `kind: "check"` validates bounded package XML, content types,
relationships and selected IDs; optional `against_file_entry_id` compares against a separately
authorized original. Counts precede paging, and existing findings remain distinct from new ones. `read_office_content`
returns exact paragraphs or bounded cell ranges, including saved formula values. Both return a
source SHA-256. `edit_document`, `edit_workbook` and `edit_presentation` require version 1 and that
hash, patch only supported targets, and publish a new managed copy with a `derived` artifact. The
original and unrelated package parts remain unchanged. All five use the same catalog, compute,
file grants and durable receipt boundaries as generation. Workbook cell edits request recalculation;
they do not calculate formulas themselves.

`inspect_office_file` with `kind: "images"` returns paged picture anchors, names/alt text, optional
frame dimensions and cell positions, and `replaceable`/`reason`. These anchors feed the edit tools'
optional `images` array, not `read_office_content`. Each replacement contains `anchor` and a managed
image `file_entry_id`. Image-only and mixed edits are supported, with at most 50 replacements;
large or non-PNG/JPEG images are embedded as a compressed JPEG copy, never regenerated. Every image
is authorized before any file bytes are read. Replacement
keeps the selected occurrence's frame, crop, transforms and alt text; matching the new aspect ratio
is the caller's responsibility. Shared original media stays unchanged for other occurrences.
Unsupported linked/alternate/extended images fail explicitly. Image-only workbook edits do not
request recalculation. See the service contract for exact format-specific coverage.

Office tools declare success and business-error return schemas for Code Mode. The Runtime wraps
each result as `{ value, artifacts }`. Creation and editing return `value.status: "created"` and
`value.fileEntryId`; inspection and reads return `value.status: "read"`, `file_entry_id` and
`source_sha256`. Inspection exposes `items` (paragraph `anchor`/`excerpt`, sheets, or slide shapes);
exact reads expose `text` or cell `rows`. Excel `rows` is a two-dimensional array of cell objects;
use `value.rows.flat().find(cell => cell.address === "B2")?.value` to read B2.
A business error returns `{ status: "error", message }` and marks the call failed, so the
conversation shows it as failed; in Code Mode the nested call rejects with that message.
`library_search_files` instead returns `{ files, nextCursor }`, without a status; each file includes
`fileEntryId`. Code Mode commits `store()` changes only when a script succeeds. Finish a short
creation script after storing file ids, then run dependent work in a separate script:

```javascript
const { value } = await tools.create_document({
  filename: "notes.docx",
  spec: { version: 1, blocks: [{ type: "paragraph", text: "Hello" }] },
});
if (value.status === "error") throw new Error(value.message);
store("documentId", value.fileEntryId);
text({ fileEntryId: value.fileEntryId });
```

```javascript
text(await tools.inspect_office_file({ file_entry_id: load("documentId") }));
```

The existing preview page hands selections and their original attachments to a new editable chat
draft. The composer and the sent message show each selection as a chip labelled like desktop's
(`file · ¶4`, `file · Sheet!B2`, `file · Slide 2`); the message stores it as a text reference with
the managed file id, structural anchor and excerpt. Runtime input expands each chip into the same
fenced `selection-ref` block desktop sends, placed after its label, so the model contract is
unchanged. Remote desktop conversations refuse selection chips instead of dropping them. The Agent
reads the current referenced content and compares it with the excerpt before editing, following
Desktop's workflow. Selection references do not widen file grants.

`run_office_script` runs model-written JavaScript with the pinned Office libraries in the same
compute pool and publishes its returned DOCX/XLSX/PPTX as a new created artifact. It covers what the
spec tools cannot express, including template filling, formulas, free layouts and package-level edits
of existing files. Its inputs are authorized managed file ids exposed to the script as bytes; the
job has no app, file or network port. A script that returns nothing reports `{ status: "read", logs }`
and saves no file, so package inspection does not leave scratch files. Outputs pass the same package integrity checks before publication. Scripts may supply
`against_file_entry_id` to reject only newly introduced errors; the baseline is an independent
snapshot that script mutations cannot replace. Script errors and console output return as
`{ status: "error", message }`. Formula evaluation and external asset fetching remain out of scope.

### Managed File Write And Edit

`write_file` accepts a relative workspace path in `filename`, or a plain name without a workspace.
New extensionless notes default to `.txt`. Dotfiles and common project names such as `Dockerfile`
keep their names. Set `exact_filename: true` for other literal names. The Host uses the same name
when serializing competing writes. Known Office packages, PDF, raster images, audio and ZIP
extensions return `unsupported_file_format` before storage. Text source files and SVG are supported.

Creating an occupied workspace path fails. For `append` or `overwrite`, supply both
`base_file_entry_id` and `base_revision` from the same read or saved result. Keep any directory
prefix when reusing the saved filename. Repeating a create write to the same filename in a single
turn updates that turn's draft in place (`draft_updated`) instead of creating duplicates; draft
identity is derived live from the turn's granted draft ids and re-verified against the file library
so mid-turn approvals, directory renames, and "Save to Library" actions stay safe. Without a
workspace, creating a file whose name matches a unique active root file authorized in the
conversation advances a new version on that logical file (returning `sourceFileEntryId` and
`previousRevision`) instead of creating a duplicate root entry; ambiguous duplicate names create a
fresh file. Set `save_to_library: false` for intermediate or scratch source files (such as MiniApp
sources before `mini_app_pack`) to create a conversation-only entry (`library_file_id = null`) that
stays accessible to `read_file`, `edit_file`, same-turn `append`, and packing tools without
appearing in the File Library. Segmented writes isolate library and conversation-only staging
directories and inherit `save_to_library: false` once started on `part: 1`. Only `append` to a text
draft granted in this turn is allowed at root after creation, even when the first write was empty.
It checks the id, filename, storage target (`library_file_id`), root membership and revision.

For a new CSV or TSV created in one call, set `line_ending` to `lf` or `crlf` only when a
specific record separator is requested. Omitting it preserves all bytes. Conversion keeps breaks
inside quoted fields and the presence or absence of a final separator. A quote opens a field
only at the start of a record or after the format's delimiter. A literal inch mark in a value
such as `12"` leaves subsequent record boundaries intact. Both the original and
converted text must fit the input limit. Appends, overwrites and staged writes require the
caller to supply the exact text without this option.

A single create, overwrite or append accepts up to 1 MiB of UTF-8 input. Prefer one call
when the response and the file fit. Markdown and HTML must leave room for generated metadata.
For a long file, send `mode: "part"` starting at `part: 1`, then use the returned path and `nextPart`. Include
separators in the content. Send `finish` with the next number and the final section or empty text.
Only `finish` publishes. Supply both base fields at that point for a workspace overwrite.
Each part can hold 512 KiB. A file can have up to 512 parts. The completed text, including
generated metadata, must fit 5 MiB for segmented writes, appends and edits.

When both scripting and segmented writes are available, the prompt includes a sequential
example for computed exports. Generate and validate the data in local script variables, keep
complete records together, check each staged receipt and return after the final save. A request
to create a named source file requires saving the source. Running it alone creates no file.
For a file-only request, confirm the saved name briefly after required checks. Read back a
specific range when requested or needed for a subsequent operation.

The tool stages complete sections in the app cache for the active profile, session, assistant
message, workspace and path. An identical retry is safe. Gaps and conflicting retries fail.
`status` with empty content returns the next number and a short tail. `discard` with empty
content removes an unfinished draft. A cache eviction can lose progress. After interruption
during publication, check the library before starting again. No partial file is published.

`edit_file` takes `file_entry_id` or a workspace `path` with the read's base id and revision.
Supply a non-empty `old_string`, a `new_string` and optional `replace_all`, or send an ordered
`edits` array. Each replacement sees the preceding changes in memory. A single replacement must be
unique. Use exact, case-sensitive text above 1 MiB. For smaller files a single replacement also
accepts line-ending differences. Only Markdown and `.txt` allow a final pass for typography
and spacing. `replace_all` requires exact text and changes non-overlapping matches. Append and
edit decode strictly and preserve the byte order mark. Both tools reject NUL in new text.

A missing or ambiguous match returns `failedEditNumber` (one-based), `editCount` and
`commitState: "not_started"`. Ambiguity reports up to three one-based `candidateLines` in the
temporary text immediately before the failed edit, with `matchCount` or `moreMatches: true`.
For example, if edit 1 inserts a line and edit 2 fails, its candidate lines include the insertion.
The stored file still has its original lines. Correct the match and resubmit the entire batch.

Success retains the legacy `status` of `created` or `edited`. `operation` identifies the request
(`create`, `append`, `overwrite` or `edit`). `effect` identifies the saved result (`file_created`,
`draft_updated`, `version_created` or `copy_created`). Continue with the returned `fileEntryId`,
`revision`, `filename` and `size`. Existing sources also carry `sourceFileEntryId` and the prior
revision when available. An edit reports total `replacements` and a `snippet` around the last
edit, with up to two surrounding lines on either side, a 1,200-character body and one-based
`snippetStartLine`. Trimmed sides carry an ellipsis.

The destination determines how an edit affects the file's history.

- **Draft rewrite.** When the source is one of this turn's drafts, the edit rewrites that entry in
  place. The id, name, and media type are unchanged, `fileEntryId` equals `sourceFileEntryId`, and
  no artifact is returned. This is the only content write in the file model and it is legal only
  while the entry remains the current version and its revision still matches.
- **New version.** Editing an existing workspace file creates a `generated` entry, preserves the
  source, and atomically advances the logical file's current pointer. Its path keeps the same name;
  history joins versions by file id. Editing an authorized outside source creates a new workspace
  file instead. Without a workspace, edits to root files retain their lineage, and outside copies
  land at the root. A derived version becomes this turn's draft, so subsequent edits continue it.

`edit_file` serializes calls naming the same source within a turn, in the order the model listed
them. The source and its derived draft share one queue, entered before resolving paths or checking
the base. Batched path edits all carry the base of the same read: a base that this tool's own earlier
edit in the turn replaced continues from that edit's version and revision, so the batch applies
instead of conflicting on its second call. A change from anywhere else still leaves the base stale.
The database transaction compares the current entry id and revision before committing. Path writes
also check the resolved parent folder, normalized name and workspace membership. Re-read after a
conflict. Tool rejections carry a `code` such as `old_string_ambiguous` or `file_too_large`.
Storage errors retain their data API codes such as `CONFLICT`. A missing result after interruption
does not establish whether a write committed. Do not replay it without checking the file.

Chat uses the saved effect to distinguish updates, new versions and copies. For a deletion or
batch with a saved snippet, the preview labels the excerpt and its starting line. A collapsed process
can flag an earlier rejected or failed built-in text write even if the reply eventually succeeds.
This warning describes a tool attempt and leaves the reply's completion state unchanged.

`read_file` accepts the conversation ledger and the selected workspace. Outside-library reads
require the separately approved library tool. It shares `readAttachmentContent` with attachment preparation and captures the
same per-turn `file.document_parser.mode`; changing the preference affects the next turn, not a
later tool call in this turn. No parser failure silently switches engines.

For ordinary text, built-in Office text, and native PDF text, `read_file` takes `file_entry_id`
plus optional one-based `start_line` and `limit` (default 500
lines, at most 2,000) and returns
`{ status, fileEntryId, filename, size, startLine, lineCount, totalLines, truncated, text }`. The
window is cut on a line boundary at 40 KiB of serialized text, so `startLine + lineCount` is
always the next line to request. The size budget is
measured as UTF-8 inside the JSON result, escapes included, and stays below the 50 KiB that Pi
keeps of a model-facing tool result; a larger result would be cut after `nextOffset` was computed
and silently skip text. A single line larger than the whole budget is the one case that cannot be cut
on a boundary: the head is returned with `lineTruncated: true`, the read reports itself truncated,
and `nextOffset` gives the code-point offset where the rest of the line starts, since asking for a
later line cannot reach it. Text sources share attachment preparation's 5 MiB source ceiling and
strict UTF-8 decoding. NUL is the only control character refused as binary.
Standard chat can reuse the full decoded text or serialized AnyDoc result from attachment
preparation, even when the message includes only an excerpt or defers the document. Each tool call
still checks access and resolves the current revision. The 8 MiB turn cache includes sparse offsets
for paging by line or Unicode code point when they fit. A first page counts the full source and
subsequent pages can seek from a nearby offset. When the body fills the budget, the reader can
still reuse the totals. Long character scans yield in blocks so a second caller can continue a
partially built index if the first cancels. No image bytes are cached here.
Content search can try strict UTF-8 decoding for an explicitly selected unclassified file.
Workspace scans still skip unclassified files. Literal searches return the first hit per matching
line and regular expressions remain line-relative.
Documents use the selected local parser, with a 50 MiB PDF
source ceiling and 20 MiB for other documents, described in [File Model](../data/file-model.md).
`sourceTruncated: true` means the document extractor reached its own page/row/text limit; it is
independent of the pageable window's `truncated` flag. This lets a model continue reading an
attached document or revisit a file it wrote
in an earlier turn, whose content is deliberately not replayed as an attachment.

Zero-based `offset` and `max_characters` (default/maximum 100,000 Unicode code points, also ended
by the same 40 KiB size budget) read the full text as a raw code-point window instead of lines, returning `text`, `offset`,
`characterCount`, `totalCharacters`, `nextOffset`, and `complete`. They are how a cut line
continues, and the only paging AnyDoc output accepts: its result is explicitly
`format: 'json-fragment'`. Concatenating
successive `text` windows until `nextOffset` is null recovers the complete original IR JSON, even
through a single very long string or non-BMP characters. Fragments are not complete JSON objects.
Parser/version, original warnings, and asset descriptors accompany each window. Document assets remain `reference-only`; an explicit read of an authorized managed image is a
separate operation.
For text, PDF, AnyDoc, and OCR reads, mixed line/offset parameters are rejected before content is
read, after schema validation, reference authorization, and source resolution succeed.
The original community `fallback` result remains an
error result rather than being replaced by built-in text.

The turn reader shares a bounded cache across reads and searches. It retains at most one parsed
document. For ordinary text the entry ID and revision identify cached content. An in-place draft
update advances the revision, so the next read loads the new bytes.

Both tools run without approval because they have no destructive form, and the Host offers them only
to models that support function calling. Handing tools to a model that cannot call them fails the
whole turn. Implementation: `src/backend/ai/agent/tools/`.

### JavaScript Sandbox

The `run_js` capability owns the setting, the approval policy and the transcript identity. Upstream
`codemode` is its only executor: the Runtime registers that tool in the capability's place and runs
each script inside the capability's `execute`, the same boundary where the Host records tool
diagnostics. `run_js` itself is never a model tool. Upstream owns script syntax, tool discovery, `text` and
`image` output, console capture, `store/load`, nested durable tasks and deterministic replay. Mobile
adapts its transport to the existing native QuickJS-NG engine; no WASM runtime is loaded. Upstream
`models.*` is disabled: model-backed capabilities such as `generate_image` retain Cherry's existing
approval, provider selection and usage attribution.

A script receives structured tool results and can combine calls, but every nested call passes the
same capability checks and approval as a direct model call. Neither model-issued nor nested calls
have a fixed per-turn count limit. Pi owns nested-task creation, argument validation and recovery
by stable call keys. Invalid child arguments return an error to the script without executing the
application callback. The Code Mode prompt section describes temporary working data and managed
output paths. It also tells the model to hand a file's content to another tool by reading it inside
the script (`read_file` `offset`/`max_characters`, joined until `complete`) rather than retyping it
into tool arguments; model output is the costly and lossy channel, while scripts pass strings at no
model cost. The live parent shows bounded child-call summaries. The completed parent retains
upstream summaries and managed artifacts. Pi sends output blocks to the model, so the Runtime
includes confirmed artifact metadata there even if the script omits the child result or later
reports a script error. The error stays visible. Child outputs do not get separate model-history
messages. Unsafe child execution is not promised exactly once after a crash.
Confirmed MCP child results have separate display receipts, preserving their App launchers, resource
authority and media in the transcript even when the parent is cancelled or its task documents retire.

Each script has a fresh native VM, a 64 MiB heap and a dedicated 8 MiB thread stack with a 7 MiB
QuickJS stack limit. Across turns the service runs at most two scripts and, in a separate pool, two
bounded computations such as local page extraction; a script parked on a tool or an approval
therefore never blocks the computation that tool needs. Cancellation removes
queued runs and keeps running slots until native cleanup. The bridge also enforces a deterministic
100,000-interrupt-poll compute budget, including periodic polls while draining promise jobs; waiting
for tools consumes none of that budget. Upstream script timeout options still apply. These are
in-process limits, not process isolation.

Replay uses the upstream journal and start seed. Native clock reads are virtual, timezone is UTC,
and WeakRef/FinalizationRegistry are absent. Engine, driver/prelude, platform and budget fingerprints
reject incompatible unfinished replay. The VM transports JSON and invokes only upstream's prelude;
its native message and clock callbacks are not globals available to scripts.

Console text overflow uses the bounded working cache. Script images become generated managed
files. A `managed-file:<id>` path identifies a `file_entry_id` for `read_file`. Each file has
a deterministic replay receipt and receives the same file authorization checks.
Confirmed nested artifacts also have data-only Pi entries, so they reach Cherry's file message
parts even if the parent is cancelled or interrupted. They do not turn an interrupted tool into
a successful result or add child outputs to model history. A crash between file creation and its
Pi receipt can leave an unreferenced managed file; this is not an exactly-once file transaction.
`store/load` is temporary Pi working data: history rebuilds, Cherry forks and backup/restore may clear
it. Lasting results belong in managed files. No parallel long-term store is maintained.

A client without the native module, or whose native module predates the interactive bridge, offers
no JavaScript capability. Stored `run_js` results from earlier releases remain readable.

`read_file` can explicitly read PNG, JPEG, WebP and GIF within its conversation or workspace access scope.
It reuses native image normalization and the existing attachment byte limit. After schema validation,
reference authorization, source resolution, and the attachment byte-limit check succeed, direct-pixel
image reads reject any supplied paging parameter, including mixed line/offset groups, before reading or
normalizing pixels, and instruct the caller to retry without start_line, limit, offset, or max_characters.
Text-only models retain OCR text paging. Vision-capable model calls receive bounded pixels; scripts
receive metadata. Visible Cherry transcript parts and tool details omit pixels, but a valid context
checkpoint within the 256 KiB limit can retain them. When rebuilding from transcript alone, read the image
again if its pixels are needed. Arbitrary paths and directory enumeration remain unavailable.

### Skill Boundary

- General Mobile Skills use installed packages, Agent bindings and package-local resource reads.
  Bundled plugin guides remain selected with the Agent's executable MCP tools and projected by the Host;
  see the [plugin guide contract](../../../src/backend/services/builtInMcp/README.md#plugin-guides).
- A Skill supplies instruction context, not a Runtime capability; it cannot add
  tools or change approval, permission, MCP, or managed-resource policy.
- See [Agent Skills](./agent-skills.md) for package acceptance, loading and execution limitations.

## Approval And Failure Policy

Tool configuration, OS permission, turn resource ledger, and per-call approval are independent
gates. All must allow execution. `auto` skips the interactive decision only for calls eligible for
automatic approval. It cannot bypass the other gates, expose a missing tool, or broaden
application-managed data access. `deny` is fail-closed and no callback runs.

Every callback receives the turn `AbortSignal`, applies a capability-specific timeout, redacts
credentials and private payloads from errors, and returns portable values. Cancellation propagates
through MCP, provider, device, and file operations where their APIs support it; non-abortable native
work must discard late results after the turn is terminal.

Cherry adds no fixed tool-loop step or tool-call count limit. Pi owns continuation and automatic
context compaction; the turn itself has no wall-clock deadline. Cancellation, failure-group policy,
and per-operation limits remain active. The MCP adapter caps each remote call at 60 seconds of active
execution and projects at most 256 KiB of JSON. These per-operation limits are application constants
rather than user settings in Version 1.

## Desktop Relationship

Cherry Desktop proves the useful semantics: Pi owns its tool loop, MCP tools are adapted into Pi,
tools are disabled and approved by application policy, and skills are injected explicitly. Mobile
ports those semantics but not the Electron/Node execution surface. Desktop workspaces, shell tools,
arbitrary filesystem paths, local MCP processes, and executable Skill trees are explicit mobile
exclusions; a script reaches the app only through the Agent's own tools.
Streamable HTTP MCP and device/application capability adapters are semantic ports.

[Desktop conversations](./README.md#desktop-conversations) share the tool and approval UI.
Desktop tools run on the desktop. Mobile displays the requests and sends the user's decisions
through `Backend.remoteAgent`. A local Agent's Streamable HTTP MCP tools stay in the local
Host/Pi tool loop. Only the individual MCP request crosses to a remote endpoint.

Desktop also keeps pending approvals in process memory, emits a terminal denied tool output when the
user refuses a call, finalizes non-terminal tool parts when a stream is interrupted, and omits an
unanswered approval call from reconstructed model history. Mobile preserves those invariants with
its own normalized `denied` and `interrupted` states and typed result envelopes; it does not copy the
desktop event labels or persistence shapes.

## Acceptance

- Every Agent turn receives one immutable, application-resolved tool snapshot.
- Every exposed tool and approval carries a stable built-in or `(serverId, rawToolName)` identity;
  provider aliases and display names are not authority.
- Pi is the only conversation and tool-loop owner; AI SDK is reachable only behind capability
  adapters.
- MCP exposes only configured Streamable HTTP tools without losing other persisted transport data.
- Calendar access requires both OS permission and tool policy.
- Managed-file tools accept no arbitrary paths; only validated application-created outputs can
  extend the turn resource ledger, and only same-turn drafts may be rewritten after conflict checks.
- Mobile Skills cannot add tools, approvals, credentials, or resource-ledger grants.
- Cancellation, denial, unavailable tools, and process interruption all fail closed without late
  side effects entering the transcript or non-terminal tool calls entering later model history.


## Plain HTTP Requests

`http_request` is a deferred built-in tool for ordinary API calls from the device. It takes a full
HTTP(S) `url`, optional `method` (GET by default), string-valued `headers`, and a string `body`.
GET and HEAD reject bodies; POST, PUT, PATCH, DELETE and OPTIONS can send one. It uses the shared
HTTP service without native cookies, a 30-second deadline, and no automatic retries. The base
approval is `ask` and follows the Agent's existing approval preference.

Results contain the numeric `status`, response `headers`, raw text `body`, and `truncated` flag.
All HTTP statuses are returned, including non-followed redirects and 4xx/5xx responses. At most
64 KiB of response bytes are retained, dropping an incomplete trailing UTF-8 character. Network
failures and timeouts do not prove that a write was not applied; the model must inspect resulting
state before considering another write. No configuration page or credential management is added.

## User Questions

`ask_user_question` is a core system tool, available when the model supports tool calls and the
Agent does not use automatic approval. Choosing automatic approval means the user does not want the
turn to stop for them, so that mode withholds the tool and the model asks for missing decisions in
its reply. One call contains one to eight questions with unique IDs, each with up to four concise
options and single or multiple selection. An empty options array requests free text only. The tool
waits for a user response; it is not a tool-approval request and never auto-selects an answer. A custom
text answer and skipping are always available. Skipping does not authorize an action.

The Host supplies the response channel to the catalog through turn preparation; each call carries
its turn id, so the Host correlates the question to the live turn and tool-call ID. The Protocol
publishes `question.updated` and includes `pendingQuestion` in observation snapshots. While a
question is pending, the turn reports `awaiting-input`. A question sheet opens over the chat and
leaves the ordinary input's draft intact; desktop question forms in remote chat reuse the same sheet
through the shared interaction contract. It shows one question at a time with its full text in the
scrolling body, radio options for a single choice, and checkboxes for multiple. Choosing never
navigates; tapping a selected option clears it so the answer can return to free text only or be
skipped. The footer action reads skip until the question is answered, next once it is, and submit on
the last question, with previous beside it. Choices and free text remain editable until the user
submits the complete set; local submission marks any unanswered question skipped.
Skip never submits or cancels the turn. There is no close control.
Turn cancellation discards the pending request without submitting answers. Approval requests take
presentation priority if tools were called concurrently, without discarding the question draft.
When the source is no longer current, the sheet closes while preserving its draft so navigation and
connection recovery stay reachable; the same request reopens when the source recovers.
A second simultaneous question call is rejected.

Question arguments and successful answers use ordinary persisted tool parts. The transcript shows
a flat read-only record of every question and answer, associated by `questionId`. Missing, duplicate,
unknown, or invalid answers reject the whole response without settling the wait. `ask_user_question`
parks its waiting tool task durably in Pi so unanswered calls recover across process restarts until
answered or cancelled, while in-turn confirmation flows (`adapt_skill`) stay memory-only and share
the single-pending-question mutual exclusion check with durable questions. Leaving a route does not
cancel the turn; cancellation or Host disposal discards memory-only confirmation waits, and aborting
the parked turn clears the durable pending question.

A question waits for its answer like an approval wait; the turn has no deadline to expire meanwhile. Background activity uses the existing approval attention phase
with a question-specific label and retains its keep-alive lease until the turn settles. This does not promise indefinite
background execution or recovery after the operating system terminates the app.


## MCP Connection Management

`mcp_list_servers`, `mcp_get_server`, `mcp_create_server`, and `mcp_update_server` are deferred
application tools. Reads are automatic; writes always require approval (`autoApprovalEligible:
false`) and are not promoted by the Agent's global `auto` mode. They use the same saved connections
and mutation owner as the MCP settings page, so endpoint or header changes retire the previous
authenticated connection and release a replaced OAuth grant. Successful writes invalidate the
connection Data API queries even without a visible chat subscriber.

Creation supports remote Streamable HTTP configuration only: name, HTTP(S) endpoint, optional
static headers, enablement and disabled tool names. An omitted enablement keeps the existing
disabled-by-default creation behavior. Mobile does not install or run stdio executables.
Updates require a fresh `updatedAt`; the write transaction rejects concurrent changes. Unspecified
fields stay unchanged, except changing `endpointUrl` clears stored headers (alongside OAuth grants)
unless `headers` is explicitly supplied; supplying `headers` replaces the whole map. These tools
cannot create OAuth grants, configure bundled plugin authorizations, or bind a connection to an
Agent.

Receipts expose endpoint origin, header names, enablement and version metadata, never full URLs,
header values or OAuth references. Saving does not verify connectivity, authentication or execution.
Unknown write outcomes direct the model to inspect saved state before another write.
Validation, unsupported configuration and persistence failures use the Runtime's call-failure
envelope, including sanitized error diagnostics. Pi and Code Mode therefore retain the failed
outcome instead of treating an error-valued reply as a successful invocation.

## Agent Management

Agent management contains `agent_list`, `agent_get`, `agent_create`, and `agent_update`.
All four are deferred and loaded through `tool_search` for user-directed conversation tasks.
There is no per-Agent switch and no OS permission requirement. Reads use automatic approval;
writes start at `ask` and follow the current Agent's approval
preference, without a second confirmation flow. These definition tools do not delete Agents.
Avatar and MCP binding changes use the dedicated application workflows described below.

Creation accepts a name, instructions, and optional definition fields. Omitting `model` lets
`AgentService` resolve the global default Agent model; omitted capability settings use the same
disabled groups as the manual create form. A saved Agent without a model remains editable
but cannot start chatting. The model derives instructions from the conversation and may use
`ask_user_question` for material missing requirements.

Every model-facing property has a concrete type, because OpenAI-compatible gateways that
translate tools for Gemini reject a property whose type is hidden in a union. `model` is a
registered `provider::model` string; omitting it preserves the model on update. These tools cannot
clear a model; the user does that in the editor. Agent targets are strings validated locally as an
exact Agent ID or `current`.

`agent_list` lists saved Agents with optional name filtering and pagination. Call with `{}` to browse
without a name filter; a request to list Agents does not require asking the user for a search keyword.
It returns at most 50 compact records per call and omits instructions.
`agent_get` defaults to `view: definition`, returning the editable definition, `updatedAt`, and current Skill
bindings (`skillId` and `state: enabled | disabled`); both get and
update accept `current` to refer to the originating conversation's Agent. Update requires that
version and an explicit field patch. The persistence transaction compares the row timestamp before
writing, rejecting a concurrent edit or deletion. A conflict requires reading and reconciling the
latest definition. `changes.skills` applies only the listed bindings: `state: enabled` binds and
enables, `disabled` binds and disables, and `removed` removes a binding. Unlisted bindings are
preserved; this does not change the Skill library's global enablement. Definition edits and requested binding
changes commit together, so a missing Skill rolls back the whole edit. Changes to the active Agent
apply to future turns only.

For avatar changes and version-only reads, `agent_get` accepts `view: summary`: it returns only
`id`, `name`, and `updatedAt`, without instructions or Skill bindings. The definition view remains
the required source before editing instructions. Both views and all three configuration tools
refuse organization-delivered Agents before reading bindings, resolving images or changing state.

A call saved before this contract, such as one still awaiting approval, fails validation without
writing; the model reads the current definition and retries with the new form.

Create/update publish committed Data API cache invalidations, including when a turn has no visible
chat subscriber. Successful writes render a compact saved-Agent card with a Start chat action when a model is
configured. List/read results remain in the process disclosure. Results omit managed
avatar paths and credentials. Writes are not automatically replayed: after an uncertain outcome,
inspect current saved records before deciding whether another write is needed.

`agent_set_avatar` accepts an exact Agent id (or `current`), a fresh `updatedAt` from
`agent_get` with `view: summary`, and a managed
image reference. The source must be attached, generated, inside the captured workspace, or read
through `library_read_file` this turn. No device paths or remote URLs enter its schema. The normal
avatar workflow normalizes a separate image, conditionally updates the Agent row, compensates the
new image on a stale-write failure, and removes the previous avatar only after persistence. The
original library image is unchanged; successful receipts include only the Agent's id, name and
new updatedAt, without instructions, avatar references or device-local paths.

`agent_list_mcp_servers` reads saved remote servers and current bindings, including disabled servers
and dangling bindings, with bounded pagination and no endpoint or credential values. It returns
the server-wide binding's own `updatedAt`, or `null` when absent, and the number of per-tool
overrides. Bundled plugins remain globally available and do not need per-Agent bindings.
`agent_set_mcp_binding` enables, disables or removes one server-wide remote binding. It requires
that binding version (or explicit `null` for creation), rechecks it in the write transaction, and
preserves every unrelated binding and per-tool override. New bindings start at `ask`; existing
denials are preserved. A disabled server stays disabled. Binding changes invalidate the Agent's
binding query and enter subsequent tool catalogs; they do not expand the active turn's snapshot.
These three tools are deferred, with automatic reads. `agent_set_avatar` follows the Agent's
approval preference, while `agent_set_mcp_binding` always requires approval
(`autoApprovalEligible: false`) and is not promoted by global `auto` mode. They do not configure
connections or perform external authorization.
Validation, resource and persistence failures use the Runtime's call-failure envelope so Pi,
Code Mode and transcript projection all preserve the failed outcome. Failure messages remain
sanitized and uncertain writes require reading current state before another write.
