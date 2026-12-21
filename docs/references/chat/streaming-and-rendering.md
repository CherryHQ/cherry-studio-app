# Chat Streaming And Rendering

> Status: as-built.

This reference describes the implemented local Agent Session stream, transcript window, live
projection, and rendering boundaries. Remote chat/sidebar now reuse the consumption boundary; see
[Service Dependencies And Ownership](../remote-access/service-ownership.md). Terms follow [Domain Language](../domain-language.md)
and [Cherry Agent Protocol](../agent/agent-protocol.md).

## Principles

- `MobileAgentHost` owns execution, normalized protocol events, and durable terminal state.
- The frontend reads persisted transcript pages through the Data API and observes only live state
  through `Backend.agent`.
- Streaming deltas stay out of React Query. They are composed over persisted rows by stable message
  id at the chat presentation boundary.
- Render components do not write SQLite or consume Pi/provider SDK event shapes.

## Host And Runtime Boundary

`MobileAgentHost` is an application-owned `AgentProtocol` implementation. For each Session it:

- allows at most one active turn;
- reserves the user message and assistant placeholder before execution;
- normalizes Runtime text, reasoning, tool, approval, error, and usage state into Agent protocol
  values;
- publishes durable facts only after their store transaction commits;
- emits ephemeral streaming deltas without persisting every token;
- finalizes the assistant message and turn before publishing terminal events.

Version 1 routes the local execution target to Pi. The Agent client branches on protocol
capabilities, never on Runtime identity. Attachment admission is capability-driven: the composer
imports managed images, while the Host revalidates authoritative metadata and resolves bounded
managed image or text input before execution.

Expo's native fetch support provides streaming responses in the tested app runtime. AI SDK
provider packages use their compatible runtime fetch and stream incrementally without a
provider-wide shared transport adapter. This stream path remains independent of the Axios-based
external-service request/response infrastructure under `src/backend/services/http`; neither
transport is a global replacement for the other.

## Model Streaming Setting

The model's **Supports streaming output** setting controls the provider wire request. During each
`piModelResolver` resolution, the effective app model's `supportsStreaming: false` becomes the
required internal binding field `shouldStream: false`; true or an unset value streams. Cloud
models always stream, regardless of the stored model setting. OAuth bindings carry the same flag
without relying on request parameters.

Finite requests are supported for OpenAI Chat Completions, OpenAI Responses, Azure OpenAI
Responses, Anthropic Messages (including Vertex), Google Generative AI, and Google Vertex. The
fetch adapter requests a finite response and waits for the complete JSON body and EOF before
translating it into Pi events. Durable conversations publish the settled response as one
snapshot. Key failover and the existing response deadline remain outside the adapter.
Incomplete body bytes do not count as stream activity.

The Codex subscription transport requires streaming and rejects finite mode before dispatch.
A provider that returns SSE in finite mode or explicitly requires streaming in an HTTP 400 or
422 rejection produces the same non-retryable error asking the user to turn streaming on.
For finite OpenAI Chat Completions, the resolved Pi model sets `compat.supportsFinishReason` to
false because third-party endpoints may omit `finish_reason`. Pi then derives `toolUse` or `stop`
when the reason is absent and still honors a provided reason; the fetch adapter does not invent one.

## Frontend Observation Boundary

The main stack's `ChatProvider` (`frontend/features/chat/runtime`) owns the local
`AgentSessionChatClient`. `useLocalConversation` subscribes to the client for the route's Session
and projects that state into the shared Conversation snapshot through `useSyncExternalStore`; the
app-shell `ConversationProvider` owns only the catalog sources. The client:

- installs the atomic `observeSession` snapshot before applying events queued during observation;
- applies `part.add`, `text.append`, and `part.replace` deltas to the live message projection;
- exposes active-turn status, pending approvals, and the entering user-message id through narrow
  selectors;
- releases the Host observation once both the final screen subscriber and pending admission have finished;
- replaces observed Session state from a fresh snapshot when the app returns to the foreground.

