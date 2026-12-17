import { BUILT_IN_OFFICE_SKILL_NAME, CHERRY_SKILL_COMPATIBILITY } from '@/shared/data/types/skill';

import { ANTHROPIC_SKILL_LICENSE } from './anthropicSkillLicense';
import type { SkillPackageFiles } from './skillPackage';

const entry = `---
name: ${BUILT_IN_OFFICE_SKILL_NAME}
description: Create or redesign editable PowerPoint decks, Word documents and Excel workbooks with source checks, visual hierarchy and native Office elements.
compatibility: ${CHERRY_SKILL_COMPATIBILITY}
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry Office

Work in the user's language. Deliver only the requested files. Read each relevant guide once with read_skill_file and this skill_id. Skip extra reading for a small, specified edit.

- PowerPoint → references/presentation.md
- Word → references/document.md
- Excel → references/workbook.md

Start from the actual brief and supplied material. Keep a short internal record of each important claim, its source, units, period and population. Reconcile totals and repeated figures across outputs. Preserve uncertainty and flag conflicting inputs. A peak and an average cannot establish a range. Keep recommendations distinct from observations. Ask only when missing information would change the result materially.

Choose among the tools available this turn. For quick, simple files use the compact create tools when they fit the brief. Use run_office_script for custom layouts, charts, formulas or rich styling. Supply a matching filename and the necessary input IDs. The app provides JavaScript, inputs[id].bytes, zip and xml. Return file bytes, or log findings and return nothing when inspecting. The script has no shell, filesystem or network. Discover deferred tools by exact name via tool_search. Examples illustrate APIs. Replace all sample content and choose a visual direction for this audience.

For an existing file, inspect and read the original first. Use the returned source_sha256 for a targeted edit into a new copy. Keep unaffected parts intact, including styles, charts and links. Compare against the original with against_file_entry_id when checking the result.

Inspect the saved file's structure and check findings, then read back critical content against the brief. Resolve discrepancies before handing over the actual file. Package checks cannot confirm visual fit or factual accuracy.\n`;

const presentation = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/pptx/SKILL.md -->

# PPTX creation, editing, and analysis

