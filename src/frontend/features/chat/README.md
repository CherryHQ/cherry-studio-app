# Chat Screen

This module owns the Agent Session chat screen, input, live projection, and workspace
behavior. Structured message rendering is shared with painting through
`@/frontend/components/Message`.

Message sharing is owned by `share/`. The assistant toolbar opens a separate summary
selection page; confirming the selected messages opens the existing export preview. The original
message list keeps its geometry and selection does not subscribe into the chat renderer.

The local screen binds the current Session to `share/localChatShareTarget.ts` and
`quotes/localChatTurnNavigator.ts`. The former reads the saved selection and prepares its avatar
and citations. The latter carries the active branch from the turn directory into quote navigation.
Preview routes do not expose turn navigation. Remote implementations remain in `remote/`.

## Public Interface

- `ChatScreen` is exported from `index.tsx`.
- `RemoteChatScreen` and `RemoteTaskSessionScreen` are the desktop chat and scheduled-task
  conversation route entries.

## Organization

- [`index.tsx`](./index.tsx) keeps the page frame outside the chat-content route-parameter subscription. The
  header and a focused content leaf resolve their own route-derived data independently; the content
  leaf swaps the body and composer between Session and Draft targets. The Host creates the durable
  Session together with its admitted first message, and the frontend hands the accepted Draft to
  that Session without remounting the composer or message list. Navigating elsewhere still starts an isolated
  composer identity.
- `components/ChatInput/` owns the narrow Agent Protocol wrapper around the shared composer. Agent settings are
  edited on the Agent screen; image attachment admission failures restore the managed draft and
  surface a user-facing reason.
- `components/ConversationInteractionDock/` presents a pending approval, question, or declarative
  desktop form inside `ComposerDock` as a non-blocking bottom-sheet dock, replacing modal overlays so
  the conversation transcript remains visible and scrollable behind it. A collapse control folds
  the card into a compact pending banner above the composer while retaining active form and answer
  drafts across collapse/expand transitions and temporary disconnections.
  - Local `ask_user_question`, legacy desktop question forms, and declarative desktop question
    forms render as numbered hairline option lists with an inline custom-answer row; `boolean`
    fields render switches and short single-choice fields render compact segmented bars.
  - Approval requests with a collapsible `reason` field place an inline reason input beside the
    dismiss action; desktop content blocks and reviewed text diffs expand inline inside the dock card.
  - `UserQuestionSheet/` remains in use by `ChatInputPromptSheet` for composer prompt parameters
    and decision reviews with `textChanges`.
- `components/ChatWorkspace/` presents the shared Conversation read model: a snapshot, the
  already-reconciled message rows and a history window. It preserves the shared `MessageList`,
  initial-render gating and pending first-send rows. Message actions and approvals use the bound
  actions carried by those values; the page does not choose an execution implementation, and the
  workspace never receives a session handle.
- `runtime/` owns local chat: `ChatProvider` creates and disposes the `AgentSessionChatClient`,
  refreshes observed Sessions on foreground, invalidates Session queries, and supplies composer and
  navigation extensions. `useLocalConversation` projects the client state through
  `localConversationView` into the shared snapshot, keeps the Session-keyed history window
  (`useAgentMessageHistoryWindow`, cached across route changes) and merges live rows into it by id.
  Local execution settles in-process, so approvals, questions, cancel, retry, fork and delete are
  bound callbacks over the client with inline inputs; there is no session lifecycle, revisioned
  history window, operation journal or deferred resource on the local side. On first send the
  composer changes the route only after admission and carries the originating Agent across that
  handoff while Session detail loads.

Each local Session retains its composer text, attachment references and pending send in memory
across route changes. File imports continue against their originating draft. A new chat starts
with its own composer and hands it to the allocated Session on first send. Keyboard, focus and
edit presentation still follow the mounted screen.

Sending allocates the message IDs and immediately shows the question and waiting answer.
`ChatWorkspace` reconciles them by ID with admitted rows or the queue. A send that fails during
preparation restores its original text and managed files alongside any newer input. The originating
Session displays the failure when its composer is available again. Returning to a Session never
resubmits its draft. A late first-send completion only navigates if its original composer is current.

The visible, focused chat acknowledges the current completed turn through `useSessionReadReceipt`.
Previews, an open drawer, and background routes do not clear the list's unread completion indicator.

Search results may specify a message destination. The local history window opens a bounded
window around that message and supports pagination in both directions. It shows the full target
window rather than trimming it to the usual recent-message render window. Until its newer edge
reaches the live transcript, the workspace excludes live rows to avoid displaying a false contiguous
history. Sending or pressing return-to-latest replaces the window with the latest messages.
Message navigation leaves composer identity tied to the Session.

