# Team Agent

Team Agent is the third conversation source, beside this phone's Agents and paired desktop
Agents. The team server owns execution, tools and personal conversation history. Mobile observes
that service directly; it does not run these Agents through the local Host or the desktop protocol.

## Ownership

| Owner | Responsibility |
| --- | --- |
| [`src/shared/contracts/teamAgent/index.ts`](../../src/shared/contracts/teamAgent/index.ts) | Credential-free directory, session, message, capability and action values |
| `backend/services/teamAgent` | App-owned `TeamAgentRuntime`, memory drafts, submission state and observation lifetimes |
| `backend/services/enterprise/teamAgent` | Enterprise authorization, `/ai-employees` protocol, capability derivation and submission recovery |
| `frontend/appShell/conversation/team` | Catalog source, opaque session references, foreground observation and resource hooks, shared read-only details and message projection |
| `frontend/features/chat/team` | `/team` workspace and composer |
| [`bootstrap/runtime`](../../src/bootstrap/runtime/index.ts) | `createAppBootstrapRuntime` injects adapters and disposes the team runtime with the app owner |

The common runtime receives `TeamAgentAdapter` implementations. Each connection represents one
immutable authenticated context. Agent IDs and session IDs are opaque outside that adapter;
employee grouping is optional. A community implementation can supply the same normalized values
without copying the runtime or UI. Bootstrap currently injects the enterprise adapter only: the
community Team service address, authorization and protocol have not been confirmed.

Organization-delivered local Agents and community Cloud models keep their existing behavior.
Configuration synchronization provisions the phone's execution resources; it does not import
Team conversations or grant access to Team execution.

## Feature Map

| Feature | Current behavior |
| --- | --- |
| Entry | Team Agents appear in the phone drawer and wide-rail chat-header switcher with a cloud mark (`Team` / 团队 tab label aligned with desktop `agent.remote_team`). The `Team` tab on `/agents` requires an enterprise context and at least one visible Agent. A transient failure can keep an already-selected tab open for retry. |
| Directory | The catalog refreshes Agent metadata on each list query. Opening an Agent's sessions reuses a ready directory. The Team Agents tab labels Agents that are preparing, stopped, or failed. |
| Personal sessions | List and create on the user's first send (or header new-chat draft); selecting an Agent never creates a session automatically |
| Chat | Text, reasoning, tool progress and results (inline or deferred chunked reads for truncated tool inputs/outputs), `live` and `queued` entries, cancellation, failed runs, and web-view placeholders for images, files and artifacts |
| Live updates | Incremental SSE events (`protocol=v2` with `after` cursor, plus v1 `snapshot` fallback) while the selected session runs; foreground/reentry reads the server again while preserving earlier pages when contiguous |
| History pagination | Requests `?protocol=v2&before=...` pages on `loadOlder` when `before` cursor is returned |
| Send | Text only, enterprise limit 16,000 UTF-16 code units; one submission per session at a time. Sending clears the composer optimistically and shows the user bubble and pending assistant indicator immediately, handing off the created session and live observation handle without a loading cover, skipping the pre-send view fetch when session creation already proves sendability; rejected, failed, or uncertain sends roll back the optimistic rows and restore the text. |
| Uncertain send | Keep draft and request identity in memory; another submission requires an explicit duplicate warning |
| Stop | Send a cancellation signal; only a subsequent server snapshot establishes terminal state |
| Approval / clarification | Hermes plus server authorization; match the current pending ID and request ID |
| Delete | Ready Astra targets with explicit `canDelete` support single-session deletion. Deleting the viewed session opens a draft for the same Agent. An unavailable session can offer the same action when its Agent is still visible. |
| Details | The chat-header Agent pill and the detail button on each Team Agents row open the same read-only Model, Skills and MCP sheet. |
| Usage | Render model, tokens and timing only when the server supplies them |
| Community Team | Adapter boundary available; no speculative endpoints or credentials |

