# Video Studio

Create shots on a canvas, connect managed files to input slots and keep editable boards in the file
library.

## User Entry

- In Drawings, leave selection mode and choose Video Generation (`testID:drawings-video`). On
  `testID:video-home`, open a saved board or `tap testID:video-new`.
- On `testID:video-canvas`, `tap testID:video-add` and `tap testID:video-add-draft`. For a
  text-to-video draft, `fill testID:video-prompt`. Choose a configured generation model with
  `tap testID:video-model` to see its available modes and inputs.
- Use the asset picker (`testID:video-assets`) to add media, or start from a role in the editor to
  connect a specific frame or reference.

## Verification Driver

- Walk through the above steps with `agent-device` on a development client. Use managed sample
  files and stop before sending requests to providers.
- Focused Jest suites cover document editing and storage.
  - `pnpm test:app -- src/frontend/features/videoStudio/utils/__tests__/board.test.ts --runInBand`
  - `pnpm test:app -- src/backend/services/videoBoards/__tests__/videoBoards.test.ts --runInBand`

## Observable Acceptance

- Move a node without panning the entire canvas. Pan empty space, zoom and refocus a node. The
  connected role should still point to the selected asset after undo and redo.
- A model that accepts video in chat but cannot generate video is absent from generation choices.
  Switching the studio model leaves the chat model unchanged.
- Save a named board, return home and reopen it. Check the prompt, node positions, model selection
  and connections. Leaving with unsaved edits requires a decision. When a previous file cannot be
  replaced, the edited document should remain available to save as a copy.

## Known Pitfalls

- A `.cherryboard` file describes a local workspace. It references library IDs and contains no
  original media bytes. Removing a source file can make a saved board incomplete.
- Opening a draft or undoing an edit must never queue a provider request. Do not infer support
  for a specific input role from the model's display name.