Selecting an Agent opens an isolated Draft composer and does not create a Session. The first send
calls `startSession`: the Host completes write-free turn preparation, then atomically creates the
Session and reserves its first user/assistant message pair. Only after that succeeds does the client
install an observation snapshot and replace the Draft route with the durable Session route. The
snapshot hands the first user/assistant pair directly to the message list, so the initial history
query does not put a loading cover between send and streaming output.

## Transcript Window And Live Projection

The message list receives a chronological presentation sequence from two sources:

1. `/agent-sessions/:sessionId/messages`, a newest-first cursor API whose pages are reversed into a
   chronological transcript window.
2. The live Agent snapshot/events, which contain the active user/assistant rows, deltas, and
   approvals needed before the next persisted read settles.

`localConversationView` maps protocol parts and statuses into `ConversationMessage` values using
`agentMessageProjection`. `useAgentMessageHistoryWindow` owns the Session-keyed infinite query,
older/newer pagination and its Query cache lifetime, so leaving and re-entering the chat within the
five-minute freshness window shows the loaded pages again. `useLocalConversation` merges that history with live rows by message id and
hands each persisted page back to the client, which drops live copies once they are persisted.
Older search windows exclude live rows until their newer edge reaches the current transcript. The
renderer receives presentation values rather than protocol DTOs.

When a message is finalized, the frontend invalidates the transcript query in place; a created
message is already visible through the live projection until then.
When a turn reaches a terminal status, it also invalidates Session list/detail queries. Stable
message ids keep query refreshes from creating duplicate rows. The desktop route has a different
problem, a history revision that lags the live stream, and keeps its own revisioned window and
presenter under `frontend/appShell/conversation/remote` and `features/chat/remote`.

## Approval And Cancellation

Pending approvals come from the client's live Session snapshot/events. The local projection
exposes each one as an interaction with an inline input and a bound response action; that action
revalidates the approval, turn and input identity before calling the local protocol.
`ConversationInteractionHost` renders the same interaction shape for both sources. A terminal turn clears
pending approvals. Explicit stop reaches the Session's cancellation action; the local composer
calls the client directly for the same operation.

## Persistence And Recovery

- Streaming deltas are ephemeral; a fresh observer receives the accumulated streaming message in
  its snapshot.
- The mobile UI releases Session observations while backgrounded. On foreground it restores each
  visible Session from a fresh Host snapshot before consuming new events.
- Terminal messages, parts, errors, and usage are durable transcript facts.
- Route unmount removes the observation but does not cancel a Host-owned turn.
- On process start, unfinished local turns reconcile to `interrupted`; Version 1 does not resume
  execution.
- Background execution is not guaranteed across OS suspension or process termination.

## Rendering

- Keep previously visible text readable as the answer grows. Measure first readable text,
  stability of existing lines, and exact agreement with the final message separately.
- Local and cloud model sessions (`AgentSessionChatClient`), enterprise team streams and desktop
  sync share the text publication policy in `shared/utils/scheduling.ts`. The opening burst of an
  empty part publishes on the next timer turn. Subsequent updates use one millisecond per
  150 characters of that part, clamped to 32–48 ms from the last publication. Idle time
  counts toward the interval. A new part can advance a pending deadline and never postpones
  it. These intervals bound deliberate waiting, not network or native layout time.
- Only presentation is batched. Team events update the transcript immediately, and desktop
  applies and acknowledges batches independently of painting. Structure and completion bypass
  the text timer. A full local message supersedes its own pending deltas.
- Native GFM streaming keeps progressive parsing and paints text and blocks at full contrast.
  During an iOS text render only the latest waiting input is retained. Explicit clears, style
  changes and finalization supersede outstanding work. A failed parse keeps the last good view.