A \`.pptx\` is a ZIP archive of XML files. Choose your approach by task:

| Task | Approach |
|---|---|
| **Create** a new deck | Use \`run_office_script\` with a .pptx filename and the supplied \`PptxGenJS\` constructor. Build a [structured deck](#structured-decks) unless the user asks for a quick throwaway. |
| **Edit** an existing deck, or build from a template | Inspect the original. Use \`edit_presentation\` for targeted changes. Otherwise unpack the input bytes, edit the necessary package parts and zip a new copy. |
| **Read** content | Use \`inspect_office_file\` for the slide inventory, structure and images, then \`read_office_content\` for exact text. Read the relevant slide, chart and notes parts in the script for anything missing. |

## Creating with pptxgenjs — gotchas

Create one \`new PptxGenJS()\` per output. The app provides the library and accepts the returned bytes.

- **Set \`pres.layout\` before adding slides.** The default canvas is \`LAYOUT_16x9\` = **10" × 5.625"**, not 13.3" wide. Coordinates past the edge are written, not clamped — the shape just isn't on the slide. (\`LAYOUT_WIDE\` is 13.3" × 7.5".)
- **Hex colors: never \`#\`, never 8 digits.** \`color: "FF0000"\`. Both a leading \`#\` and alpha baked into the hex (\`"00000020"\`) **corrupt the file**. For translucency: \`transparency: 0-100\` on fills and images, \`opacity: 0.0-1.0\` on shadows — each is silently ignored on the other.
- **pptxgenjs mutates option objects in place** (converts values to EMU on first use). Never share one \`shadow\`/options object across two \`add*\` calls — build a fresh object each time.
- **Shadow \`offset\` must be ≥ 0** — a negative offset corrupts the file. To cast a shadow upward, use \`angle: 270\` with a positive offset.
- **\`letterSpacing\` is silently ignored** — the real option is \`charSpacing\`.
- **Lists:** \`bullet: true\` on each item, never a literal \`•\` (renders double bullets). Set \`breakLine: true\` on every array item except the last. Space bulleted paragraphs with \`paraSpaceAfter\`, not \`lineSpacing\` (huge gaps).
- **One \`new PptxGenJS()\` per output file** — never reuse an instance.
- **\`rectRadius\` only works on \`ROUNDED_RECTANGLE\`**, not \`RECTANGLE\`.
- **Gradient fills aren't supported** — use a gradient image as the background instead.
- **Every \`addText\` call without a \`placeholder\` needs \`isTextBox: true\`** — without it the shape lacks \`txBox="1"\`, so screen readers announce the text as a "graphic" instead of a text box. No visual change.
- **Text boxes have built-in internal padding** — set \`margin: 0\` whenever text must align with a shape, line, or icon at the same x.
- **Speaker notes go in \`slide.addNotes("...")\`** (plain text, once per slide), never in a text box on the slide.
- **Keep charts native.** Use \`addChart()\` for everything PowerPoint can chart (pass an array of \`{type, data, options}\` for combos). For PowerPoint-native features the library doesn't expose (trendlines, error bars), compute the extra series yourself or post-process the generated OOXML — do not fall back to a rendered image. Only chart types PowerPoint has no native form for (Sankey, network, chord) go in as images.
- **Default charts render bare** — no title, no data labels, dated palette. Set \`showTitle\` + \`title\`, \`showValue: true\` + \`dataLabelPosition\`, \`chartColors: [...]\` from your palette, and quiet the frame (\`catAxisLabelColor\`/\`valAxisLabelColor\`, \`valGridLine: { color, size }\`, \`catGridLine: { style: "none" }\`, \`showLegend: false\` for a single series).
- **On a stacked bar or column chart, \`dataLabelPosition\` must be \`ctr\`, \`inEnd\`, or \`inBase\`.** \`outEnd\` **corrupts the file**.
- **A combo series using \`secondaryValAxis\`/\`secondaryCatAxis\` needs both \`valAxes\` and \`catAxes\` on the chart options, two entries each.** Without them pptxgenjs writes axis *ids* it never declares, and PowerPoint **discards that chart** and reports the file as corrupt. Supplying only \`valAxes\` is not enough.
- **After saving, verify the deck.** See [File QA](#file-qa-required).
- **Never reorder the children of \`<p:presentation>\`.** pptxgenjs writes \`<p:notesMasterIdLst>\` right after \`<p:sldIdLst>\` and points both masters at one theme part. PowerPoint reads that happily — move the element and the same deck becomes unopenable.
- **Icons:** use available PNG/JPEG artwork at adequate resolution (at least 256px for a rasterized icon) via \`slide.addImage({ data: 'data:' + inputs[id].mediaType + ';base64,' + inputs[id].base64, x, y, w, h })\`. The data URI prefix is required. Use native shapes for diagrams.
- **\`defineSlideMaster()\` creates a slide *layout*, not a master** — one \`slideLayoutN.xml\` per call, under a single master you cannot change. Call them layouts when talking to the user.
- **\`pres.company\` and a \`defineSlideMaster()\` \`title\` are written into the XML unescaped** — an \`&\` in either (\`"Harrow & Sons"\`) leaves \`docProps/app.xml\` or the layout unparseable, and the package check fails. Write \`&amp;\` there, and in the matching \`masterName\`. \`title\`, \`subject\`, \`author\`, section titles, \`objectName\`, notes and slide text are escaped for you.

### Structured decks

A deck built on a theme, layouts, placeholders and sections can be restyled in one place and edited in PowerPoint without fighting it. Build every new deck this way unless the user asks for a quick throwaway.

1. **Theme first:** \`const THEME = { name, headFontFace, bodyFontFace, colors: { dk1, lt1, dk2, lt2, accent1 … accent6, hlink, folHlink } }\`, colors in hex. \`pres.theme\` takes the two fonts and nothing else. Name no font after that — titles get the heading font, other text the body font — except on chart text, which is hard-coded Arial: give its \`*FontFace\` options \`"+mn-lt"\` (theme body font; \`"+mj-lt"\` is the heading font).
2. **\`const C = pres.SchemeColor\` for every color** — \`C.text1\`/\`C.text2\` are \`dk1\`/\`dk2\`, \`C.background1\`/\`C.background2\` are \`lt1\`/\`lt2\`. These take hex only, read from \`THEME\`: \`valGridLine.color\`, \`catGridLine.color\`, \`shadow.color\`, and on a one-series bar chart \`invertedColors\` or more than one \`chartColors\`. A scheme color there is written as \`<a:srgbClr val="bg2"/>\` without complaint, and being hex, these will not follow a later change of theme.
3. **Sections:** \`pres.addSection({ title })\` just before that section's first slide, then \`sectionTitle\` on every \`addSlide\`. A slide without one — or, when sections are all declared up front, a table's auto-paged continuation slides — lands in a stray "Default-N" section.
4. **One layout per slide frame** (\`defineSlideMaster()\`): title, section divider, title only, chart + commentary, table; dark and light variants if the design alternates. Text regions are named placeholders carrying position, size, weight and \`color\` — chart, image and table placeholders need a \`color\` too, or prompt text and arrays of runs come out hard-coded \`000000\`. Footer text, logo and \`slideNumber\` go on the layout, never on a slide.
5. **Fill by name:** \`addSlide({ masterName, sectionTitle })\`, then \`addText("…", { placeholder: "title" })\` with no position, size or color — the placeholder's own options win, and anything it doesn't set (italic, \`align\`, \`fontFace\`) still applies; style one run with \`[{ text, options }]\`. A misspelt \`placeholder\` or \`masterName\` fails silently (a stray text box at 0,0; the blank layout). Only \`title\`, \`body\` and \`chart\` placeholders fill by name alone: \`addImage({ placeholder })\` takes the placeholder's x and y but not its size (a 1" × 1" picture) — pass \`w\`/\`h\` too. \`addTable({ placeholder })\` takes its x and y only — always pass \`w\`; when it auto-pages it ignores the placeholder and runs off the slide, so also pass \`x\`, \`y\` and \`autoPageSlideStartY\` (same as \`y\`, or continuation pages are laid out from the top margin), give the layout a \`margin\` whose bottom clears the footer, and fill the continuation slides' titles through \`slide.newAutoPagedSlides\`.
6. **A layout is the frame, not the "layout" Design Ideas means.** Cards, icons, stat callouts and images are still composed slide by slide on top of it, in scheme colors, each with an \`objectName\` — every Design Idea applies, and most content slides sit on the title-only layout.
7. **Write, then apply the theme.** PptxGenJS writes the fonts but uses the Office stock palette. In the same script, unzip the generated bytes, replace the theme color slots with the chosen values using the XML DOM and return the new ZIP. See the example below. Keep hex-only properties tied to your palette at creation time.

## Editing existing decks and templates

Pick layouts first. Map the source slide order, theme, layers, placeholders, charts, images and notes. Use actual previews when available. PptxGenJS creates new decks only. To preserve a supplied design, edit a copy of its parts. Legacy .ppt files need conversion to .pptx first. A template needs a presentation content type for .pptx output. Renaming alone does not convert a file.

- **Do all structural work — add, delete, reorder — before editing any slide's content.** Duplicating an edited slide clones the changes. Set the order in \`<p:sldIdLst>\`, then remove only unreferenced parts.
- **Never duplicate just the slide XML.** Register a new slide part, content type, relationship, unique IDs and list entry. Update slide and notes relationships. A duplicated slide can still reference a shared chart, embedded workbook or SmartArt part. Clone the corresponding parts and links where edits must be independent.
- Preserve text runs and their individual styles when replacing text. Flattening a whole paragraph to one run loses formatting. Keep original vector media parts when the renderer cannot read them.
- To reuse a template icon or image, duplicate a slide or layout that already contains it.

When filling in a template:

- Use \`xml.DOMParser\` and \`xml.XMLSerializer\`, preserving namespaces, prefixes, relationship targets and element order.
- **Template slots ≠ source items.** If the template shows 4 team members and you have 3, delete the 4th member's entire group (image + text boxes), not just its text — then check for orphaned visuals in QA.
- One \`<a:p>\` per list item — never concatenate items into a single paragraph. Copy the sibling \`<a:pPr>\` to preserve spacing, and put \`b="1"\` on the \`<a:rPr>\` of titles, section headers, and inline labels (\`Status:\`, \`Owner:\`).
- Let bullets inherit from the layout; only add \`<a:buChar>\`, \`<a:buAutoNum>\` (numbered), or \`<a:buNone>\` to override — never a literal \`•\` in the text.
- Text with leading or trailing spaces needs \`xml:space="preserve"\` on its \`<a:t>\`.

## Deck content and flow

- **One message per slide.** A deck goes theme by theme, message by message.
- **A common structure is the pyramid:** the main message up front, an executive summary that previews the sections, the sections themselves, then a conclusion, usually with next steps that act on the findings.
- **Match the structure to the size of the deck.** A short deck might not need an introduction and a conclusion; a long deck might need dividers between topics.
- **Build toward what the deck is for:** a decision, consensus, a celebration, resolving a disagreement, or opening a discussion.
- **Build for how it will be used.** A live deck gets narration and possibly discussion; a pre-read has to carry the whole narrative itself. An executive audience in a live meeting needs few words and highly visual slides. Detailed, word-heavy slides are sometimes right for subject-matter experts or for a deck read offline. Analytical reports lean on charts and tables.
- **Size a live deck to the talk:** about 1.5 to 2 minutes per slide, with time left for questions if there will be any.

## Design Ideas

**Don't create boring slides.** Plain bullets on a white background won't impress anyone. Consider ideas from this list for each slide.

### Before Starting

- **Pick a bold, content-informed color palette**: The palette should feel designed for THIS topic. If swapping your colors into a completely different presentation would still "work," you haven't made specific enough choices.
- **Dominance over equality**: One color should dominate (60-70% visual weight), with 1-2 supporting tones and one sharp accent. Never give all colors equal weight.
- **Dark/light contrast**: Dark backgrounds for title + conclusion slides, light for content ("sandwich" structure). Or commit to dark throughout for a premium feel.
- **Commit to a visual motif**: Pick ONE distinctive element and repeat it — rounded image frames, icons in colored circles. Carry it across every slide. **Do not use a color bar or accent stripe as your motif** (see Avoid list).

### Color Palettes

Choose colors that match your topic — don't default to generic blue. Use these palettes as inspiration:

| Theme | Primary | Secondary | Accent |
|-------|---------|-----------|--------|
| **Midnight Executive** | \`1E2761\` (navy) | \`CADCFC\` (ice blue) | \`FFFFFF\` (white) |
| **Forest & Moss** | \`2C5F2D\` (forest) | \`97BC62\` (moss) | \`F5F5F5\` (cream) |
| **Coral Energy** | \`F96167\` (coral) | \`F9E795\` (gold) | \`2F3C7E\` (navy) |
| **Warm Terracotta** | \`B85042\` (terracotta) | \`E7E8D1\` (sand) | \`A7BEAE\` (sage) |
| **Ocean Gradient** | \`065A82\` (deep blue) | \`1C7293\` (teal) | \`21295C\` (midnight) |
| **Charcoal Minimal** | \`36454F\` (charcoal) | \`F2F2F2\` (off-white) | \`212121\` (black) |
| **Teal Trust** | \`028090\` (teal) | \`00A896\` (seafoam) | \`02C39A\` (mint) |
| **Berry & Cream** | \`6D2E46\` (berry) | \`A26769\` (dusty rose) | \`ECE2D0\` (cream) |
| **Sage Calm** | \`84B59F\` (sage) | \`69A297\` (eucalyptus) | \`50808E\` (slate) |
| **Cherry Bold** | \`990011\` (cherry) | \`FCF6F5\` (off-white) | \`2F3C7E\` (navy) |

### For Each Slide

**Every slide needs a visual element** — image, chart, icon, or shape. Text-only slides are forgettable.

**Layout options:**
- Two-column (text left, illustration on right)
- Icon + text rows (icon in colored circle, bold header, description below)
- 2x2 or 2x3 grid (image on one side, grid of content blocks on other)
- Half-bleed image (full left or right side) with content overlay

**Data display:**
- Large stat callouts (big numbers 60-72pt with small labels below)
- Comparison columns (before/after, pros/cons, side-by-side options)
- Timeline or process flow (numbered steps, arrows)

**Visual polish:**
- Icons in small colored circles next to section headers
- Italic accent text for key stats or taglines

### Typography

**Font names you write into the .pptx are rendered by the user's PowerPoint, not by this environment.** A viewer can substitute fonts it doesn't have — and for some fonts the substitute has different widths, so your QA preview can show text overflow (or fit) that the real deck won't have. To keep your QA trustworthy:

- **Safe fonts** (common Office choices, verify font availability in the target viewer): **Arial, Calibri, Cambria, Times New Roman, Courier New, Bookman Old Style, Century Schoolbook**. Use these for body text and anything where fit matters.
- **Headers with personality with familiar pairings**: pair a safe-list serif header (Cambria, Bookman Old Style, Century Schoolbook) with a safe-list sans body (Calibri or Arial). You get visual contrast without giving up reliable overflow checks.
- **If the user asks for a font outside the safe list** (e.g. Georgia or Trebuchet MS): use it where the user asked, but size those containers with extra slack (~10%) and don't trust QA text-fit on those elements — the preview of that font is approximate. If the user hasn't specified, prefer safe-list fonts for body text.
- **QA-unreliable fonts** (substitute has different widths — overflow checks can be wrong): Georgia, Trebuchet MS, Impact, Arial Black, Garamond, Consolas, Palatino Linotype. Calibri Light substitution varies by environment; treat as QA-unreliable. Fine for titles/accents with slack; don't trust QA text-fit on these.
- **Never default to Aptos** — Office's post-2023 default may be substituted in previews and is missing from older Office installs.

| Element | Size |
|---------|------|
| Slide title | 36-44pt bold |
| Section header | 20-24pt bold |
| Body text | 14-16pt |
| Captions | 10-12pt muted |

### Spacing

- 0.5" minimum margins
- 0.3-0.5" between content blocks
- Leave breathing room—don't fill every inch

### Avoid (Common Mistakes)

- **Don't repeat the same layout** — vary columns, cards, and callouts across slides
- **Don't end a slide title with a period**
- **Don't let titles drift between slides of the same type** — content slides with the title at the top put it at the same position, font, size, and alignment on every slide; a different slide type (a section divider with the title mid-slide) can place it differently
- **Don't change how chart labels look from chart to chart** — axis and data labels use the same color, font, and size on every chart in the deck; vary one only where a chart needs it (a second axis, a highlighted series, a label sitting on a dark bar)
- **Don't center body text** — left-align paragraphs and lists; center only titles
- **Don't skimp on size contrast** — titles need 36pt+ to stand out from 14-16pt body
- **Don't default to blue** — pick colors that reflect the specific topic
- **Don't mix spacing randomly** — choose 0.3" or 0.5" gaps and use consistently
- **Don't style one slide and leave the rest plain** — commit fully or keep it simple throughout
- **Don't create text-only slides** — add images, icons, charts, or visual elements; avoid plain title + bullets
- **Don't forget text box padding** — when aligning lines or shapes with text edges, set \`margin: 0\` on the text box or offset the shape to account for padding
- **Don't use low-contrast elements** — icons AND text need strong contrast against the background; avoid light text on light backgrounds or dark text on dark backgrounds
- **NEVER use accent lines under titles** — these are a hallmark of AI-generated slides; use whitespace or background color instead
- **NEVER add decorative color bars or accent stripes** — this includes: header/footer bars spanning the slide width, vertical sidebar stripes down one edge of the slide, thin accent stripes along one edge of a card or content block, and "single-side borders" on rectangles. These read as AI-generated filler. If you want to set a card apart, use a subtle background tint, a drop shadow, or an icon — not an edge stripe.
- **Don't default to cream/beige backgrounds** — when no background is specified, use white (\`FFFFFF\`) or the user's brand palette; avoid warm-neutral defaults like \`F5F5DC\`, \`FAF0E6\`, \`FAEBD7\`, \`FFF8E1\`
- **Don't ship text that overflows its shape** — if text doesn't fit, reduce font size, split across slides, or enlarge the container; never leave content cut off or spilling past bounds. **Don't shrink below the sizes in the Typography table** (body text 14pt, captions 10pt) in a deck you create — once you reach that floor, cut words, enlarge the container, or split the slide instead; when editing an existing deck or template, match its sizes

## QA (Required)

Your first render usually has a few real issues — overlaps, overflow, misalignment. Find and fix those, re-render only the slides you changed, and stop.

### Content QA (required)

Inspect the saved slides in order. Read titles, chart labels and values, table cells, sources and speaker notes back against the brief. Check underlying chart data, category order and figures repeated in text. Check for missing content, typos, wrong order.

**When using templates, check for leftover placeholder text:** Search the extracted content for filler such as repeated Xs, lorem ipsum, insert prompts, dummy layouts and unreplaced placeholders. Fix every leftover before declaring success.

### File QA (required)

Run \`inspect_office_file\` with \`kind: "check"\` on the saved file. For a template, also pass \`against_file_entry_id\` in a comparison check. This separates new findings from inherited problems. Check the standalone result too, including relationships, content types, slide IDs and linked chart parts. Inspect embedded workbook ranges and native chart XML when applicable. Repair new defects in the generator, regenerate and recheck. A clean package check cannot prove PowerPoint compatibility. Check for repeated chart elements and broken animation targets. When deleting an animated shape, remove its timing references too. Remove the slide’s \`<p:timing>\` element if no animations should remain. Recheck any surviving animation targets.

### Visual QA (required)

Run \`inspect_office_file\` with \`kind: "structure"\` to inspect resolved bounds, explicit fonts, overlap and off-slide findings. Page through all slides and findings. Inspect every slide as rendered when the environment can show it. Check the following even during layout. Geometry alone cannot verify wrapping, font substitution or contrast.

- **Text overflow or text cut off at a box or slide boundary — check this first.** It is the most common defect and always user-visible. (For a font the previewer renders unreliably per Typography, the preview is approximate: trust the ~10% slack you left, not its apparent fit.)
- Overlapping elements (text through shapes, lines through words, stacked elements)
- Source citations or footers colliding with content above
- Elements too close (< 0.3" gaps) or cards/sections nearly touching
- Uneven gaps (large empty area in one place, cramped in another)
- Insufficient margin from slide edges (< 0.5")
- Columns or similar elements not aligned consistently
- Low-contrast text (e.g., light gray text on cream-colored background)
- Template decoration mispositioned after text replacement — e.g., a title underline positioned for one line, but the replaced title wrapped to two
- Low-contrast icons (e.g., dark icons on dark backgrounds without a contrasting circle)
- Text boxes too narrow causing excessive wrapping
- Titles at different heights, or chart labels that look different from chart to chart, across slides of the same type — compare slides with each other, not only each slide with itself
- A word or number broken across two lines — a word split mid-word, or a figure separated from its unit ("26" on one line, "M" on the next)
- Leftover placeholder content

Fix issues, regenerate the render from the revised deck and check affected slides again. If rendering is unavailable, describe the checks completed and say explicitly that visual inspection is outstanding.

## Example · a claim, a native chart with source data and a reading cue

\`\`\`js
const deck = new PptxGenJS();
deck.layout = 'LAYOUT_WIDE';
const palette = {
  dk1: '152F32', lt1: 'FFFFFF', dk2: '304E52', lt2: 'E1EFED',
  accent1: '006D62', accent2: 'B74C30', accent3: '254F86',
  accent4: '774380', accent5: '796115', accent6: '3D6842',
  hlink: '175A99', folHlink: '774380'
};
deck.theme = { headFontFace: 'Cambria', bodyFontFace: 'Calibri' };
const { text1: ink, background1: paper, accent1: accent } = deck.SchemeColor;
deck.defineSlideMaster({
  title: 'Evidence', background: { color: paper },
  objects: [{ placeholder: { text: '', options: {
    name: 'claim', type: 'title', x: 0.7, y: 1, w: 12, h: 0.83,
    fontSize: 36, bold: true, margin: 0, color: ink, align: 'left'
  } } }, { placeholder: { text: '', options: {
    name: 'source', type: 'body', x: 0.7, y: 6.7, w: 11.9, h: 0.3,
    fontSize: 12, margin: 0, color: ink, align: 'left'
  } } }]
});
deck.addSection({ title: 'Operations' });
const page = deck.addSlide({ masterName: 'Evidence', sectionTitle: 'Operations' });
const data = [42, 51, 58];
const gain = data[2] - data[0];
const text = (objectName, s, x, y, w, h, size, style = {}) =>
  page.addText(s, { objectName, isTextBox: true, x, y, w, h, fontSize: size, margin: 0, color: ink, ...style });
text('Period', 'Repairs / Q1', 0.7, 0.5, 11.9, 0.2, 12, { color: accent, bold: true });
page.addText('March closed ' + gain + ' more repairs than January', { placeholder: 'claim', objectName: 'Finding' });
page.addChart(deck.ChartType.bar, [{
  name: 'Closed repairs', labels: ['Jan', 'Feb', 'Mar'], values: data
}], {
  x: 0.6, y: 2.25, w: 7.9, h: 4.1, barDir: 'col', chartColors: [accent],
  objectName: 'Closed repairs', altText: 'Completed repairs by month, January through March',
  showTitle: true, title: 'Completed jobs by month', titleFontFace: '+mj-lt', titleFontSize: 16,
  catAxisLabelColor: ink, valAxisLabelColor: ink, valGridLine: { color: palette.lt2, size: 0.7 },
  catGridLine: { style: 'none' },
  valAxisMinVal: 0, catAxisLabelFontSize: 14, valAxisLabelFontSize: 14,
  catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt', dataLabelFontFace: '+mn-lt',
  showValue: true, dataLabelPosition: 'inEnd', dataLabelColor: paper, dataLabelFormatCode: '0',
  dataLabelFontBold: true, dataLabelFontSize: 16, showLegend: false
});
text('Total', String(data.reduce((a, b) => a + b, 0)), 9.1, 2.55, 3.4, 1.15, 64, { color: accent, bold: true });
text('Total label', 'repairs closed in Q1', 9.1, 4, 3.4, 0.7, 16);
page.addText('Source · Workshop log, Jan–Mar · completed jobs', { placeholder: 'source', objectName: 'Source' });
page.addNotes('Count completed jobs only. The log does not show the size of the backlog.');
const parts = zip.unzipSync(await deck.write({ outputType: 'uint8array' }));
const path = 'ppt/theme/theme1.xml';
const theme = new xml.DOMParser().parseFromString(zip.strFromU8(parts[path]), 'application/xml');
const scheme = theme.getElementsByTagName('a:clrScheme')[0];
scheme.setAttribute('name', 'Workshop');
for (const [key, hex] of Object.entries(palette)) {
  const slot = scheme.getElementsByTagName('a:' + key)[0];
  const color = theme.createElementNS(scheme.namespaceURI, 'a:srgbClr');
  color.setAttribute('val', hex);
  slot.replaceChild(color, slot.firstChild);
}
parts[path] = zip.strToU8(new xml.XMLSerializer().serializeToString(theme));
return zip.zipSync(parts);
\`\`\`\n`;

