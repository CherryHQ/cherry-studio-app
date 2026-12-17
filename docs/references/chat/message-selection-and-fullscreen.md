# Chat Message Gesture Arbitration, Fullscreen Viewer & Tool Image Thumbnails

> Status: M5 implementation & interaction audit reference
>
> Baseline: `origin/main` (`cce5bf99ec`) on branch `feat/m5-chat-gestures-fullscreen`.
> Follows [Interaction And Gesture Arbitration](../interaction-and-gesture-arbitration.md),
> [Chat Input Interaction](./input-interaction.md), [Design Spec](../../../DESIGN.md), and
> [UI Development](../../guides/ui-development.md).

## 1. Root Cause of Drawer-Swipe vs. Native Text Selection Conflict

Prior to this change, chat transcript browsing enabled native text selection unconditionally across
every message row:

1. `packages/ui/src/components/markdown-text/components/markdown-text.tsx` defaulted
   `selectable = true` in `ThemedMarkdownContent`.
2. `src/frontend/components/MarkdownText/components/MarkdownText.tsx` and
   `src/frontend/components/Message/parts/PartMarkdown.tsx` mirrored `selectable = true`.
3. `src/frontend/components/Message/parts/TextPart.tsx` passed `selectable` unconditionally on
   `<Typography.Body>` for plain-text user bubbles.

Why this causes accidental selection during drawer swipes and vertical scrolling:

- The compact left sidebar drawer (`packages/ui/src/layout/use-drawer-appearance.ts`) intentionally
  sets `swipeActivationDistance = 16` (`activeOffsetX([-16, 16]).failOffsetY([-16, 16])`,
  `swipeMinDistance: 44`) so native horizontal scroll surfaces inside chat (Markdown tables, code
  blocks, display math) can claim touches at platform scroll thresholds (~8dp Android / ~10pt iOS)
  before the drawer pan commits.
- When every prose segment in the transcript also runs with `selectable = true`:
  - On **Android**, `EnrichedMarkdownInternalText` / React Native `Text` installs
    `setTextIsSelectable(true)` and its long-press / ActionMode selection recognizers on every text
    view. During the 16pt pre-commitment window of a horizontal drawer drag or a slow vertical
    scroll, Android's text selection recognizer can commit first, entering `ActionMode` and
    highlighting text instead of opening the drawer or scrolling cleanly.
  - On **iOS**, `UITextView` selection loupe and drag gestures compete directly with the drawer pan
    recognizer and vertical list deceleration, triggering unintended word selection and callout
    menus.
