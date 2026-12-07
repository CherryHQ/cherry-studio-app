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

`PaintingWorkspaceInput` uses the shared compact-to-editing composer. At rest it keeps one row:
the + menu, a reference thumbnail without a remove badge, the field, and send. The thumbnail focuses
the field; reference attachments alone never expand it. Editing or draft text opens the full-width
field above the toolbar, revealing `Composer.EditorSecondary` with `<ComposerModelPill>` and a
monochrome generation-settings pill aligned with chat, plus an optional `headerBanner` floating pill
banner above the workspace composer (used when re-editing a failed/canceled node) and reference images
in the ordinary attachment area for preview,
Skia crop replacement (`onAttachmentReplace`), and removal. The upper-right expand action opens the
same mounted field in the large editor; its collapse action shares the top attachment row, matching
chat. Short localized placeholders keep the resting field compact. The + menu offers photos, camera,
and generation settings. `TemplateUsePanel` reuses `PaintingSettingsBottomSheet` and supports
expanding full prompt previews.

While references are attached, `PaintingRatioShortcuts` adds a single scrolling row above the
composer: a shape and short ratio label per supported choice, with the selected ratio emphasized.
The row follows the active model and parameter draft, preserves keyboard focus, and hides through
the large editor's close transition. Choosing a ratio updates parameters and reports
`onRatioChange`; the board owns whole-image prompt preparation and still requires an explicit send.
Exact pixel sizes stay in settings rather than the visible shortcut labels.

The settings sheet is the full parameter surface: the model row first (opening the model picker
and returning to settings when dismissed or selected), followed by primary controls (shape, count,
quality, background) and a collapsible Advanced section (`painting.settings.advanced`) plus Reset
(`painting.settings.reset`) to restore defaults. Choices of up to four options are segmented controls;
longer lists open an auto-returning selection page (`EnumSelectionPage`). Ratio cells show the shape
and ratio, and pixel sizes add their exact pixels beneath. Pixel sizes read as their nominal ratio,
since vendors round them (`1664x928` is 16:9). The grid holds up to five columns and drops columns,
balancing rows, until the widest text fits; text is never truncated or shrunk. An unset parameter
shows the value the model will use.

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
