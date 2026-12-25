# Chat Workspace

This module owns Agent Session workspace orchestration: structurally shared runtime message
projection, older-message loading state, initial restore cover, message actions, and composer
placement. The standard list lives in `@/frontend/components/Message`. The development-only
NSH reader draws its own rows from the same conversation state.

## Public Interface

- `ChatWorkspace` is exported from `index.tsx` for Agent Session screens. It receives the shared
  Conversation snapshot, the reconciled message rows and a history window; each source reconciles
  live rows with history before handing them over. Local chat supplies the exported
  `AssistantMessageUsage` through its `renderUsage` slot; remote chat supplies
  `RemoteAssistantMessageUsage`. Both compose the same button and detail view. Only the local
  adapter reads the mobile usage ledger; the remote adapter presents the host-owned snapshot.
- Internal workspace pieces should be imported through relative paths inside this module.
- The composer placement itself is not here — `ChatScreen` keeps the shared composer in normal
  parent flow, while CherryUI owns reusable keyboard and safe-area behavior. This module only
  connects the remaining list geometry to Chat.

## Organization

- The [high-performance message list](../../../../../../modules/nsh-transcript/README.md) is a beta
  option in General settings. `ChatScreenFrame` keeps the NSH list alive across conversation and
  history changes. Both lists reuse scroll memory, message state and toolbar decisions.
  `ChatNshMessage` binds visible and prefetched data to the existing actions. NSH draws the
  message rows directly, including streaming Markdown and the toolbar.
  [NshCard](components/NshCard/index.tsx) binds each local card to the current conversation.
  [GenerativeUI/nsh](../GenerativeUI/nsh.tsx) supplies the presentation for that card while the
  shared OpenUI controller owns validation, saved inputs and submission.

- `components/` contains loading, cover, and the message action toolbars (`UserMessageToolbar` and
  `AssistantMessageToolbar`). `ChatScreen` mounts the composer session directly because it owns whether the
  input exists and must keep that session outside its session/empty-state branch.
- `context/` owns message copy/share/edit actions and toolbar state/actions. Dynamic
  copied/busy/enabled state is consumed only by toolbar leaves,
  and the virtualized list and expensive message body do not subscribe. Action handlers read the
  latest transcript and snapshot when invoked, so their identities change only when an action's
  availability does, not on every streamed update.
- `context/` also owns each row's conversation state beyond its list item: tool calls, attachments,
  and the timestamp boundary. Rows subscribe to it by message id and only rows whose state changed
  are woken. The list's `extraData` carries only list-wide presentation, because changing it
  refreshes every mounted row.
- `hooks/` owns the cover handoff after the list controller completes initial restoration.
- `utils/` contains pure helpers with co-located tests, including copyable-text projection.

Fork provenance stays on the Session, not in persisted Messages. When the copied boundary Message
is present in the paginated window, `ChatWorkspace` inserts a presentation-only system row after it;
until that boundary loads, the divider remains absent rather than attaching to a page edge.

Every successful local answer offers **Edit reply** in its toolbar menu, which opens the
`/edit-reply` page owned by `features/chat/editReply`. The page lays the answer out in transcript
order: prose between tool calls and the final result are editable cards, while reasoning and tool
groups stay read-only rows. It loads the answer once, keeps its drafts while the transcript moves
on, and saves only changed parts with their original text as an optimistic guard; a conflict keeps
the drafts. The transcript updates through `message.edited`; later answers stay as they are.
Busy/queued Sessions disable the menu item, and remote sources do not offer it.

Several answers to one question are equal-height cards. Swiping settles on an answer and shows it,
so the next message continues it; only the reader's own swipe chooses, never a scroll that ends
after layout. A card previews the result text the full answer shows outside its process, with
citations resolved as in the answer, and names its length when it folds. For local interactive
results, its read-only preview follows in-memory edits to that answer until eviction or app restart. The full reader
owns the native controls. The shown answer uses the composer for its running state and stop action; other cards show their own running or failed state.

Tapping any card opens that answer in full over the whole screen: the model and the answers' dots
stay at the top, the answer's toolbar at the bottom, and there is no composer. Swiping across moves
to another answer, which becomes the shown one; closing (the close button, pulling down past the top
on iOS, or Android back) returns to the transcript with that answer's card shown. The layer is a
component inside the workspace's providers rather than a route, so menus, sheets and toasts portal
above it as they do over the transcript. Android back belongs to it only while the chat is focused;
a route pushed over the chat, such as settings from a permanent sidebar, keeps back for itself.

`AnswerCarousel` owns the folded card, compact navigation and full reader. The workspace supplies
translated labels, message content, toolbar actions and the branch selected by the transcript.
`FullScreenLayerHost` and the coverage hooks are shared through `@cherrystudio/ui/layout`.

The layer grows from the card's frame and shrinks back onto the shown card on the shared settle
spring, which starts from rest and lands exactly without overshoot. Its content lays out once at the
final size, before the motion starts, and is clipped by the growing frame; near the card the
frame and its text fade together into the card's own text. On iOS, past half of the motion the screen
hides its native header and floating dock and raises the workspace region over the composer
(`FullScreenLayerHost`); shrinking below half returns them, so they appear within the motion.
Android draws its header and composer in the app, so the region reaches over the composer and hides
the floating dock from the start while the header fades with the motion's progress on the UI thread;
on close, the floating dock returns as soon as the layer shrinks below half while the host stays
elevated until the closing settle spring finishes, so nothing on screen re-lays out mid-motion and
the region is released before the closed layer is removed. The closing settle spring uses a tighter
energy threshold so it finishes on visual arrival rather than lingering in an invisible tail. A new action takes
over from the current progress. With reduced motion the layer switches directly between its settled states. The
transcript keeps its size and header inset throughout, so nothing under the layer moves.
While the workspace is elevated, the transcript is clipped above the measured composer footprint
without resizing its viewport. The shrinking answer and fading scrim reveal the mounted composer
during closing rather than leaving its area blank until the layer is released.

