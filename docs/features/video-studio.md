# Video Studio

Create shots on a canvas, connect managed files to input slots and keep editable boards in the file
library. See [module ownership and recovery](../../src/frontend/features/videoStudio/README.md)
for the boundaries between the canvas, jobs, history and local editing.

## User Entry

- In Drawings, leave selection mode and choose Video Generation (`testID:drawings-video`). On
  `testID:video-home`, open a saved board or `tap testID:video-new`.
- On `testID:video-canvas`, `tap testID:video-add` and `tap testID:video-add-draft`. For a
  text-to-video draft, `fill testID:video-prompt`. Choose a configured generation model with
  `tap testID:video-model` to see its available modes and inputs.
- Use the asset picker (`testID:video-assets`) to add media, or start from a role in the editor to
  connect a specific frame or reference.
- In the file image viewer choose Video generation to start from a managed image. Entering from
  a chat image also preserves the destination for an explicit return to that draft.
- In dialogue (`testID:video-idea`), write or dictate an idea. Select direct drafting or review
  the separate text planning action. Use `testID:video-idea-submit` for the chosen path.
- In a configured draft, `tap testID:video-review-open`. Inspect the destination, sources, parameters
  and number of requests in `testID:video-review`. Back out before `testID:video-confirm` unless
  paid generation is in scope. A reference image request (`testID:video-image-confirm`) is separate.
- Open Tasks (`testID:video-tasks-open`) and `tap testID:video-history-open` for saved results.
  On a board with related takes, `tap testID:video-compare` to compare candidates.
- From the canvas, `tap testID:video-timeline-open` and `tap testID:video-clip-add`. A completed
  take can also enter the clip editor via `tap testID:video-use-clip`.

## Verification Driver

- Walk through the above steps with `agent-device` on a development client. Use managed sample
  files and stop before sending requests to providers.
- Focused Jest suites cover document editing and storage.
  - `pnpm test:app -- src/frontend/features/videoStudio/utils/__tests__/board.test.ts --runInBand`
  - `pnpm test:app -- src/backend/services/videoBoards/__tests__/videoBoards.test.ts --runInBand`
  - `pnpm test:app -- src/backend/services/videos/__tests__/videos.integration.test.ts --runInBand`
  - `pnpm test:app -- src/frontend/features/videoStudio/utils/__tests__/submission.test.ts --runInBand`
  - `pnpm test:app -- src/frontend/features/videoStudio/utils/__tests__/timeline.test.ts --runInBand`
  - `pnpm test:app -- src/backend/services/videoTransfer/__tests__/manifest.test.ts --runInBand`
- Native playback, inspection and encoding require a client with the updated file-media module
  and Expo Video. Verify on both platforms with a silent portrait clip and a landscape clip with
  audio. Use controlled provider fixtures for ambiguous responses and interrupted downloads.

## Observable Acceptance

- Move a node without panning the entire canvas. Pan empty space, zoom and refocus a node. The
  connected role should still point to the selected asset after undo and redo.
- A model that accepts video in chat but cannot generate video is absent from generation choices.
  Switching the studio model leaves the chat model unchanged.
- Save a named board, return home and reopen it. Check the prompt, node positions, model selection
  and connections. Leaving with unsaved edits requires a decision. When a previous file cannot be
  replaced, the edited document should remain available to save as a copy.
- In reference mode, move the third image up, replace the middle image and undo once. Verify
  that the move survives, the audio stays attached and a duplicate replacement is rejected.
  When picking from dialogue, opening a preview first must still attach the selected reference
  to the idea. It must not create an unrelated canvas node.
- Decline a prompt suggestion and keep the original draft. After a reviewed batch partially
  queues, only admitted shots become immutable takes. Opening the board again cannot submit them.
- Distinguish a known remote task in `testID:video-tasks` from a submission whose acceptance is
  unknown. `testID:video-resume` can resume polling or a download. Unknown acceptance must never
  lead to an automatic second charge.
- With the job row gone, open `testID:video-history`. A completed receipt still resolves its files.
  Choose input roles in `testID:video-remix-inputs` when a recipe cannot be recovered. Removing a
  history entry must leave its files in the library.
- Editing or extending a take creates another draft. Returning to chat (`testID:video-chat-return`)
  appends an attachment without sending a message.
- In `testID:video-trim-editor` split, trim or mute a clip and confirm. Reorder clips on
  `testID:video-timeline`. Check the cut and sound transition with `tap testID:video-preview-sequence`.
  An unfinished shot may be skipped in preview and must block final export.
- With all shots resolved, `tap testID:video-export-open`. Cancel once, then export a complete
  movie. Confirm dimensions, duration, muted sections and that the source files remain available.
  Use `tap testID:video-transfer-open` to review a separate edit list. No source bytes should be
  included by default.

## Known Pitfalls

- A `.cherryboard` file describes a local workspace. It references library IDs and contains no
  original media bytes. Removing a source file can make a saved board incomplete.
- Opening a draft or undoing an edit must never queue a provider request. Do not infer support
  for a specific input role from the model's display name.
- Stopping local work does not confirm remote cancellation. Opening edit or extend can upload the
  full source only after review and confirmation, even when a trimmed clip appears on the timeline.
- Backgrounding, locking the screen and returning during playback or encoding require device
  coverage. A network task can outlive the page. A local render is tied to its active operation.
