# Painting Input

Shared image composer controls for the painting board and Agent chat. This module owns image
attachment selection, model selection, and registry-derived generation parameters. It submits a
`PaintingInputSubmission` through `onGenerate`; the caller owns execution, history, and cancellation.
Callers mount `PaintingInputProvider` inside their `ComposerSessionProvider`, around both text and
image controls. The provider retains reference intent and per-model/per-mode parameter drafts across
control switches, and holds the local model selection so switching presentations does not reset it.

`paintingGenerationInput.ts` is a logic-only sub-entry: hooks and their tests import it directly to
build a generation request without loading the composer UI. It is deliberately not re-exported
from the module index.

`PaintingInput` is the Agent-chat presentation: attachments above the field, then a toolbar with the
+ menu, the settings action, and the model pill. Agent chat supplies a controlled `modelSelection`,
which permits switching between text and image models. It also supplies `menu` to retain the chat
tools sheet, including conversation workspace selection, while composing images. Without this slot,
the image composer keeps its camera and photo-library menu.

`PaintingWorkspaceInput` uses the shared compact-to-editing composer. Its resting row includes the
photo and camera menu, reference thumbnail, prompt, settings icon when the model has adjustable
parameters, and send. The thumbnail focuses the field, while the settings icon opens the sheet
directly. Reference attachments alone keep the editor compact. Editing or draft text reveals the
full-width prompt, model pill, and attachment area for preview, crop replacement
(`onAttachmentReplace`), and removal. The expanded toolbar shows one short settings label when
both labels fit. As space shrinks, settings returns to an icon first, then a long model name fades
at its edge, and the model pill becomes icon-only at the narrowest widths. Both controls retain
their full accessibility labels. The expand and collapse actions move the same mounted field
between sizes. The workspace can also show a `headerBanner` for a failed or canceled edit.
`TemplateUsePanel` reuses `PaintingSettingsBottomSheet` and supports expanding full prompt previews.

While references are attached, `PaintingRatioShortcuts` adds a single scrolling row above the
composer: a shape and short ratio label per supported choice, with the selected ratio emphasized.
The row follows the active model and parameter draft, preserves keyboard focus, and hides through
the large editor's close transition. Choosing a ratio updates parameters and reports
`onRatioChange`; the board owns whole-image prompt preparation and still requires an explicit send.
Exact pixel sizes stay in settings rather than the visible shortcut labels.

The settings sheet reads the active model's parameter definitions and edits the current draft.
When the active model supports `upscale`, the sheet offers a mode switch between default
generation/editing and upscale; upscale uses its own parameter draft, clears after a successful
submission, and falls back when switching to a model without upscale support.
Common controls appear first, with reference and strength controls promoted in edit mode.
Advanced controls are grouped by purpose and show a changed-field count or a correction status.
An invalid advanced value expands the section so it can be corrected. Reset appears when the draft
differs from the model defaults. The optional model row opens the model picker and returns to
settings after selection or dismissal.

Ratio choices appear in a bounded horizontal strip with equal-height cards. The cards show
proportional shapes, short ratios, and exact pixels when available. The first custom choice opens
the dimension editor if either side needs attention. The root row then shows both dimensions or
their correction status. When GIF limits size or background, the affected row links directly to
the output format choices.

Ordinary enums open a selection page and return after a choice. Text and custom dimensions use
dedicated editors with a Done action. Switches, small integer steppers, and sliders are edited in
place. The sheet keeps the same large height, and its root remains mounted across the directional
page transition, preserving scroll position and the Advanced section. Reduce Motion uses a short
opacity transition. Parameter values continue through the same draft and request validation path.

A caller that attaches its own reference image passes `adoptSubmittedReference={false}` so a sent
image is not adopted as the next turn's reference; Agent chat keeps the default and continues from
its single submitted image.

An optional `preparePrompt` freezes image-local instructions before prompt validation and asynchronous
file preparation. It does not bypass the generation strategy or change parameter admission. The
`displayPrompt` on a submission is the human brief; backend requests use `prompt`, and the painting
board persists the brief beside it.

`createPaintingGenerationStrategy` in shared utilities resolves the callable mode, image limits,
prompt requirements and strict parameter admission from model capabilities. Both backend execution
owners use the same strategy before persisting work, with authoritative managed-file metadata.
`usePaintingInput` applies this policy to every presentation. Readiness checks and rejected submissions
use the existing feedback flow.

A valid single output becomes an automatic reference only for compatible models and untouched
next-turn input. Multiple outputs remain optional candidates. Generate-only models pause automatic
references; incompatible explicit choices remain visible and block sending. Manual attachments
replace automatic references, while explicit references are deduplicated and counted with them.
Refreshing a result does not undo removal, and completion does not overwrite input edited during
generation. Sending hides the reference preview while preserving selection for failure or cancellation.

Parameter drafts retain invalid user edits for correction. First visits use mode defaults and legal
shared values from the same model; returning to a mode restores its saved draft. Submission freezes
and validates the selected model, actual mode, parameters, prompt and participating images.
GPT Image 2.6 generation defaults to GIF, with automatic size and compatible background controls.
Submission sends the default output format explicitly while preserving a user-selected static format.