There are no Team attachments, local workspace/tool actions, Agent editing, transcript export,
translation, durable input recovery, or push notifications in this integration. Session views and
SSE subscribe use `?protocol=v2` (and `after` cursor on stream reconnect) with legacy v1
`snapshot` fallback, support `before` cursor history pagination (`loadOlder`), and fetch truncated
tool inputs/outputs on demand through `/entries/:entryId/parts/:partIndex` (8 MiB response limit).
The wire protocol projects image, file and artifact parts into localized placeholders with optional
names and a prompt to view on the web. Unknown future part types are ignored. Their positions
remain reserved in the server message so the surrounding text and tool identities stay stable.

The composer explains read-only channel conversations (`channel`), Agents that cannot receive a
message (`agent-not-ready`), and pending approvals or replies that cannot be given on Mobile
(`awaiting-response`). An uncertain send takes precedence so its duplicate warning stays visible.

Accounts without an enterprise context and directories that are empty or inaccessible do not show
the Team Agents tab. The drawer's Agent groups and the unified picker show a retry notice for
transient catalog failures alongside the local Agents. An unauthorized or retired source hides the
notice. Sidebar session badges use only already-observed in-memory sessions. They reflect running,
awaiting approval, awaiting input, and failed states without opening a session or network stream.

## Identity And Data Lifetime

`AccountRuntime` exposes a backend-only enterprise context. Its key includes the active profile,
service address and sign-in generation. Successful reauthentication replaces that generation even
when the same profile remains open. Sign-out withdraws the context before awaiting network or
credential deletion. Token rotation keeps the same generation.

Team requests check their captured context before and after token/network reads. The adapter reuses
`createEnterpriseSession` to capture the login for credential reads and refusal callbacks, so a late
401 or 403 cannot refuse a replacement login. Private request replay retains the existing account
transport behavior. SSE binds the same context and rejects redirects.

Team content, titles, tool data, drafts and uncertain submissions are memory-only. They do not enter
SQLite, MMKV, the desktop command journal, local input history, backups or translation/export caches.
Catalog query keys include the context. Account replacement cancels and evicts old queries, and
removed targets lose their visible transcript. The directory's server `portraitId` determines
whether a raster portrait is fetched or reused. Portraits are warmed through four runtime slots and
published to the list, switcher, drawer, detail sheet and chat as data URLs kept only in memory. A null ID,
changed ID, removed Agent, or ended sign-in generation invalidates the corresponding portrait.

Route disposal or backgrounding releases observation, never remote execution. A submitted request
may settle after its route has gone; it can clear only its matching draft in the original context.
An account replacement aborts reads and streams, retires old handles and clears all Team memory.
App restart reads server history and never automatically resubmits a remembered input.

## Enterprise Protocol

The adapter uses the current account's enterprise API address and product/private token. Ordinary
REST uses the shared HTTP client and enterprise request wrapper; SSE uses `expo/fetch` with a
45-second heartbeat deadline, bounded frames and reconnect backoff. Unknown runtimes get no actions.
On SSE HTTP 401, a private deployment rotates the token and reconnects once. A second 401 reports
sign-out. A cloud SaaS refusal retires the captured context immediately.

Astra may retry a submission only after the server declares `idempotentSubmit`, querying the
original request returns `missing`, and the retry retains the exact original request ID. Hermes
does not automatically resend: its accepted stream ID can differ from the client request UUID.
HTTP refresh after an explicit 401 is distinct from retrying a network-ambiguous submission.

All remote tools cross `ConversationMessage.tools` and inline readonly resource values, including
an empty tools array. Tool names and paths never select a local file, MCP or Agent-management
renderer. Details are parsed through a field allowlist and never invoke the local Agent editor.

The target deployment must expose the matching `/ai-employees` endpoints and personal-session
authorization. Portraits and usage fields are optional enhancements. Source compatibility does
not establish that a particular deployment has enabled those endpoints.