- In a streamed chat reply, keep completed prose in stable native views. After 4,096 UTF-16
  code units, wait for a blank line after plain prose or a closed top-level code fence and
  the start of the next block. Skip the entire fence when looking for boundaries. Leave possible
  references, HTML, formulas and ambiguous or open fences together with the remaining text.
  Each mounted answer reuses completed pages only while the source text and the boundary still
  match. An edit or truncation rebuilds from the first changed page. Only the tail stays
  in streaming mode. The [streaming replay](../../../packages/ui/stories/README.md#streaming-replay)
  measures repeated renderer input and visible stability.
  Selection is local to each native view. Message actions and persistence
  still use the complete source. Repeated height notifications for the same list and size
  do not request another scroll to the bottom.
- Text and reasoning remain Markdown-capable shared message parts.
- Reasoning list messages carry only their identity, state and content availability. Pressing the
  status expands an on-demand plain-text reader in `MessagePart.TextBody`'s 192-point virtualized
  preview viewport. Tapping that viewport opens the shared detail sheet with complete Markdown;
  native background-press recognition cancels taps during scrolling and momentum stops. Inline
  text disables partial selection, leaving full reading to the sheet. Both readers load text only
  while mounted. The open sheet updates independently of list visibility and stays open when the
  process folds or a streamed part receives its committed identity.
- Each text or reasoning part leaves native streaming mode when its own state reaches `done`,
  even if the turn continues with tools or another part. Turn completion, cancellation, and failure
  also end streaming mode. This releases pending Markdown tail blocks and finalizes layout without
  remounting a renderer that has streamed.
- The shared tool renderer displays structured tool state. `ConversationInteractionHost` selects
  the active request above the composer. For local approvals, `LocalApprovalDock` submits the
  decision and `ToolApprovalContent` renders the expandable input details.
- File-tool input appears inline in the message list while it is generated. `write_file` previews
  `content`; `edit_file` previews `new_string`. The tool's complete input remains authoritative for
  execution and saving.
- Before preview coalescing, Pi parses each growing tool-argument prefix. The Pi AI patch lets
  native `JSON.parse` close incomplete string values in root objects, avoiding JavaScript escape
  repair and partial-parser scans for the common file-content path. Other shapes and malformed
  input retain the existing fallback parser; complete arguments keep their original values.
- Opted-in tool previews are coalesced in Pi at 150 ms, bounded to the latest 8,192 UTF-16 code
  units and 60 lines, and emitted as `tool.input.preview`. The Host retains the bounded preview in
  its snapshot; preview events do not request transcript persistence or background-reply updates.
- The chat client routes preview events to the matching content subscriber without replacing the
  live message/list projection. Final input and interrupted snapshots supply the settled preview.
  The inline region has a maximum height; large previews identify their content as the latest
  generated portion. The full output remains in the managed file.
- Code previews use CherryUI's existing native Markdown renderer. Their code fence stays open
  during generation so native progressive mode defers highlighting until input completes.
- File-input generation uses static tool titles because the adjacent content already shows live
  progress. This avoids a continuous masked-gradient animation beside the updating preview;
  actual tool execution retains the running title animation.
- File and error protocol parts map to the existing focused renderers.
- User and assistant messages use the same `MessageList` surfaces as persisted history; system
  messages are omitted from the visible conversation list.

## Current Non-Goals

- Attachment submission while the Host capability is false.
- Follow-up queues, steering, autonomous turns, or more than one execution per turn.
- A general-purpose token store or per-token SQLite checkpoint scheduler.
- Background continuation or recoverable stream resume.

## Acceptance

- A Draft creates its Session and first message pair atomically; failed admission leaves no Session.
- The first observation snapshot recovers output produced between Session start and route subscription.
- A fresh subscriber recovers active output and approvals from the Session snapshot.
- Persisted and live rows merge without duplicate message ids.
- Older transcript pages appear in chronological order.
- The same Session cannot start a second active turn; different Sessions may run concurrently.
- Route unmount does not cancel a turn, and foreground refresh replaces stale live state.
- Text, reasoning, tool, approval, error, and terminal status parts render through shared chat
  surfaces.

Context usage reflects the latest measured request input, not the generated reply, unsent draft, or later compaction. Publication and history updates refresh the selected branch measurement. The newest terminal assistant and visible model determine ownership; incomplete history windows and model mismatches make it unavailable rather than reviving an older answer.
