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
- `useAssetGallery` joins file-library pages or successful creation records to cached previews.
  A thumbnail is never proof that a source can still be sent. `useAssetImport` admits selected
  files via the existing library importer and only attaches managed identities to the board.