const documentGuide = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/docx/SKILL.md -->

# DOCX creation, editing, and analysis

A \`.docx\` is a ZIP archive of XML files. Choose your approach by task:

| Task | Approach |
|---|---|
| **Create** a new document | Use \`run_office_script\` with a .docx filename and the supplied \`docx\` library. See the gotchas below. |
| **Edit** an existing document | Use \`edit_document\` for targeted replacements, \`docx.patchDocument\` for explicit {{key}} placeholders or edit selected XML parts in a copy. |
| **Read** content | Inspect the structure and read exact paragraphs with \`read_office_content\`. Use the script for other parts such as notes or headers. |

## Creating with docx-js — gotchas

Use the provided \`docx\` module directly and return \`docx.Packer.toArrayBuffer(document)\`.

- **Page size defaults to A4.** For US Letter set \`page: { size: { width: 12240, height: 15840 } }\` (DXA; 1440 = 1″).
- **Landscape:** pass portrait dimensions and \`orientation: PageOrientation.LANDSCAPE\` — docx-js swaps width/height internally.
- **Tables need dual widths:** set \`columnWidths\` on the table AND \`width\` on every cell, both in \`WidthType.DXA\` (PERCENTAGE breaks in Google Docs). Column widths must sum to the table width.
- **Table shading:** use \`ShadingType.CLEAR\`, never \`SOLID\` (renders black).
- **Lists:** never insert \`•\` literally; use a \`numbering\` config with \`LevelFormat.BULLET\`.
- **\`ImageRun\` requires \`type:\`** (\`"png"\`, \`"jpg"\`, …).
- **\`PageBreak\` must be inside a \`Paragraph\`.**
- **Never use \`\\n\`** — use separate \`Paragraph\` elements.
- **Headings:** style every level you use (\`title\`, \`heading1\`, \`heading2\`…) in \`styles.default\`: \`heading1: { run: { font: "Arial", size: 32, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } }\`. Every level needs its own font (even with a document default), \`before\` and \`after\` (even if 0) and \`keepNext\`: the built-in styles set none of them.
- **TOC:** headings must use built-in \`HeadingLevel.*\`; custom heading styles need \`outlineLevel\` set or they won't appear.
- **Don't use a table as a horizontal rule** — use a paragraph bottom border instead.
- **Dot-leader / right-aligned-on-same-line:** use \`PositionalTab\` (\`alignment: PositionalTabAlignment.RIGHT\`, \`leader: PositionalTabLeader.DOT\`) inside a \`TextRun\`, not literal \`.\` or space padding.

## Verify the output

Check the saved file and inspect its rendered pages when available. Keep folder-only entries out of manually assembled ZIPs. Verify headings, paragraph flow, section breaks, page numbers, table dimensions, repeated headers, required clauses, names and dates. Compare the start, changed passages and ending with the original. Inspect page boundaries and wrapping after changes. If pages cannot be rendered here, report visual verification as outstanding.

## Editing existing documents

Legacy .doc files require conversion to .docx first. Preserve template sections, headers, numbering, fields and styles. Keep part paths and namespace prefixes stable. Leave formatting whitespace intact. For raw edits, modify only the relevant parts with the supplied XML DOM, repackage and check the copy against the original.

Word splits text across many \`<w:r>\` runs (revision ids, spell-check markers), so a phrase you can see in the document often doesn't exist as a contiguous string in the XML. Match across adjacent runs and keep character formatting. Only coalesce equivalent runs in the same context. Do not merge across field, link, comment, bookmark or revision boundaries.

**Tracked changes:** compare the original and edited XML with the named reviewer in mind. Check for edits outside \`<w:ins>\` and \`<w:del>\` even if the accepted view looks right. Wrap runs in \`<w:ins>\`/\`<w:del>\` with \`w:id\`, \`w:author\`, \`w:date\` attributes. Inside \`<w:del>\`, the text element is \`<w:delText>\`, not \`<w:t>\`. A deleted paragraph mark (\`<w:pPr><w:rPr><w:del w:id=".." w:author=".." w:date=".."/></w:rPr></w:pPr>\`) means "merge this paragraph into the next" — so deleting a paragraph outright is that plus a \`<w:del>\` around every run. The \`<w:del/>\` must come before the rPr's other children; their order is schema-enforced.

For a requested clean copy, resolve revisions on a copy, keeping inserted content and removing deleted runs. Accepting a deleted paragraph mark should join that paragraph to the one below it, so a paragraph whose runs are *all* deleted vanishes. Check the XML, especially around spacer paragraphs, before treating an apparent empty bullet in a preview as a document defect.

## Comments

Comments require six cross-linked files. Use the existing parts if present. For modern threaded comments, maintain \`comments.xml\`, \`commentsExtended.xml\`, \`commentsIds.xml\`, \`commentsExtensible.xml\`, the relationships and content-type overrides together. Allocate distinct IDs and preserve parent links for replies. Place matching \`<w:commentRangeStart>\`, \`<w:commentRangeEnd>\` and \`<w:commentReference>\` markers in \`word/document.xml\` so each comment anchors to the intended passage. Check the saved references and ranges. Do not claim a visible comment from the presence of a comment part alone.

## Example · a decision brief with a real table

\`\`\`js
const { Document, Paragraph, Table, TableRow, TableCell, TextRun, HeadingLevel, Packer, WidthType } = docx;
const widths = [3600, 5100];
const width = n => ({ size: n, type: WidthType.DXA });
const row = (values, header = false) => new TableRow({
  tableHeader: header, cantSplit: true,
  children: values.map((text, i) => new TableCell({
    width: width(widths[i]),
    ...(header ? { shading: { type: docx.ShadingType.CLEAR, fill: 'DDEFE9' } } : {}),
    children: [new Paragraph({ children: [new TextRun({ text, bold: header })] })]
  }))
});
const report = new Document({
  styles: { default: {
    document: { run: { font: 'Arial', size: 23, color: '192F34' }, paragraph: { spacing: { after: 140, line: 300 } } },
    title: {
      run: { font: 'Arial', size: 44, color: '152F32', bold: true },
      paragraph: { spacing: { before: 0, after: 200 }, keepNext: true }
    },
    heading1: {
      run: { font: 'Arial', size: 32, color: '006D62', bold: true },
      paragraph: { spacing: { before: 240, after: 120 }, keepNext: true }
    }
  } },
  sections: [{ children: [
    new Paragraph({ text: 'Repair desk review', heading: HeadingLevel.TITLE, keepNext: true }),
    new Paragraph('The desk closed 151 repairs in Q1. Backlog data is missing.'),
    new Paragraph({ text: 'Completed work', heading: HeadingLevel.HEADING_1, keepNext: true }),
    new Table({ columnWidths: widths, width: width(widths[0] + widths[1]), rows: [
      row(['Month', 'Closed repairs'], true), row(['Jan', '42']), row(['Feb', '51']), row(['Mar', '58'])
    ] }),
    new Paragraph('Source · Workshop log, first quarter.'),
    new Paragraph({ text: 'Before changing staffing', heading: HeadingLevel.HEADING_1, keepNext: true }),
    new Paragraph({ text: 'Compare incoming jobs with closures.', bullet: { level: 0 } })
  ] }]
});
return Packer.toArrayBuffer(report);
\`\`\`\n`;