- As documented in [Interaction And Gesture Arbitration](../interaction-and-gesture-arbitration.md#text-selection-and-copy):
  making all rendered text selectable is not a neutral default inside a scroll surface, and whole-content
  copy is a distinct semantic interaction from partial native text selection.

## 2. Locked Strategy A: Gesture Arbitration Contract

Strategy A locks **browsing mode** and **free text selection mode** into separate, non-competing
surfaces:

### Default Browsing Policy

- `MarkdownText` (`@cherrystudio/ui/components` and `@/frontend/components/MarkdownText`),
  `PartMarkdown`, and `TextPart` default to `selectable = false`.
- When `selectable` is `false`, `MarkdownText` suppresses custom text-selection `contextMenuItems`
  while preserving `selectionMenuConfig` for native Markdown table block actions (Copy cell / Copy
  row / Copy as Markdown).
- Dedicated non-transcript detail sheets outside the drawer pan surface (such as the full reasoning
  reader in `ReasoningPart` and tool output details in `ToolResultContentRenderer`) may explicitly
  opt in with `selectable={true}`.
- Whole-message copy remains one tap via the existing Copy action in `UserMessageToolbar` and
  `AssistantMessageToolbar`.

### Arbitration Priority Order in Chat Transcript

| Priority | Surface / Owner | Eligible Intent | Cancellation / Yield Rule |
| --- | --- | --- | --- |
| 1 | OS system edges (iOS interactive pop, Android predictive back) | System navigation | Outranks all app-defined gestures in system edge zones |
| 2 | Native horizontal scrollables inside messages (Markdown tables, code blocks, display math) | Horizontal pan across overflowing content | Claims horizontal drag at platform touch slop (~8dp / ~10pt), cancelling drawer pan |
| 3 | `TranscriptList` + `ScrollInteractionBoundary` | Vertical drag & momentum | Vertical movement cancels drawer pan (`failOffsetY: [-16, 16]`), taps, and background presses |
| 4 | Left sidebar drawer (`NavigationFrame` + `useDrawerAppearance`) | Horizontal right-swipe (`activeOffsetX: [-16, 16]`, `swipeMinDistance: 44`) | Commits cleanly over non-selectable prose with zero competing text-selection recognizer |
| 5 | Interactive message controls wrapped in `BackgroundPressExclusion` (`MessageActions`, expand triggers, `ToolImageThumbnailStrip`, links, disclosures) | Tap activation | Excluded from `BackgroundPressArea`; never dismisses composer on control tap |
| 6 | `ComposerDismissArea` -> `BackgroundPressArea` | Completed unhandled tap on chat whitespace or non-selectable prose | Blurs composer and ends editing without interfering with scroll, momentum stop, or drawer pan |

### Preserved Contracts

- `ChatTurnDirectory`, `ComposerDismissArea`, `BackgroundPressArea`, `ScrollInteractionBoundary`,
  and `ChatShareDragSelection` retain their existing contracts without introducing JS responders or
  arbitrary timeout workarounds.

## 3. Free Text Selection Sheet Flow

To preserve full partial-text selection and quote-to-reply without breaking drawer swipes or
scrolling:

1. **Toolbar Entry (`MessageActions`)**:
   - **User messages (`UserMessageToolbar`)**: Adds a monochrome `Select text` ghost icon button
     (`testID="user-message-select-text"`) directly after `Copy` whenever copyable text exists
     (maximum 4 concise buttons: Copy, Select text, Edit, Share).
   - **Assistant messages (`AssistantMessageToolbar`)**: Registers `'selectText'` as a first-class
     `AssistantMessageActionId` in `src/shared/data/types/assistantMessageToolbar.ts`, preserving
     the baseline 5 pinned resting actions untouched (`['copy', 'readAloud', 'retry', 'answerWith', 'fork']`)
     and placing `'selectText'` first in `overflow` (`['selectText', 'edit', 'translate', 'share', 'delete']`)
     so the resting toolbar stays calm while `"Select text"` is immediately available in `...` and
     can be pinned/reordered in `AssistantToolbarManageSheet`.
2. **CherryUI `TextSelectionSheet` Primitive (`packages/ui/src/components/text-selection-sheet/`)**:
   - Presented inside CherryUI's modal `BottomSheet` (`size="large"`, `dismissible`), completely
     isolated from the drawer horizontal pan and transcript list.
   - Renders the complete projected message text (from `copyAssistantMessageText`) in one
     continuous selectable text surface scaled by the user's `fontSizeStep` so native partial
     selection works smoothly **across paragraphs, headings, lists, and code blocks**:
     - **iOS**: Read-only multiline `TextInput` (`editable={false}`, `scrollEnabled={false}`,
       `onSelectionChange`) tracks the live `{ start, end }` selection range while preserving native
       selection handles and system Copy without opening the software keyboard.
     - **Android / Web**: Native `<Text selectable>` provides clean read-only cross-paragraph
       selection via system `ActionMode` (`Copy`, `Select All`) without keyboard popup or
       editable-only Cut/Paste actions.
   - **Direct Footer Actions**:
     - **Quote** (secondary monochrome button, rendered when a host `MessageSelectionAction` is
       active in chat): quotes the actively selected substring (when tracked) or the full message
       text directly into the chat composer via `ChatQuoteProvider` and closes the sheet.
     - **Copy** (primary high-contrast monochrome button): copies the actively selected substring
       (when tracked) or the full message text directly to clipboard with haptic confirmation.

## 4. Fullscreen Viewer Spec (Tables, Charts & Interactive HTML)

### CherryUI `FullscreenContentViewer` Primitive (`packages/ui/src/components/fullscreen-content-viewer/`)

A reusable, theme-tokenized, i18n-free fullscreen stage primitive exported from
`@cherrystudio/ui/components` with companion compound `FullscreenContentViewer.Trigger` (pure
four-corner `MaximizeIcon` from `@cherrystudio/app-icons/icons/maximize`, zero visible text label)
and `FullscreenContentViewer.Frame` (top-right corner overlay without any extra header bar):

- **Presentation**: Fullscreen CherryUI `<Portal>` overlay (`accessibilityViewIsModal`,
  `usePortalBackgroundIsolation(open)`, `useNavigationOverlay(open, onClose, open)`, Android
  `BackHandler`, and `SurfaceStatusBar`) hosted inside the root `<Portal.Provider>` so CherryUI
  `<Toast>` and `<Alert>` dialogs (including the `photos.write` permission prompt) always render
  above the viewer rather than behind a native `Modal`, with safe-area-aware monochrome top and
  bottom chrome (`bg-background`, `border-border-subtle`, zero literal colors).
- **Interaction Modes**:
  - `interaction="zoom-pan"` (Markdown tables & `GenerativeUI` charts): UI-thread Reanimated
    pinch-zoom (`1x`–`4x` with bounded overscale and `gestureMotion.zoomSettle` spring under
    `ReduceMotion.System`), continuous 2D pan clamped to content bounds, double-tap `2.25x` / `1x`
    toggle, synchronous shared-value reset on close/reopen, and an on-demand Zoom Reset control when
    zoomed.
  - `interaction="interactive"` (Interactive HTML preview): full-bleed interactive container that
    hands scrolling, pinch-zoom, and DOM interaction directly to `WebSurface` without gesture
    stealing.
- **Landscape Viewing Toggle**:
  - Supports natural device rotation plus an explicit in-chrome **Landscape** toggle button that
    rotates the logical stage 90° and swaps viewport width/height (remapping pan/focal coordinates
    from the unrotated stage into the rotated frame), making wide tables, charts, and HTML pages
    readable even with OS Rotation Lock enabled.
- **Action Bar Callbacks** (rendered conditionally when provided by the host):
  - **Copy as Markdown** (`onCopyMarkdown`)
  - **Copy as CSV** (`onCopyCsv`)
  - **Save image** (`onSaveImage` — captures the unclipped stage via `captureRef` and saves through
    the existing `useSaveImagesToPhotos()` permission flow)
  - **Share** (`onShare` — captures the stage PNG via `captureRef` and invokes existing `shareFile()`,
    falling back to `shareTextFile()` for HTML/text export when needed)

### Trigger Integrations

1. **Markdown Tables**:
   - `packages/ui/src/markdown/markdown-tables.ts` provides a fast pipe-table detector
     (`hasMarkdownTable`), GFM table parser (`extractMarkdownTable`), and RFC 4180 CSV serializer
     (`formatMarkdownTableAsCsv`).
   - `splitMarkdownBlocks` optionally splits settled top-level GFM tables (`table_open`..`table_close`
     at `level === 0`) without disturbing streaming tail tables.
   - `MarkdownText` keeps native `EnrichedMarkdownText` table rendering (preserving horizontal
     scroll and native cell/row copy) and floats only the quiet 4-corner
     `FullscreenContentViewer.Trigger` (`MaximizeIcon`, zero text label) inside the top-right corner
     via `FullscreenContentViewer.Frame` (zero extra header bar) when `onExpandTable` is supplied.
   - Product adapter (`src/frontend/components/FullscreenContent/TableFullscreenModal.tsx`) renders
     an unclipped tokenized `FullscreenContentViewer.Table` inside `FullscreenContentViewer` with
     Copy as Markdown, Copy as CSV, Save image, and Share.
2. **`GenerativeUI` Charts (`BarChart` / `LineChart`)**:
   - `src/frontend/features/chat/components/GenerativeUI/library.tsx` aligns the pure 4-corner
     `FullscreenContentViewer.Trigger` (`surface="inline"`, `TactilePressable` rather than `Button`
     so card submit-button semantics stay isolated) on the trailing edge of the chart's existing
     title line with right-side clearance (`ContentStack size="remaining"`), adding zero extra
     header strip and keeping clear of `BarChart` Y-axis ticks.
   - Opens `ChartFullscreenModal` with expanded `BarChart` / `LineChart` stage, pinch-zoom, 2D pan,
     landscape toggle, Copy as Markdown (2-column data table), Copy as CSV, Save image, and Share.
3. **Interactive HTML Viewer (Zero Inline Chat WebView Sandbox)**:
   - `HtmlCodeFullscreenBlock` (`src/frontend/components/FullscreenContent/HtmlFullscreenModal.tsx`)
     keeps settled ```` ```html ```` fences in chat rendered as the standard native code block
     `fallback` inline — **never** mounting an inline `WebView` sandbox in chat bubbles (preserving
     `GenerativeUI` as the sole inline interactive card surface) — and floats only the single
     4-corner `FullscreenContentViewer.Trigger` in the top-right corner via
     `FullscreenContentViewer.Frame` (zero extra header bar), mounting `HtmlFullscreenModal` only on
     explicit tap.
   - `FileTextViewer.tsx` (`FileHtmlBody`) shares `SandboxedHtmlSurface` (`htmlNavigationAction`
     sandbox policy) and floats the same 4-corner `FullscreenContentViewer.Trigger` in the top-right
     corner via `FullscreenContentViewer.Frame fill` (no extra text menu button), opening
     `HtmlFullscreenModal` with landscape viewing, Copy HTML, Save image, and Share (`.html`).

## 5. Tool Image Thumbnail Strip Spec

### CherryUI `ToolImageThumbnailStrip` Primitive (`packages/ui/src/components/tool-image-thumbnail-strip/`)

- Compact horizontal thumbnail strip (`flex-row items-center gap-1`) designed for the trailing edge
  of collapsed tool-activity rows (`MessagePart.Process`, `MessagePart.ToolGroup`,
  `MessagePart.Tool`, `MessagePart.Summary`).
- Renders up to `maxVisible = 3` rounded (`rounded-md`, `size-6`, `border border-border bg-secondary`)
  image thumbnails using CherryUI's `<Image contentFit="cover" />`, plus a monochrome `+N` overflow
  badge (`tabular-nums`) when `items.length > maxVisible`.
- Rendered as a sibling beside the row disclosure `<Pressable>` inside one `BackgroundPressExclusion`
  row container — never nested inside the disclosure button — so tapping a thumbnail opens the
  image viewer without toggling the row or dismissing the composer.

### Tool Image Detection & Viewer Handoff

- `src/frontend/components/Message/parts/tools/toolImageAttachments.ts` extracts deduplicated image
  references in tool order from:
  - `generate_image` outputs (`Array<{ id, name }>`) and reference inputs (`input.image_ids`),
  - `read_file` / `library_read_file` image reads (`output.mediaType` starting with `image/`,
    `delivery` image-to-model / image OCR, or image filename extensions with `fileEntryId`),
  - MCP tool results (`normalizeMcpResult` blocks with `kind === 'image'`), and
  - generic tool outputs carrying managed image `fileEntryId` metadata.
- `ToolActivityImageStrip` resolves managed `fileEntryId` items via existing `useResolvedFile` and
  opens the existing full-screen image viewer (`/files/[fileEntryId]` -> `FileImageViewer`) via
  `useOpenFileEntry()`. Inline base64 MCP images open directly in `FullscreenContentViewer` with
  zoom, pan, landscape toggle, Save image, and Share.

## 6. Audit Checklist

- [x] `packages/universal` completely untouched.
- [x] Reusable UI primitives (`TextSelectionSheet`, `FullscreenContentViewer`,
      `ToolImageThumbnailStrip`) live in `packages/ui` with zero app-store or i18n imports and
      explicit named re-exports in `packages/ui/src/components/index.ts`.
- [x] `docs/references/ui-capabilities.md` updated with new CherryUI exports.
- [x] Strategy A locked: `MarkdownText`, `PartMarkdown`, and `TextPart` default to
      `selectable={false}` in browsing mode; explicit monochrome `Select text` action added to
      `UserMessageToolbar` and `AssistantMessageToolbar`.
- [x] Fullscreen viewer supports pinch-zoom, 2D pan, landscape toggle, Copy as Markdown / CSV,
      Save image, and Share across Markdown tables, `GenerativeUI` `BarChart`/`LineChart`, and
      interactive HTML previews.
- [x] `ToolImageThumbnailStrip` rendered on trailing edge of collapsed tool-activity rows (up to 3
      rounded thumbnails + `+N` badge) opening the existing image viewer.
- [x] Zero literal colors outside allowlist, zero numeric `borderRadius`/`fontWeight`, zero
      `cherry-ui/no-presentation-props` violations, zero `React Native` primitive imports in `src/`.
- [x] All user-visible copy translated across all 13 locale catalogs in
      `src/frontend/i18n/locales/*.json`.
- [x] Focused Jest unit tests added/updated for `MarkdownText` default `selectable` policy,
      `TextSelectionSheet`, `FullscreenContentViewer`, `ToolImageThumbnailStrip`, Markdown table
      CSV/splitting, and toolbar selection triggers.

## 7. Verification & Skipped Checks

### Static Checks Run (Authorized)

- `npx oxlint` on all 66 changed/new `.ts`/`.tsx` files (`0 warnings, 0 errors` across 232 rules).
- `npx oxfmt --check` on all 79 changed/new files (passed with zero formatting diffs).
- `git diff --check` (passed with zero whitespace issues).
- `simplify` pre-commit audit of the exact final diff (caught and fixed `formatSeriesAsMarkdownTable`/`formatSeriesAsCsv` tuple header mismatch, 1-dash GFM delimiter regex support, fenced-code exclusion in `hasMarkdownTable`, `splitMarkdownBlocks` trailing table newline trim, `BarChart` semantic `size="expanded"` prop, and RN `TextInputProps['onSelectionChange']` / `ViewStyle` typing).

### Checks Intentionally Skipped (Per Task Authorization Guardrails)

The following commands are strictly outside the active task's execution authorization and were NOT
run; runtime behavior and full-repo compilation remain unverified until authorized CI / device runs:

- `pnpm test` / `jest` (unit tests written and statically audited, not executed)
- `pnpm typecheck` / `tsc --noEmit`
- `pnpm check:changed` / `pnpm design:check` / `pnpm ui:check-boundaries` / `pnpm i18n:check`
- `pnpm install` / `pnpm rebuild` / native builds
- iOS / Android simulator or physical device gesture acceptance (drawer swipe vs. selection,
  pinch-zoom/pan physics, native `captureRef` photo saving, VoiceOver/TalkBack traversal)
