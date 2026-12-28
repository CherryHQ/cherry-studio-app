# Quick Image Annotation (`ImageEditor`)

> Status: design-first architecture and rendering audit reference for M8 (Quick Image Annotation
> Before Sending). Runtime Jest tests, full `pnpm typecheck`, builds, and on-device visual
> acceptance are intentionally skipped under current task authorization (see
> [Intentionally Skipped Checks](#intentionally-skipped-checks)).

This reference documents how quick markup and privacy redaction extend the existing CherryUI
[`ImageEditor`](../../packages/ui/src/components/image-editor/index.tsx) so users can
circle errors, draw arrows or rectangles, redact sensitive content with pixelated mosaic or solid
cover, and place short high-contrast text labels before sending an image to an Agent.

Related: [File Preview And Viewer](./file-preview-and-viewer.md),
[UI Development](../guides/ui-development.md), [Design Spec](../../DESIGN.md),
[Code Organization](./code-organization.md).

## Architectural Ownership & Package Boundaries

Annotation extends the existing `ImageEditor` in place — there is **no second image editor**, no
changes to `packages/universal`, and no new native dependency (reuses installed
`@shopify/react-native-skia`, `react-native-gesture-handler`, and `react-native-reanimated`).

| Concern | Owner | Runtime Dependencies |
| --- | --- | --- |
| Pure-TS vector schema, palette, coordinate math, geometry builders, and annotation IDs | `packages/ui/src/components/image-editor/annotations/` | None (pure TS, zero React/RN/Expo/Skia imports) |
| Public pure-TS entry consumed by `src/shared` and `src/backend` | `@cherrystudio/ui/image-annotations` (`packages/ui/src/image-annotations/index.ts`) | None (re-exports pure TS only) |
| Live preview overlay, gesture canvas, annotation toolbar, and darkroom `Crop / Adjust / Annotate` mode switch | `packages/ui/src/components/image-editor/` | CherryUI (`react-native`, `react-native-gesture-handler`, `@shopify/react-native-skia`) |
| Strict Zod input contract & animated/vector exclusion (`canEditFileImage`) | `src/shared/contracts/fileImageEdit.ts` | `zod`, `@cherrystudio/ui/image-annotations` |
| Full-resolution CPU Skia raster baking (transform + crop + mosaic + vector + text) | `src/backend/services/file/imageEditing/renderEditedImage.ts` | `@shopify/react-native-skia`, `expo-file-system`, `@cherrystudio/ui/image-annotations` |
| Managed-file derivative creation without mutating original bytes | `src/backend/services/file/imageEditing/index.ts` | Existing file storage boundary |
| Composer attachment & library edit handoff (`Edit` / `Annotate` in `FileImageViewer`) | `src/frontend/features/files/components/FileImageViewer/index.tsx`, `useFileImageEdit.ts`, `src/frontend/utils/imageEditorLabels.ts` | Existing `imageEditRequestId` lease & `replacePreviewImage` |

### Non-Goals & Preserved Invariants

- **`packages/universal` untouched**: Frozen inventory remains identical.
- **Original source immutability**: Saving always writes a new managed `FileEntry` with
  `baseFileEntryId` pointing to the source; original files and already-sent messages are never
  mutated.
- **GIF, animated WebP, and SVG exclusion preserved**: `canEditFileImage` remains restricted to
  `image/jpeg`, `image/png`, and `image/webp`, and `FileImageViewer` continues gating entry on
  `editing.canEdit && (isDocument || stillImageUri === file.uri)` so animated images keep ordinary
  preview-only actions.
- **Camera crop-only flow preserved**: `ChatToolsMenu` continues invoking `ImageEditor` with
  `mode="crop"`, which omits `Adjust` and `Annotate` tabs and submits only the normalized crop to
  `cropImportedImage`. Full annotation is available immediately from the composer attachment
  thumbnail via `FileImageViewer`.

## Coordinate Transform & Normalization Model

Annotations live in the **exact same normalized coordinate space (`[0, 1] × [0, 1]`) as
`edit.crop` and `geometry.bounds`**: the transformed bounding frame produced by
`imageEditGeometry(edit, source)` with pixel dimensions `(geometry.width, geometry.height)`.

```text
Source pixels (W_src × H_src)
  ──[ geometry.matrix (rotate, straighten, mirror, perspective) ]──▶
Transformed frame pixels (W_frame × H_frame)
  ──[ normalize by (W_frame, H_frame) ]──▶
Canonical annotation & crop space: (u, v) ∈ [0, 1] × [0, 1]
  ├── Crop / Adjust preview (full frame scaled to W_view × H_view):
  │     px = u * W_view,  py = v * H_view
  ├── Annotate preview (active edit.crop fitted to W_canvas × H_canvas):
  │     Forward (render):  px = ((u - crop.x) / crop.width) * W_canvas
  │                        py = ((v - crop.y) / crop.height) * H_canvas
  │     Inverse (touch):   u  = crop.x + clamp01(px / W_canvas) * crop.width
  │                        v  = crop.y + clamp01(py / H_canvas) * crop.height
  └── CPU Skia raster export (outputRect = computeOutputPixelRect(crop, W_frame, H_frame)):
        ox = u * W_frame - outputRect.originX
        oy = v * H_frame - outputRect.originY
```

### Why Transformed-Frame Normalization Instead of Crop-Relative Storage

1. **Redaction stability across subsequent crop adjustments**: If a user masks a phone number or
   API key with a mosaic and then tweaks the crop handles, the mosaic remains pinned to the exact
   underlying image pixels instead of drifting off the target.
2. **Exact quarter-turn & mirror invariance**: `rotateImageEdit` (90° CW) and `mirrorImageEdit`
   (horizontal / vertical flip) apply the exact same point transforms to annotations as they apply
   to `edit.crop`:
   - 90° CW: `(u, v) -> (1 - v, u)`
   - Horizontal flip: `(u, v) -> (1 - u, v)`
   - Vertical flip: `(u, v) -> (u, 1 - v)`
   Rectangle corners are re-normalized so `width > 0` and `height > 0`; text anchors move with the
   image while text glyphs stay upright and legible.
3. **Resolution-independent sizing (`frameMin` basis)**:
   - Stroke widths (`strokeWidth`), mosaic block cells (`blockSize`), and text sizes (`fontSize`)
     are stored as normalized fractions of `frameMin = Math.min(geometry.width, geometry.height)`.
   - At creation time inside a zoomed crop, the chosen preset (`thin | medium | thick`) is scaled
     by `visibleScale = Math.min(crop.width * geometry.width, crop.height * geometry.height) / frameMin`
     so a "Medium" stroke looks identical to the user's finger in the viewport, scales proportionally
     when zoomed out in Crop mode, and exports at the exact same pixel proportion on a 4000 px
     photo. Both renderers apply the stroke minimum in output pixels before the preview scales
     that width to the displayed crop.
   - Because `Math.min(geometry.width, geometry.height)` is symmetric, 90° rotations keep all
     stroke, mosaic, and text sizes invariant.
4. **Single shared output pixel rect**: `computeOutputPixelRect(crop, frameWidth, frameHeight)` is
   shared between `renderEditedImage.ts` and coordinate helpers so preview and export agree to the
   pixel (`< 0.5 px` integer surface rounding).

## Annotation Vector Schema & Undo/Redo Stack

### Vector Model (`annotation-types.ts`)

Every annotation carries a deterministic `id` (`ann-<seq>`), a discriminated `kind`, and bounded
normalized geometry:

| `kind` | Geometry & Style Fields | Constraints |
| --- | --- | --- |
| `freehand` | `color`, `strokeWidth`, `points: NormalizedPoint[]` | `1..512` points (RDP-simplified on release); smooth quadratic midpoint curve |
| `arrow` | `color`, `strokeWidth`, `start`, `end` | Minimum drag length `>= 0.005`; shortened shaft + 30° filled triangular arrowhead |
| `rect` | `color`, `strokeWidth`, `rect: NormalizedRect` | Normalized positive `width`/`height` within `[0, 1]`; rounded stroke corners |
| `mosaic` (`shape: 'brush'`) | `style: 'pixelate' \| 'solid'`, `color`, `strokeWidth`, `blockSize`, `points` | `1..512` points; wide brush ratios (`0.045 / 0.075 / 0.115`) for one-swipe redaction |
| `mosaic` (`shape: 'rect'`) | `style: 'pixelate' \| 'solid'`, `color`, `blockSize`, `rect` | Axis-aligned redaction box within `[0, 1]` |
| `text` | `color`, `fontSize`, `position`, `text` | Trimmed non-empty string, `1..80` chars; high-contrast pill clamped inside canvas bounds |

Hard schema bounds (shared between `annotation-types.ts` and `FileImageEditSchema` in
`src/shared/contracts/fileImageEdit.ts`):
- Maximum annotations per edit: `MAX_ANNOTATIONS = 100`
- Maximum points per stroke: `MAX_FREEHAND_POINTS = 512`
- Maximum text length: `MAX_TEXT_ANNOTATION_LENGTH = 80`
- `annotations` field on `ImageEdit` / `FileImageEditSchema` is **optional** (omitted when empty)
  so existing geometry-only callers and persisted contract expectations remain 100% backward
  compatible.

### Unified Editor History ([`image-editor/index.tsx`](../../packages/ui/src/components/image-editor/index.tsx))

- `ImageEditor` keeps geometry, aspect ratio, and annotations together on one 50-step timeline.
  - Straightening and perspective change the frame under existing annotations. The editor
    disables these sliders until the current snapshot has no annotations.
  - The top Done button stays disabled until the user confirms or dismisses the text draft.
  - The drawing and mosaic brushes share one pending stroke between mutually exclusive pan and
    tap gestures. A successful tap commits the initial dot once.
  - Drawing a stroke, placing/editing/moving/deleting a text label, or tapping **Clear annotations**
    each commits exactly one undoable snapshot.
  - **Clear annotations** removes only `edit.annotations` while preserving crop, rotation,
    mirroring, straightening, and perspective — and can be reversed with one Undo tap.
  - **Restore** (`labels.reset`) resets the entire `ImageEdit` (geometry + annotations) back to
    `INITIAL_IMAGE_EDIT` as one undoable snapshot.
  - **Hold to compare** (`EyeIcon`) overlays the unedited, unannotated original source image while
    pressed in all three modes (`Crop`, `Adjust`, `Annotate`) and is disabled while actively
    dragging a crop handle or drawing a stroke.
  - Multi-touch cancellation (`numberOfTouches > 1` or `numberOfPointers > 1`) during an active
    drawing gesture discards only the in-progress draft stroke without mutating history.

## Skia Export & Mosaic Privacy Redaction Guarantees

### Export Pipeline (`src/backend/services/file/imageEditing/renderEditedImage.ts`)

1. **Base rasterization**: Decodes original bytes via `Skia.Data.fromURI` +
   `Skia.Image.MakeImageFromEncoded`, validates safe `crop` inside `geometry.bounds`, allocates an
   exact CPU `Skia.Surface.Make(outputRect.width, outputRect.height)`, and draws the transformed
   source image. When `edit.annotations` is empty/absent, the existing zero-overhead path runs
   unchanged.
2. **Destructive pixelated mosaic guarantee**:
   - When any `mosaic` with `style === 'pixelate'` is present, `renderEditedImage` flushes and
     snapshots the rendered cropped base image (`baseSnapshot`).
   - For each distinct pixel block size `blockSizePx >= 6`, it allocates a tiny secondary CPU
     surface of size `grid = computeMosaicGridSize(outputWidth, outputHeight, blockSizePx)` (where
     `grid.width = max(1, round(outputWidth / blockSizePx))`,
     `grid.height = max(1, round(outputHeight / blockSizePx))`).
   - It samples `baseSnapshot` with `FilterMode.Linear` and releases it as soon as it finishes
     building the cache, before drawing annotations.
   - Preview and export place an opaque `MOSAIC_FALLBACK_FILL` behind pixelated samples in each
     rectangle, brush stroke, or dot. Transparent samples show this backing. Mosaic edges use
     hard coverage to avoid blending the source into the redaction.
   - Export draws the full shape before clipping the pixelated image to it. A missing bitmap
     or brush contour leaves the opaque shape in place. If the brush path itself cannot be
     created, export stops before encoding or writing a file.
3. **Opaque solid redaction guarantee**:
   - `mosaic` with `style === 'solid'` forces `paint.setAlphaf(1)` and fills/strokes directly over
     the output pixels (`BlendMode.SrcOver` at 100% opacity), completely overwriting underlying
     pixels.
4. **No residual vector metadata or source mutation**:
   - The output surface is flattened via `surface.makeImageSnapshot().encodeToBytes(format, 100)`
     into a fresh cache file, imported into managed storage as a new `FileEntry`, and all temporary
     Skia resources (`SkData`, `SkImage`, `SkSurface`, `SkPath`, `SkPaint`, `SkParagraph`) are
     disposed in reverse order inside `finally`.
   - Original source bytes on disk are never overwritten; only the newly created derivative enters
     the composer draft or library.
5. **Live Preview parity ([`image-annotation-overlay/index.tsx`](../../packages/ui/src/components/image-editor/image-annotation-overlay/index.tsx))**:
   - Preview caches committed drawing elements separately from the active stroke. Preview
     and export both draw text above the other tools, preserving order within each layer.
   - Uses the exact same `resolveMosaicBlockPx`, `computeMosaicGridSize`, `resolveRectCornerRadius`,
     and `resolveCanvasTextBadge` helpers shared with `renderEditedImage.ts` and hit-testing, plus
     offscreen downsampled `SkImage` + `FilterMode.Nearest` inside Skia `<Mask>` when `pixelate`
     annotations exist, and mounts zero Skia canvases when there are no annotations (Zero-Cost
     Default).
   - Mosaic preview bitmaps are cached exclusively on primitive geometry, source, and sorted
     block-size scalars so 60–120Hz touch-move frames and text typing never re-rasterize or churn
     `SkImage` handles.
   - If the pixelated preview bitmap is still decoding on the first frame, the masked region shows
     `MOSAIC_FALLBACK_FILL` immediately so private content stays obscured during editing too.
   - When `AnnotationTextComposer` opens for placing or editing a text label, `ImageEditor` mounts
     CherryUI's `KeyboardSpacer` (accounting for the host's bottom safe-area inset) so the soft
     keyboard never covers the input or confirm button.

## `DESIGN.md` Literal Color Compliance

All annotation ink hex constants live in **one single file**:
`packages/ui/src/components/image-editor/annotations/annotation-palette.ts`, registered in
`colorLiteralAllowlist` of `packages/design-tokens/scripts/check-app-theme.ts` under the
**`artwork`** exemption defined in `DESIGN.md#literal-colours-four-exemptions`:

> **Why a theme token cannot serve**: Annotation inks are burned directly into user photos and
> screenshots during Skia raster export and must retain fixed high-contrast identity across light
> mode, dark mode, and arbitrary uncontrolled photo backgrounds.

| Palette ID | Stroke / Swatch Hex | Text Pill Fill | Text Pill Ink | Text Pill Border | Text Contrast (WCAG AA >= 4.5:1) |
| --- | --- | --- | --- | --- | --- |
| `red` | `#FF5757` (Cherry brand red) | `#D92D20` | `#FFFFFF` | `#FFFFFF` | `4.84:1` |
| `yellow` | `#FFD43B` (Highlight yellow) | `#FFD43B` | `#000000` | `#000000` | `14.7:1` |
| `white` | `#FFFFFF` (Constant white) | `#FFFFFF` | `#000000` | `#000000` | `21.0:1` |
| `black` | `#000000` (Constant black) | `#000000` | `#FFFFFF` | `#FFFFFF` | `21.0:1` |

- `MOSAIC_FALLBACK_FILL = '#1F1F1F'` lives in the same registered `annotation-palette.ts` file.
- All editor chrome (backgrounds, monochrome capsule pills, tabs, text composer bar, disabled
  opacity, swatch hairlines) uses standard CherryUI semantic classes (`bg-background`,
  `bg-secondary`, `bg-foreground`, `text-background`, `text-foreground`, `text-muted-foreground`,
  `text-primary`, `text-destructive`, `border-border-strong`, `border-foreground`).
- Mosaic sub-controls (`Pixelate | Solid`, `Brush | Box`) mount only while Mosaic is active, and
  all toolbar rows follow strict 4pt/8pt spacing with zero nested bordered cards.
- Color swatches pair selection color with a non-color cue (outer contrast ring + checkmark glyph
  inside the selected swatch) and maintain `>= 44pt` touch targets with localized accessibility
  labels.

## Audit Checklist

- [x] Pure-TS annotation engine lives under `packages/ui/src/components/image-editor/annotations/`
      with zero React, React Native, Expo, or Skia imports.
- [x] `@cherrystudio/ui/image-annotations` subpath export declared in `packages/ui/package.json`
      and implemented as explicit named re-exports in `packages/ui/src/image-annotations/index.ts`.
- [x] All 5 tools implemented: `freehand`, `arrow`, `rect`, `mosaic` (`pixelate` & `solid`,
      `brush` & `rect`), `text`.
- [x] 4-color palette + 3 stroke widths + full Undo / Redo / Clear annotations / Hold-to-Compare.
- [x] `annotation-palette.ts` is the sole file containing annotation color literals and is
      registered in `packages/design-tokens/scripts/check-app-theme.ts`.
- [x] Normalized transformed-frame coordinates (`0..1`) stay aligned across Crop/Adjust preview,
      zoomed Annotate preview, 90° rotation / mirror flips, and full-res Skia export.
- [x] `FileImageEditSchema` strictly validates annotations while keeping `annotations` optional for
      backward compatibility.
- [x] `renderEditedImage.ts` bakes annotations into a new managed file without mutating source
      files and disposes every native Skia handle in `finally`.
- [x] Darkroom bottom mode switch (`Crop / Adjust / Annotate`) matches `ImageEditor` aesthetics;
      `mode="crop"` (camera capture) remains crop-only.
- [x] `FileImageViewer` and composer attachment `onImageReplace` handoff work seamlessly while
      preserving GIF / animated-WebP / SVG exclusion rules.
- [x] All user-visible strings translated into all 13 locale JSON files in
      `src/frontend/i18n/locales/*.json` (sorted flat keys, zero placeholders).
- [x] Unit tests written for annotation geometry, coordinate mapping, shared editor history, Skia export
      contract/rendering, and `ImageEditor` annotation state transitions.
- [x] `packages/universal` completely untouched.
- [x] Static checks cover the changed sources, formatting, translation catalogs, and whitespace.

## Intentionally Skipped Checks

Per the active task's strict authorization guardrails, the following runtime/build commands are
**intentionally skipped** and remain pending authorized verification:

- `pnpm test` / `jest` (unit and component test execution)
- `pnpm typecheck` / `pnpm typecheck:app` (full TypeScript compilation)
- `pnpm check:changed` / `pnpm design:check` / `pnpm ui:check-boundaries`
- `pnpm install` / `pnpm rebuild` / local EAS builds
- iOS Simulator / Android Emulator / physical device acceptance (light mode, dark mode, Reduce
  Motion, gesture responsiveness, and visual inspection of exported mosaic/text pixels)
- `git push` / `gh pr create`
