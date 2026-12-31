# Video Studio

A board is an explicitly saved, versioned library document. Its `.cherryboard` file contains
editing decisions, positions, media roles and clip ranges in milliseconds. The board never
owns the referenced files. Saving uses the current file version as an optimistic guard. A stale
editor may save an independent copy. Opening a newer format leaves the original untouched.

## Ownership

- `VideoBoardSchema` validates the document and its dependency graph. Loading a document cannot
  enqueue work. An unavailable file remains a reference until the user chooses a replacement.
- `utils/board` edits nodes, slots and prompt links. The board permits incomplete drafts.
  `recipeRequest` projects an explicit request without node IDs. The shared capability rules decide
  whether that request can be submitted. Submitting freezes the current prompt and input identities.
- `utils/document` owns undo and redo across local edits. A submitted run establishes an undo
  boundary. Moving or removing a card never cancels work, trashes a file or changes the receipt.
- `useVideoTasks` observes the newest retained attempt for each intent. `useBoardReceipts`
  independently reads successful work, including work whose job was cleaned up. Only a matching
  receipt supplies a generated output. Its input membership cannot reconstruct slot order.
- `Backend.videoBoards` reads and writes managed documents. `Backend.videos` controls billable
  operations and local observation. See the [recovery policy](../../../../docs/references/job-runtime.md#video-generation).

## Workspace

The router opens one session. The screen assembles its local back stack, document and user actions.
Navigation only keeps presentation state such as the camera. The document stores edits and clears
undo history on submission. A name change updates the board title, saving a copy creates another
independent library document. Discarding a draft never deletes imported library files.

- `useCanvasActions` maps a gesture or the equivalent list action to an edit. `utils/links` checks
  compatible roles and the entire proposed graph before it changes the document.
- `VideoEditor` combines the common model picker, role slots and optional timed directions.
  Changing models preserves unsupported inputs for explicit review. A shot's stable local ID
  survives reordering and is removed when creating a request.
- Reference images are ordered in the draft. Reordering leaves sound inputs in place. A
  replacement targets the previous role and file ID, so a stale picker cannot overwrite a
  different reference. Asset preview carries the original destination through confirmation.
- `useAssetGallery` joins file-library pages or successful creation records to cached previews.
  A thumbnail is never proof that a source can still be sent. `useAssetImport` admits selected
  files via the existing library importer and only attaches managed identities to the board.

## Dialogue and composition

`useStudioSession` wires the current document, presentation stack, task reads and commands at the
route boundary. The canvas, asset browser and take view each consume their own subset. Dialogue
uses the shared Composer draft and dictation lifecycle. The application asks before using the
selected language model. Its `videoPlanning` service validates an exact text-only input and has
no access to jobs, uploads, attachments or previous messages. Direct creation skips that service.

Accepting a plan creates an ordinary video draft that carries the original idea separately from
the editable prompt. The dialogue history is a view of those nodes. Files are matched only by
managed identity. One or two explicitly ordered image selections become editable keyframe slots.
A larger set or a sound reference selects reference mode. Unsupported combinations stay visible
until the user resolves them. Only `ReviewSubmission` can start a paid generation.

## From an idea to a file

The [feature map](../../../../docs/features/video-studio.md) covers the user paths and device
checks. The public workflows are listed in the [backend contracts](../../../shared/contracts/README.md).
The following flow keeps the editing surface replaceable.

```text
Drawings or file image viewer
  -> video-studio route -> useStudioSession
     -> dialogue / MediaBoard.Freeform / list -> document edits -> videoBoards -> file library
     -> review -> videos -> video.generate -> provider session -> managed output -> creation
     -> storyboard -> videoEditing  -> managed still or movie
                   -> videoTransfer -> temporary share artifact
```

| Question | Authoritative owner | Consequence |
| --- | --- | --- |
| Which model can execute this request? | [Capability rules](../../../shared/utils/videoCapabilities.ts) and the enabled provider resolved by the AI service | Video input in chat alone grants no generation capability. The backend rechecks the selected route. |
| What did the user edit? | [Board schema](../../../shared/data/types/videoBoard/index.ts) and the in-memory document until explicitly saved | Roles, positions, alternate takes and trim decisions stay in the board. Reopening never schedules work. |
| Was a request accepted? | [Video job](../../../backend/services/videos/tasks/generate/index.ts) checkpoint for that intent | A known provider task can be polled. Unknown acceptance requires the user to check the provider before deciding on a new request. |
| What completed? | [Creation service](../../../backend/data/services/creation/index.ts) and live library references | The task list can expire independently of the history view. An output thumbnail alone cannot establish authorship. |
| Which frame, clip or file will be used? | The selected managed file ID and a fresh library lookup | Missing media stays visible as unavailable. An edit or extension sends the full reviewed source file, even when a local timeline references a shorter range. |

The [desktop video proposal](https://github.com/CherryHQ/cherry-studio/pull/16208) at
`c64578706f` provides the receipt and provider reference. Migration
[0030](../../../../migrations/sqlite-drizzle/0030_creation_receipts.sql) preserves mobile painting
nodes under `painting_node` and uses `creation` plus `creation_file_ref` for successful results.
Both successful paintings and videos use those tables. The `input` and `output` rows establish
membership. They carry no order, keyframe pairing or timeline metadata. When the board and job
are unavailable, `ReceiptRemix` asks which inputs to reuse and in what roles. History removal
rejects live jobs and painting-owned receipts and leaves managed files intact.

## Submission and recovery

1. `proposal` resolves current linked text and strips local node and shot identifiers. Each
   candidate receives a new intent ID. `ReviewSubmission` shows the destination, media and
   request count. The backend checks actual inputs and binds the review to the request and
   serving account. Unknown charges must remain explicit. A text plan, a painting and a video
   are separate operations.
2. `enqueueReviewed` stops at the first admission failure. For example, if the second of three
   shots fails admission, the first is a submitted take and the other two remain drafts.
   `recordSubmissions` creates sibling nodes for multiple accepted candidates. The job remains
   visible in Tasks even if the user closes the screen before saving the board.
3. The [job recovery policy](../../../../docs/references/job-runtime.md#video-generation)
   determines which network operation is safe after interruption. A task with an unknown POST
   result cannot be replayed automatically. Downloads adopt committed reservations, repair a
   missing slot without shifting later results, then write a single receipt for that intent.
   Only a retained job can supply the remote ID for continuation.
4. `CreationService` publishes changes after a successful write. Refreshing history consults
   those records independently of the canvas. Copying a take starts an editable sibling. Removing
   a card, removing a receipt and deleting a library file have different lifetimes.

## Local editing and sharing

A storyboard entry is a pending node or an explicitly adopted clip. A generated alternative
does not replace an existing cut. The player uses one segment at a time. Preview can skip
incomplete entries, while export and transfer require the entire sequence. Multi-shot prompting
describes timing to a model. Use cuts on the local timeline for explicit edit points.

- [Video editing](../../../backend/services/videoEditing/index.ts) resolves the clips again,
  validates ranges and disk space, and delegates to the native file-media module. Success
  creates a separate JPEG or MP4. The caller can cancel an active render. Native inspection,
  playback and composition require an updated development client.
- [Transfer](../../../backend/services/videoTransfer/index.ts) defaults to an edit list with
  neutral aliases. Original media, reference files and prompts have separate opt-ins. Preparing
  the artifact rechecks the inventory. The share action releases the temporary artifact in
  `finally`. This export provides a handoff format. It does not synchronize boards or implement
  an importer in desktop Cherry Studio.
- A return to the originating chat goes through the shared composer handoff and adds a draft
  attachment only. The chat owns sending the message.