const workbook = `<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/xlsx/SKILL.md -->

# XLSX creation, editing, and analysis

| Task | Approach |
|---|---|
| **Create** or **edit** with formulas/formatting | Use \`run_office_script\` with a .xlsx filename and the supplied \`XLSX\` for formulas. Use targeted sheet and style XML edits for unsupported formatting. |
| **Bulk data** in or out | Read \`XLSX.read(inputs[id].bytes, { type: 'array' })\` once, then compute locally. Preserve keys, including leading zeroes, and keep imported text literal. |
| **Quick look** at a sheet | \`inspect_office_file\` for sheet names, dimensions, errors and missing caches. |
| **Read** a model (formulas *and* values) | \`read_office_content\` for exact A1 ranges or inspect both \`f\` and \`v\` on cells in the script. |

## Requirements for every output

- **Professional font** (Arial, Times New Roman) throughout, unless the user says otherwise.
- **Zero formula errors.** Check the saved file with \`inspect_office_file\` using \`kind: "structure"\`. Inspect every error and missing cache. If an error predates the change, establish this on the same cell in the untouched original.
- **Use formulas, never hardcoded results.** For a SheetJS cell write \`sheet.B10 = { t: 'n', f: 'SUM(B2:B9)', v: total }\`. Compute the saved value independently from the inputs. The formula remains editable and must update when inputs change.
- **Follow the user's spec literally.** Exact tab names, exact column headers, and the formula they spelled out. A redesign that computes something else fails, however elegant.
- **Document every assumption and hardcoded number** where the reader will see it — a cell comment, or an adjacent cell at a table's end. Cite a real source when one exists (\`Source: Company 10-K, FY2024, Page 45, Revenue Note, [SEC EDGAR URL]\`); when the number came from the user, say so plainly.
- **A workbook *you create* for someone to fill in** needs a short legend naming which cells to edit, and one example row of realistic values showing the expected format. Never add such a row to a file you were asked to edit.
- **Editing an existing file: match its conventions exactly.** They override every guideline here. Find its designated input cells first — a distinct font color, fill, or shading marks them — write only there, and leave every existing formula untouched.

## Recalculation and verification for every workbook with formulas

Cherry Mobile stores formulas and their last values. It has no spreadsheet calculation engine. For each new formula, set \`f\` without a leading equals sign and \`v\` to the independently computed value. For direct XML edits update the matching \`<f>\` and \`<v>\` in the correct type. Never retain a stale value for a changed formula. Scalar edits can leave dependent caches stale until the workbook is opened and recalculated.

Inspect all relevant sheets and ranges, including hidden or filtered rows in scope. Page through all findings with \`finding_offset\`. Compare formula, inputs, result and number format for sample rows, totals and edge cases. Check for blanks, duplicate keys, conflicting records and unmatched joins before aggregating. Preserve conflicting rows, label exclusions and avoid double-counting. Validate the original assumptions and reconcile totals independently.

**A successful recalculation alone cannot establish correctness.** An off-by-one
range or a reference to the wrong row yields a clean, error-free file with wrong numbers.
Write 2–3 formulas first and check they pull the values you expect, before building out a grid.

For external links, unsupported functions and dependent cells, preserve the original formulas and distinguish missing, stale and verified values. Avoid fabricated results or fallbacks that conceal a missing dependency. Fix new errors and recheck. If actual recalculation is unavailable, explicitly report what remains unverified. Never describe a cached preview as a recalculation.

## Choosing formulas that survive verification

- **Prefer Excel-2007-era functions** — \`SUMIFS\`, \`INDEX\`, \`MATCH\`, \`IFERROR\`, \`SUMPRODUCT\` — which need no prefix.
- **These six post-2007 functions require an \`_xlfn.\` prefix**, because SheetJS writes your formula into the XML verbatim and Excel stores post-2007 names prefixed (its UI hides the prefix): \`_xlfn.TEXTJOIN\`, \`_xlfn.CONCAT\`, \`_xlfn.IFS\`, \`_xlfn.SWITCH\`, \`_xlfn.MAXIFS\`, \`_xlfn.MINIFS\`. Written bare, each yields \`#NAME?\`.
- **Avoid \`XLOOKUP\`, \`XMATCH\`, \`SORT\`, \`FILTER\`, \`UNIQUE\` and \`SEQUENCE\` for new workbooks here.** Spill metadata and calculation support cannot be assumed in the mobile writer. Use \`INDEX\`/\`MATCH\` for lookups and sort, filter and de-duplicate in JavaScript when preparing output rows.
- Check balanced brackets and argument counts such as a missing second argument to \`ROUND\`. A saved result does not validate syntax.

## SheetJS and workbook XML gotchas

- Preserve both formulas and saved values. Turning the whole file into values and saving it destroys formulas. A missing result is distinct from zero or an empty string.
- **Merged cells: write the top-left anchor only.** Do not edit merged followers, shared or array formulas as scalar cells.
- The mobile output is .xlsx. Preserve the original when macros are involved. Do not claim a macro-enabled round trip.
- **A sheet name containing a space must be quoted** in a cross-sheet reference: \`='Assumptions Inputs'!$B$5\`. Unquoted, it evaluates to \`#VALUE!\`.
- **Inspect drawings, text boxes, shapes, rich text and slicers before editing.** A SheetJS round trip can discard them, styles and charts. Prefer \`edit_workbook\` for scalar changes. Patch specific XML parts for richer changes. Preserve untouched parts, relationships, formatting runs and style indices.
- **Nothing mends a malformed workbook**: an unclosed quote in a number format (\`'0.00 "USD'\`), a defined name starting with \`=\`, or duplicate or empty table headers are saved as written, and Excel may offer to repair the file.
- **Every new formula needs the intended number format.** Supply the SheetJS \`z\` format for dates, percentages and currency. Otherwise a date can display as 45337 and 30% as 0.3.
- For new chart XML, disable rounded corners and title/legend overlays. Keep axes visible where applicable and cross-reference the actual axis IDs, including for a date axis.

## Financial models

Unless the user says otherwise, or the existing file already does something else.

**Color:** blue text (\`0,0,255\`) for hardcoded inputs and scenario levers · black for formulas ·
green (\`0,128,0\`) for links to another sheet · red (\`255,0,0\`) for links to another file ·
yellow fill (\`255,255,0\`) for key assumptions and cells the user should fill in.

**Numbers:** currency \`$#,##0\`, with the unit named in the header (\`Revenue ($mm)\`) · zeros
render as \`-\`, including in percentages (\`$#,##0;($#,##0);-\`) · negatives in parentheses ·
percentages \`0.0%\`, **stored as fractions** (\`0.15\` renders \`15.0%\`; storing \`15\` renders
\`1500.0%\`) · valuation multiples \`0.0x\` · years as text (\`"2024"\`, never \`2,024\`).

**Structure:** every assumption in its own labeled cell, referenced by the formulas that use it
(\`=B5*(1+$B$6)\`, never \`=B5*1.05\`) · formulas consistent across every projection period, since a
lone edited cell mid-row is the commonest silent error · guard denominators that can be zero.

## Example · flag both sides of a conflict and subtotal confirmed rows

\`\`\`js
const rows = [['001', 'Ada', 12], ['002', 'Kai', 7], ['001', 'Bo', 20], ['003', 'Lee', 5]];
const counts = new Map();
for (const [id] of rows) counts.set(id, (counts.get(id) || 0) + 1);
const last = rows.length + 1;
const entries = rows.map(([id, buyer, amount], i) => [
  id, buyer, amount, {
    t: 's', v: id && counts.get(id) === 1 ? 'Confirmed' : 'Review',
    f: 'IF(AND(A' + (i+2) + '<>"",COUNTIF(A$2:A$' + last + ',A' + (i+2) + ')=1),"Confirmed","Review")'
  }
]);
const sheet = XLSX.utils.aoa_to_sheet([['Order', 'Buyer', 'Units', 'Status'], ...entries]);
const total = entries.reduce((sum, r) => sum + (r[3].v === 'Confirmed' ? r[2] : 0), 0);
XLSX.utils.sheet_add_aoa(sheet, [['Confirmed units', null, {
  t: 'n', f: 'SUMIF(D2:D' + last + ',"Confirmed",C2:C' + last + ')', v: total, z: '#,##0'
}]], { origin: 'A' + (last + 1) });
sheet['!cols'] = [20, 17, 12, 15].map(wch => ({ wch }));
sheet['!autofilter'] = { ref: 'A1:D' + last };
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, 'Orders');
return XLSX.write(book, { bookType: 'xlsx', type: 'array' });
\`\`\`

Choose matching rules for the actual identifiers. COUNTIF ignores case and treats some characters as wildcards. Check saved ranges, row counts and exceptions.\n`;

/** The same validated package format as a user install. Only the selected reference enters a turn. */
export function cherryOfficeFiles(): SkillPackageFiles {
  const encoder = new TextEncoder();
  return new Map([
    ['SKILL.md', encoder.encode(entry)],
    ['LICENSE.txt', encoder.encode(ANTHROPIC_SKILL_LICENSE)],
    ['references/presentation.md', encoder.encode(presentation)],
    ['references/document.md', encoder.encode(documentGuide)],
    ['references/workbook.md', encoder.encode(workbook)],
  ]);
}
