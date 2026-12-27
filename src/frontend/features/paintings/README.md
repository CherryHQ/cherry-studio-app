# Paintings Page

This page owns `/paintings`: one immersive page for a whole painting board. The legacy
`/paintings/[paintingId]` and `/paintings/[paintingId]/conversation` routes, which released builds
linked from task notifications and the image viewer, redirect here with the same painting focused.

## Boards

A board is the long-lived canvas that threads generations together. Internally, storage persists
`creation_board` and `painting_node` rows (preserving `/paintings` routes and `paintings` module names).
Successful results join the shared `creation` history through `creation_file_ref` file memberships.
Each painting node stores its full generation recipe (`kind`, `mode`, `params`, `annotations`,
`files.slots`, optional `canvasX`/`canvasY`/`canvasW`, terminal `status: 'succeeded' | 'failed' | 'canceled'`,
and `groupId`); switching focus on `creation_board` updates `focus_creation_id` without bumping
`updated_at`. Edges are derived, never stored: within a board, a creation whose input file is another
creation's output was made from it, and an input no creation on the board produced is an "imported"
node. `utils/paintingBoardGraph.ts` builds that graph and computes left-to-right column widths and
variable node sizes via `getNodeSize`.

Every entry opens a board. A gallery card passes `boardId` and the board reopens on the node the
user last focused; a generated image in the file library or a task notification passes `paintingId`
(and `fileEntryId` for one of several images) and focuses that image. The gallery composer and a
used template start their first generation themselves and then open the new board by its
`paintingId`; `/paintings` without parameters is an empty board. The board is created by its first
generation, titled from the request (a template's title for template generations), and renamable
from the overview.

## One Page, Two Layers

A board opened from the gallery lands on the canvas; opening one image (file library, notification)
lands on that image.

- **Focus** presents the focused image on a pure darkroom stage (`bg-constant-black`) with subtle
  top and bottom edge scrims, `ScopedTheme` dark-scoped controls, a light status bar, and a floating
  dark-glass header bar. A plain tap leaves the page unchanged; tapping
  a note selects it. Long press drops a positional note (or removes the one under the finger),
  pinch and double tap zoom, and a horizontal swipe moves between the images of one generation.
  Annotation pins remain visible when zoomed (inversely scaled on screen, with hit coordinates
  mapped to image coordinates by CherryUI’s `AnnotatedImage`), and note chips indicate authored text with a dot cue. The
  header carries back (to wherever the board was opened from), the board pill (to the canvas), and
  one ungrouped menu with save (omitted for `image/svg+xml`), share, quick upscale (when supported
  by the active model), generation info, and delete-this-version. Generation info shows persisted
  parameters and offers Remix to restore the creation's mode, prompt, model, parameters, and
  annotations back into the composer. Below the image, the lineage strip shows sources, the
  current image, and what was made from it; tapping a cell walks the edge and holding one previews it
  in place for comparison.
- **Canvas** (the overview) draws every node and edge cleanly over the theme background,
  generations reading left to right in constant-area true-aspect-ratio cards. Each node is labelled
  with its generation number and model above the image, with up to a two-line prompt preview below
  it. Tap either label or preview to open the resizable generation info sheet (with selectable full
  prompt text, one-tap copy, use-request fill into the composer, and Remix); long-press the preview
  to copy the full prompt directly. The
  selected image's size tag sits below the preview. Tapping a node selects it with a crisp
  monochrome outline and its pixel size — and the composer edits that image; tapping the selected
  node opens it in focus; tapping the empty canvas clears the selection, and the composer then starts
  a new root. The overview header includes a `+` menu (`new-image` and `import-photo`) alongside
  board options. The canvas opens scaled to fit (down to 60%) or around the selection; single-finger
  drag pans with bounded inertia and overscroll snap-back, pinch zooms around the gesture focal
  point, double tap returns to the opening view, and newly added nodes pan into view. Notes belong
  to focus and are only sent from there.

The composer stays mounted across both layers so a draft survives moving around the board. The
focused image is attached as the next generation's reference (`usePaintingFocusReference`); removing
it means "generate something new" until the focus moves, and cropping (`onAttachmentReplace`)
replaces the reference or manual attachment in place. In workspace editing mode, the composer aligns
with chat via `Composer.EditorSecondary` (showing the model pill and a monochrome parameter trigger
pill), while model and full parameters open in `PaintingSettingsBottomSheet`.

The resting composer keeps the reference as a thumbnail without a remove badge. Focusing it opens
the shared full-width editor and moves references into chat's attachment area for preview and
removal. The upper-right action enlarges the same field; the board header and canvas controls stay
hidden and inaccessible through its close transition. Sending collapses the editor through the
shared send boundary.

Image-editing ratios live in a single horizontally scrolling shortcut row above the composer, with
shape previews and ratio-only labels. They follow the composer's selected model and parameter
draft, hide when references are removed or the large editor is presented, and never send directly.
Choosing one saves any selected note and prepares a whole-image request; user-authored text stays
intact, while untouched shortcut text follows subsequent ratio choices.

Sending moves the focus to the new receipt (selected on the canvas, or full screen in focus), which
shows the loader until its job finishes; the generation runs as a durable job (`defaultConcurrency: 2`),
so the user can enqueue concurrent branches and keep browsing the board. Generating and stopped
receipts keep the requested image proportions. The shared loader is a text-free holo card with a
light sweeping across it; it stops when the screen is inactive, the app is backgrounded, or Reduce
Motion is enabled. A failed or canceled generation shows an empty image frame, its persisted recipe
and brief, retry, edit-and-retry (restoring prompt, model, parameters, reference, and annotations
into the composer with a retry banner even after ephemeral job records are GC'd), and an explicit
error-details action instead of a conversation error bubble. Diagnostic messages stay in the shared
detail sheet. The receipt content scrolls above the composer when space or text size requires it.
Stopping an active generation restores the composer draft (`cancelGeneration` / cancel-to-restore)
and cleans up the canceled receipt; if it was the board's last generation, the next send creates a
fresh board on the same page. Removing a version refreshes the board and moves its focus and route to
a surviving generation.

## Notes

`usePaintingAnnotationDraft` keeps unsent notes per image and supports snapshot capture/restoration
for failure replay and cancellation. The composer has one field, so selecting a note swaps the field
to that note's text and selecting "whole image" swaps it back. Sending freezes the notes into positional
model instructions (`prompt`) and a human brief (`brief`); the board, generation info, and
accessibility labels show the brief. Notes guide the model through its reference-image contract; they
are not masks.

## Organization

- [`index.tsx`](./index.tsx) resolves the route into a board; Focus switches the workspace to a darkroom
  stage (`bg-constant-black` with dark-scoped chrome and controls and a light status bar), while
  the canvas overview, empty boards, image selection, and info sheets follow the app theme. Image
  badges and annotation outlines retain fixed contrast over uncontrolled image content.
- `components/` holds the workspace, the focus canvas and chrome, the overview and its chrome, the
  lineage strip, and the generation info sheet.
- `hooks/` holds board data, generation control, the focus reference, and annotation drafts.
- `PaintingBoardOverview` supplies localized cards and lineage to CherryUI’s `MediaBoard`, which owns
  card geometry, branch placement, and pan and pinch arbitration.
- `utils/` holds the board graph, annotation prompts, and output attachments. Change-ratio options
  live with the shared composer in `src/frontend/components/PaintingInput`.

The gallery at `/drawings` lives in `src/frontend/features/drawings`. Painting queries, the board
list, starting generations, and job observation shared with it live in `src/frontend/data/paintings`.

## Sharing

Focus More offers the current image and, when applicable, its complete generation's image group.
Overview More shares all completed output images from the board. Select images opens a separate
source-owned grid; its selection never changes canvas focus or references. The gallery offers single-board
sharing and batch selection. Shared files follow gallery, generation and group order with stable
deduplication. The board adapter reads full receipts, not its limited recent-generation cover.
Input references and graph connections are excluded. The common share panel previews the frozen
image group as a card stack and does not edit it.