Message rows do not attach a long-press context menu; long-pressing text belongs to native text
selection. With message actions enabled, settled user messages render `UserMessageToolbar`
right-aligned beneath the bubble (sharing one row with the question branch pager when sibling
versions exist), exposing copy (when copyable text exists), edit question (when editable and text
exists, disabled while the Session is busy or cannot accept edits), and share. Pending messages,
preview mode, and share-selection mode hide the toolbar.

Deleting a turn is a toolbar action on the assistant toolbar. It shows on any row that carries a turn
id — a synthetic divider or a send that has not been reserved yet has none — and it confirms
destructively before removing the pressed answer together with the question that produced it: a
transcript replays tool calls paired with their results, so half a turn is not replayable. The button
is disabled while the Session is busy, like retry, because a running turn's rows must not disappear
underneath it.
For a question with multiple answers, the existing delete action targets the pressed answer and
its descendants instead. Its shared question, sibling answers and independent fork Sessions remain.
Single-answer deletion keeps the existing turn-removal behavior and confirmation presentation.

Settled user and assistant rows keep attachments and action buttons as independently accessible
controls outside message text nodes so screen readers can reach each control directly.


## Message translation

The assistant toolbar offers translation for complete, successful text answers. It extracts only
answer text and code parts; reasoning, tool output, errors, and existing translations are excluded.
Before a translation exists, pressing translate in the toolbar's more menu opens the shared
language selection bottom sheet with no language preselected. Choosing a language starts
translation through `Backend.translation` with the configured translation model
(or the default model when unset).
Dismissal makes no request. Each answer owns its chosen language, independently of the app language
and other answers. Only the local Agent screen enables message translation. Remote conversations
provide no translation action or translation state provider.

`translation/MessageTranslationStore` owns requests for the open Session, independently of virtualized
row lifetimes. Button and result subscribe by message ID, so streamed translation does not rerender
the transcript or original Markdown. The toolbar's more menu toggles an existing translation,
and the translation footer provides a quick-collapse icon. Folding removes the complete result
block while preserving its cached content and any in-flight request. The block has a plain separator
without a duplicate title or language heading. Its footer aligns icon-only copy, language selection,
cancel, retry, and collapse actions with the original message toolbar. Choosing a language restores
its cached result or starts translation when none is saved. Copy includes only the active translation text. Sharing
uses the original message's share action and selection page. Opening sharing captures the current
text and language of each expanded translation; folded translations are omitted even when cached.
Image, HTML, and Markdown include the captured translation beneath its selected original message,
independently of the thinking-content switch and with the existing watermark preference. Switching to a
saved language makes no translation request. The block is excluded from the enclosing message menu
and background press target, so
holding its Markdown selects translated text; scrolling and control taps remain
owned by the existing list and CherryUI controls. Leaving the screen cancels in-flight requests. A changed, retried,
removed, or incomplete source cannot accept a late result.
Choosing a different language cancels that answer's previous request and rejects its late chunks
and result. Retry uses the chosen target. Changing the app language does not change translation
targets or cancel requests; the transcript and reading position stay mounted.

Successful results live in the owning `agent_session_message.data.translations`, beside `parts`:
`{ sourceHash, results: { [language]: { content, createdAt } } }`. History and selected-message reads
include these reading aids with the message; there is no translation table, per-row hydration query,
or count-based eviction. The message-scoped Data API mutation merges a completed language inside a
serialized write transaction, after verifying the Session, message role, terminal status and exact
source hash. Other languages, parts, statistics and conversation activity are preserved.

Truncated, failed and cancelled results are never saved. Retry admission retains saved translations;
on successful settlement, the message store removes them only if the translated source text has
changed. Different reasoning or part IDs do not invalidate identical source text. A changed, removed,
retried or incomplete source still cancels in-flight work and rejects its late chunks and result.
Forking copies translations with the message data; deletion, database backup and restore follow the
message's existing lifecycle. Display readers isolate invalid translation metadata from the original
message. Canonical source extraction is shared with the persistence writer, and Runtime history
assembly reads only the original parts. Skill document translations keep their separate UI cache.

Selecting a previously translated language restores a matching result without another request.
Reopening the Session displays the most recently generated language in a folded state. The current
language and disclosure state belong to the open screen. Translation never adds a turn or changes
original-message copy, usage statistics or model history.

### Assistant toolbar customization

`ChatMessageActionsProvider` reads `ui.chat.assistant_toolbar_actions` once for both local and
remote conversations and shares the normalized configuration through its state context. The
preference is included in backups and inherited by new profiles. Message rows render configured
pinned and overflow actions in order, preserving message-specific availability and disabled states;
unavailable pinned actions leave their slot unused rather than promoting overflow actions.

The overflow menu always ends with a separate **Manage** action. It opens the provider's single
`AssistantToolbarManageSheet`, which previews the toolbar and uses CherryUI `Sortable` for
within-section ordering. Pin/unpin and reorder changes persist immediately with optimistic
preference updates; failed writes use the preference client's rollback and show a danger toast.
There is no Save button. At most five actions can be pinned, and Delete stays locked at the end
of the overflow actions, before Manage.
