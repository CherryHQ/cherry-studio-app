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