The Agent editor and chat model picker accept both text and image models. `ChatInput` owns the
selected model while its Agent update settles. It renders the text controls or the shared
`PaintingInput` controls without changing the composer Session or message list. Image sends use
`Backend.agent.startSession` / `submitMessage`, just like text sends; they never create painting
history. The Host stores outputs as assistant file parts, and the drawer opens the same Session.
Per-message image settings drive the generation placeholder even if the Agent later changes models.
`PaintingInputProvider` retains reference intent and parameter drafts in the current composer session.
Compatible models can automatically use a single successful output when next-turn input is untouched;
multiple outputs remain optional candidates. Generate-only models pause automatic references and
block incompatible explicit images. The shared input strategy owns these rules. Effective references
are submitted as file parts and stay separate from the text draft; text controls do not attach them.

## Local and remote presentation

[`remote/taskSession`](./remote/taskSession/index.tsx) opens an existing desktop conversation from the scheduled-task
route and mounts the shared remote chat with its composer. Its header keeps the task's Agent fixed.
The task list belongs to `remoteTask/`.

[`remote/conversation`](./remote/conversation/index.tsx) keeps the `/remote` route, page frame, header and composer layout. It
retains a desktop ConversationSource, opens a route Session through the remote-only hooks in
`@/frontend/appShell/conversation/remote`, reconciles live rows with the desktop's history revision
in `remote/ConversationPresenter`, and feeds the shared snapshot and rows into ChatWorkspace. The
sidebar uses the same catalog boundary. Runtime wire state and command recovery stay behind
Backend.remoteAgent; no Controller provider or Controller query keys remain.

`RemoteComposer` owns text editing, attachment staging, and registered/system workspace selection
through `RemoteComposerMenu` (reusing the shared `ChatToolsMenu` shell, `FilePickerBottomSheet`
without folder creation and capped at 8 attachments, and an overlay PC workspace picker; the
secondary toolbar shows a guidance pill only when a draft requires choosing a workspace). New
conversations call the
bound Draft start action, existing conversations call Session send, and stop targets a selected
execution. Backend journals own create/send IDs and recover pending commands silently; navigation
does not resend them. A Session or Draft holds at most one undelivered message, the latest input
the desktop rejected or interrupted, and `UndeliveredMessageRow` shows it as one line with its
reason and the action that can deliver it. Resending submits the same text through the current
send or start, which replaces the record in the journal; editing moves the text back into the
composer. A send CONFLICT resynchronizes the Session before the user resends. Input rejected before
admission never reaches the journal, so the composer restores it and reports the failure. The
initiating route hands a created Session over without remounting the composer, then releases the
start; a first send that failed after creation becomes that Session's undelivered message. Late
completion from another route cannot navigate the current view. Unsent text is persisted under its
stable source identity/grant binding, separately from the ephemeral Query scope.

`ConversationMessageContent` renders tool summaries in the shared process layout; a deferred
resource read bound to the row is resolved by the sheet that opens it, and closing the sheet cancels
the read. Attachments currently show metadata because the desktop does not provide file bytes.
`ConversationInteractionDock` handles pending decisions and questions directly inside `ComposerDock`:
it reads the interaction input (inline for local, deferred for desktop), uses the bound response
action, and collapses into a single-line banner without discarding unsubmitted drafts. Pending
questions wait behind leading approvals. Interaction docks, like composer controls, only open while
their source is current, so a disconnected or refreshing source leaves recovery controls reachable.
Known local tools use translated titles; skill creation, skill installation, and desktop dispatch
show compact summaries with full payloads expandable inline inside the dock card.

The matching desktop protocol supports question answers, denial reasons, attachments, and
system-workspace creation. Question forms consume a bound resource; responses carry complete
answers rather than a boolean approval. The default workspace is offered only when advertised; older
desktops still require a registered workspace. Local model, plugin, skill, and SSH controls remain
local.

Both sources share selection preparation and export UI through a small share target (address plus
selection read). See [Service Dependencies And Ownership](../../../../docs/references/remote-access/service-ownership.md)
for source ownership and remaining work. Local regression tests do not establish device acceptance.

Remote header Agent selection preserves the current desktop and unsent draft identity. The composer
and its persisted text belong to that draft, not to the selected Agent. Agent changes remount only
the remote execution controls, so workspace references are acquired for the new Agent. Selecting
from an existing session or an admitted start opens a distinct draft; admission is checked at click
time and navigation invalidates the old handoff immediately. Pending/uncertain operations remain
recoverable and cannot redirect the new draft when their replies arrive.

The runtime public boundary exports `selectContextUsageSource` and `ContextUsageSource` for
selecting the current working-context usage for the newest answer on the selected branch.
`useLocalConversation` exposes the Session observation's `contextUsages`, including updates after
background compaction. Persisted message token statistics do not supply composer occupancy.
