<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/pptx/SKILL.md -->

# PPTX creation, editing, and analysis

A `.pptx` is a ZIP archive of XML files. Choose your approach by task:

| Task | Approach |
|---|---|
| **Create** a new deck | Use `run_office_script` with a .pptx filename and the supplied `PptxGenJS` constructor. Build a [structured deck](#structured-decks) unless the user asks for a quick throwaway. |
| **Edit** an existing deck, or build from a template | Inspect the original. Use `edit_presentation` for targeted changes. Otherwise unpack the input bytes, edit the necessary package parts and zip a new copy. |
| **Read** content | Use `inspect_office_file` for the slide inventory, structure and images, then `read_office_content` for exact text. Read the relevant slide, chart and notes parts in the script for anything missing. |
| **Compare** deck text | `compare_documents` compares locally extracted slide text only (not layout, charts or visuals) and never replaces `inspect_office_file` (`kind: "check"` / `against_file_entry_id`) or visual QA. Verify `read_pdf_page` OCR output from scanned PDFs against rendered pages. |

## Creating with pptxgenjs — gotchas

Create one `new PptxGenJS()` per output. The app provides the library and accepts the returned bytes.

- **Set `pres.layout` before adding slides.** The default canvas is `LAYOUT_16x9` = **10" × 5.625"**, not 13.3" wide. Coordinates past the edge are written, not clamped — the shape just isn't on the slide. (`LAYOUT_WIDE` is 13.3" × 7.5".)
- **Hex colors: never `#`, never 8 digits.** `color: "FF0000"`. Both a leading `#` and alpha baked into the hex (`"00000020"`) **corrupt the file**. For translucency: `transparency: 0-100` on fills and images, `opacity: 0.0-1.0` on shadows — each is silently ignored on the other.
- **pptxgenjs mutates option objects in place** (converts values to EMU on first use). Never share one `shadow`/options object across two `add*` calls — build a fresh object each time.
- **Shadow `offset` must be ≥ 0** — a negative offset corrupts the file. To cast a shadow upward, use `angle: 270` with a positive offset.
- **`letterSpacing` is silently ignored** — the real option is `charSpacing`.
- **Lists:** `bullet: true` on each item, never a literal `•` (renders double bullets). Set `breakLine: true` on every array item except the last. Space bulleted paragraphs with `paraSpaceAfter`, not `lineSpacing` (huge gaps).
- **One `new PptxGenJS()` per output file** — never reuse an instance.
- **`rectRadius` only works on `ROUNDED_RECTANGLE`**, not `RECTANGLE`.
- **Gradient fills aren't supported** — use a gradient image as the background instead.
- **Every `addText` call without a `placeholder` needs `isTextBox: true`** — without it the shape lacks `txBox="1"`, so screen readers announce the text as a "graphic" instead of a text box. No visual change.
- **Text boxes have built-in internal padding** — set `margin: 0` whenever text must align with a shape, line, or icon at the same x.
- **Speaker notes go in `slide.addNotes("...")`** (plain text, once per slide), never in a text box on the slide.
- **Keep charts native.** Use `addChart()` for everything PowerPoint can chart (pass an array of `{type, data, options}` for combos). For PowerPoint-native features the library doesn't expose (trendlines, error bars), compute the extra series yourself or post-process the generated OOXML — do not fall back to a rendered image. Only chart types PowerPoint has no native form for (Sankey, network, chord) go in as images.
- **Default charts render bare** — no title, no data labels, dated palette. Set `showTitle` + `title`, `showValue: true` + `dataLabelPosition`, `chartColors: [...]` from your palette, and quiet the frame (`catAxisLabelColor`/`valAxisLabelColor`, `valGridLine: { color, size }`, `catGridLine: { style: "none" }`, `showLegend: false` for a single series).
- **On a stacked bar or column chart, `dataLabelPosition` must be `ctr`, `inEnd`, or `inBase`.** `outEnd` **corrupts the file**.
- **A combo series using `secondaryValAxis`/`secondaryCatAxis` needs both `valAxes` and `catAxes` on the chart options, two entries each.** Without them pptxgenjs writes axis *ids* it never declares, and PowerPoint **discards that chart** and reports the file as corrupt. Supplying only `valAxes` is not enough.
- **After saving, verify the deck.** See [File QA](#file-qa-required).
- **Never reorder the children of `<p:presentation>`.** pptxgenjs writes `<p:notesMasterIdLst>` right after `<p:sldIdLst>` and points both masters at one theme part. PowerPoint reads that happily — move the element and the same deck becomes unopenable.
- **Icons:** use available PNG/JPEG artwork at adequate resolution (at least 256px for a rasterized icon) via `slide.addImage({ data: 'data:' + inputs[id].mediaType + ';base64,' + inputs[id].base64, x, y, w, h })`. The data URI prefix is required. Use native shapes for diagrams.
- **`defineSlideMaster()` creates a slide *layout*, not a master** — one `slideLayoutN.xml` per call, under a single master you cannot change. Call them layouts when talking to the user.
- **`pres.company` and a `defineSlideMaster()` `title` are written into the XML unescaped** — an `&` in either (`"Harrow & Sons"`) leaves `docProps/app.xml` or the layout unparseable, and the package check fails. Write `&amp;` there, and in the matching `masterName`. `title`, `subject`, `author`, section titles, `objectName`, notes and slide text are escaped for you.

### Structured decks

A deck built on a theme, layouts, placeholders and sections can be restyled in one place and edited in PowerPoint without fighting it. Build every new deck this way unless the user asks for a quick throwaway.

1. **Theme first:** `const THEME = { name, headFontFace, bodyFontFace, colors: { dk1, lt1, dk2, lt2, accent1 … accent6, hlink, folHlink } }`, colors in hex. `pres.theme` takes the two fonts and nothing else. Name no font after that — titles get the heading font, other text the body font — except on chart text, which is hard-coded Arial: give its `*FontFace` options `"+mn-lt"` (theme body font; `"+mj-lt"` is the heading font).
2. **`const C = pres.SchemeColor` for every color** — `C.text1`/`C.text2` are `dk1`/`dk2`, `C.background1`/`C.background2` are `lt1`/`lt2`. These take hex only, read from `THEME`: `valGridLine.color`, `catGridLine.color`, `shadow.color`, and on a one-series bar chart `invertedColors` or more than one `chartColors`. A scheme color there is written as `<a:srgbClr val="bg2"/>` without complaint, and being hex, these will not follow a later change of theme.
3. **Sections:** `pres.addSection({ title })` just before that section's first slide, then `sectionTitle` on every `addSlide`. A slide without one — or, when sections are all declared up front, a table's auto-paged continuation slides — lands in a stray "Default-N" section.
4. **One layout per slide frame** (`defineSlideMaster()`): title, section divider, title only, chart + commentary, table; dark and light variants if the design alternates. Text regions are named placeholders carrying position, size, weight and `color` — chart, image and table placeholders need a `color` too, or prompt text and arrays of runs come out hard-coded `000000`. Footer text, logo and `slideNumber` go on the layout, never on a slide.
5. **Fill by name:** `addSlide({ masterName, sectionTitle })`, then `addText("…", { placeholder: "title" })` with no position, size or color — the placeholder's own options win, and anything it doesn't set (italic, `align`, `fontFace`) still applies; style one run with `[{ text, options }]`. A misspelt `placeholder` or `masterName` fails silently (a stray text box at 0,0; the blank layout). Only `title`, `body` and `chart` placeholders fill by name alone: `addImage({ placeholder })` takes the placeholder's x and y but not its size (a 1" × 1" picture) — pass `w`/`h` too. `addTable({ placeholder })` takes its x and y only — always pass `w`; when it auto-pages it ignores the placeholder and runs off the slide, so also pass `x`, `y` and `autoPageSlideStartY` (same as `y`, or continuation pages are laid out from the top margin), give the layout a `margin` whose bottom clears the footer, and fill the continuation slides' titles through `slide.newAutoPagedSlides`.
6. **A layout is the frame, not the "layout" Design Ideas means.** Cards, icons, stat callouts and images are still composed slide by slide on top of it, in scheme colors, each with an `objectName` — every Design Idea applies, and most content slides sit on the title-only layout.
7. **Write, then apply the theme.** PptxGenJS writes the fonts but uses the Office stock palette. In the same script, unzip the generated bytes, replace the theme color slots with the chosen values using the XML DOM and return the new ZIP. See the example below. Keep hex-only properties tied to your palette at creation time.

## Editing existing decks and templates

Pick layouts first. Map the source slide order, theme, layers, placeholders, charts, images and notes. Use actual previews when available. PptxGenJS creates new decks only. To preserve a supplied design, edit a copy of its parts. Legacy .ppt files need conversion to .pptx first. A template needs a presentation content type for .pptx output. Renaming alone does not convert a file.

- **Do all structural work — add, delete, reorder — before editing any slide's content.** Duplicating an edited slide clones the changes. Set the order in `<p:sldIdLst>`, then remove only unreferenced parts.
- **Never duplicate just the slide XML.** Register a new slide part, content type, relationship, unique IDs and list entry. Update slide and notes relationships. A duplicated slide can still reference a shared chart, embedded workbook or SmartArt part. Clone the corresponding parts and links where edits must be independent.
- Preserve text runs and their individual styles when replacing text. Flattening a whole paragraph to one run loses formatting. Keep original vector media parts when the renderer cannot read them.
- To reuse a template icon or image, duplicate a slide or layout that already contains it.

When filling in a template:

- Use `xml.DOMParser` and `xml.XMLSerializer`, preserving namespaces, prefixes, relationship targets and element order.
- **Template slots ≠ source items.** If the template shows 4 team members and you have 3, delete the 4th member's entire group (image + text boxes), not just its text — then check for orphaned visuals in QA.
- One `<a:p>` per list item — never concatenate items into a single paragraph. Copy the sibling `<a:pPr>` to preserve spacing, and put `b="1"` on the `<a:rPr>` of titles, section headers, and inline labels (`Status:`, `Owner:`).
- Let bullets inherit from the layout; only add `<a:buChar>`, `<a:buAutoNum>` (numbered), or `<a:buNone>` to override — never a literal `•` in the text.
- Text with leading or trailing spaces needs `xml:space="preserve"` on its `<a:t>`.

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
| **Midnight Executive** | `1E2761` (navy) | `CADCFC` (ice blue) | `FFFFFF` (white) |
| **Forest & Moss** | `2C5F2D` (forest) | `97BC62` (moss) | `F5F5F5` (cream) |
| **Coral Energy** | `F96167` (coral) | `F9E795` (gold) | `2F3C7E` (navy) |
| **Warm Terracotta** | `B85042` (terracotta) | `E7E8D1` (sand) | `A7BEAE` (sage) |
| **Ocean Gradient** | `065A82` (deep blue) | `1C7293` (teal) | `21295C` (midnight) |
| **Charcoal Minimal** | `36454F` (charcoal) | `F2F2F2` (off-white) | `212121` (black) |
| **Teal Trust** | `028090` (teal) | `00A896` (seafoam) | `02C39A` (mint) |
| **Berry & Cream** | `6D2E46` (berry) | `A26769` (dusty rose) | `ECE2D0` (cream) |
| **Sage Calm** | `84B59F` (sage) | `69A297` (eucalyptus) | `50808E` (slate) |
| **Cherry Bold** | `990011` (cherry) | `FCF6F5` (off-white) | `2F3C7E` (navy) |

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
- **Don't forget text box padding** — when aligning lines or shapes with text edges, set `margin: 0` on the text box or offset the shape to account for padding
- **Don't use low-contrast elements** — icons AND text need strong contrast against the background; avoid light text on light backgrounds or dark text on dark backgrounds
- **NEVER use accent lines under titles** — these are a hallmark of AI-generated slides; use whitespace or background color instead
- **NEVER add decorative color bars or accent stripes** — this includes: header/footer bars spanning the slide width, vertical sidebar stripes down one edge of the slide, thin accent stripes along one edge of a card or content block, and "single-side borders" on rectangles. These read as AI-generated filler. If you want to set a card apart, use a subtle background tint, a drop shadow, or an icon — not an edge stripe.
- **Don't default to cream/beige backgrounds** — when no background is specified, use white (`FFFFFF`) or the user's brand palette; avoid warm-neutral defaults like `F5F5DC`, `FAF0E6`, `FAEBD7`, `FFF8E1`
- **Don't ship text that overflows its shape** — if text doesn't fit, reduce font size, split across slides, or enlarge the container; never leave content cut off or spilling past bounds. **Don't shrink below the sizes in the Typography table** (body text 14pt, captions 10pt) in a deck you create — once you reach that floor, cut words, enlarge the container, or split the slide instead; when editing an existing deck or template, match its sizes

## QA (Required)

Your first render usually has a few real issues — overlaps, overflow, misalignment. Find and fix those, re-render only the slides you changed, and stop.

### Content QA (required)

Inspect the saved slides in order. Read titles, chart labels and values, table cells, sources and speaker notes back against the brief. Check underlying chart data, category order and figures repeated in text. Check for missing content, typos, wrong order.

**When using templates, check for leftover placeholder text:** Search the extracted content for filler such as repeated Xs, lorem ipsum, insert prompts, dummy layouts and unreplaced placeholders. Fix every leftover before declaring success.

### File QA (required)

Run `inspect_office_file` with `kind: "check"` on the saved file. For a template, also pass `against_file_entry_id` in a comparison check. This separates new findings from inherited problems. Check the standalone result too, including relationships, content types, slide IDs and linked chart parts. Inspect embedded workbook ranges and native chart XML when applicable. Repair new defects in the generator, regenerate and recheck. A clean package check cannot prove PowerPoint compatibility. Check for repeated chart elements and broken animation targets. When deleting an animated shape, remove its timing references too. Remove the slide’s `<p:timing>` element if no animations should remain. Recheck any surviving animation targets.

### Visual QA (required)

Run `inspect_office_file` with `kind: "structure"` to inspect resolved bounds, explicit fonts, overlap and off-slide findings. Page through all slides and findings. Inspect every slide as rendered when the environment can show it. Check the following even during layout. Geometry alone cannot verify wrapping, font substitution or contrast.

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

```js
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
```
