import { BUILT_IN_HTML_SKILL_NAME, CHERRY_SKILL_COMPATIBILITY } from '@/shared/data/types/skill';

import type { SkillPackageFiles } from './skillPackage';

const entry = `---
name: ${BUILT_IN_HTML_SKILL_NAME}
description: Create or redesign a standalone HTML file explicitly requested for saving, sharing or opening as a web page. Keep ordinary answers, code examples, interactive chat cards and visualizations in chat.
compatibility: ${CHERRY_SKILL_COMPATIBILITY}
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry HTML

Check the current request, even if this Skill was loaded earlier. Only create a file for an explicit standalone page or HTML file request. For an in-chat calculator, chart, form or explanation use the available native card or Markdown. A card limitation, a mention of HTML or a previous file does not authorize a new file. For a requested edit, read the actual source first. Preserve unrelated behavior and use edit_file for a small change.

Work in the user's language. Choose the relevant guide via read_skill_file with this skill_id. For a small edit skip unrelated reading. Examples demonstrate techniques. Replace their data, copy and visual direction.

- An article, landing page or visual explanation → references/visual-design.md
- A data report with linked filters → references/dashboard.md
- A calculator or interactive explorer → references/interactive.md
- A slide deck in HTML → references/presentation.md
- Large files, recovery or conversion → references/delivery.md

Default to one portable .html file. Write an explicit head containing the UTF-8 declaration, mobile viewport, meaningful title and inline styles. The app adds file metadata to this head. Put content and any necessary scripts in the body. Use real controls that work by touch and keyboard. Keep core content visible on first load. For offline use, embed essential assets without network dependencies. The file viewer has no app bridge or local file access. Treat input as data, escape markup and use textContent for user text. Do not embed secrets or assume persistent browser storage.

Use write_file once when the page fits. Target at most 1 MiB including metadata for in-app preview. Verify the saved receipt, required sections and critical calculations. Distinguish source checks from a rendered or interactive test. Deliver only the requested files.\n`;

const visual = `# Visual direction

Start with the reader's next action and the evidence or story they need. Respect a supplied design first. Pick one organizing idea from the subject. An editorial piece might open with a short quote and a typographic timeline. A product page might put the real product in use next to its main action. A technical explanation can build one labeled diagram in stages. Remove decoration that competes with the reading path.

Let the smallest screen set the order. Use a fluid grid, a legible text measure and system fonts with fallbacks for the user's script. Establish hierarchy through type, contrast, alignment and space. Use an accent where it carries meaning. Vary density with the content. Reserve cards for groups people need to compare or operate independently. Do not invent customers, endorsements or unavailable imagery.

## Example · a lead and reading column that reflow together

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The night shift</title>
<style>
body{margin:0;background:#f4f1e9;color:#20251f}
main{max-width:68rem;margin:auto;padding:clamp(1rem,5vw,4rem);display:grid;gap:2rem;align-items:start}
header{border-top:4px solid #953827;padding-top:1rem;color:#953827;font:600 1rem system-ui}
h1{font:clamp(2.6rem,7vw,5rem)/1.02 Georgia,serif;letter-spacing:-.04em;color:#20251f}
article{font:1.12rem/1.65 system-ui;max-width:40em}
@media(min-width:48rem){main{grid-template-columns:2fr 3fr}}
</style></head>
<body>
<main><header>FIELD NOTES · 04<h1>The night shift</h1></header>
<article><h2>Before the first train</h2><p>At 04:10, the platform lights come on in sequence. A maintenance crew walks the line one last time.</p></article></main></body></html>
\`\`\`

At narrow widths let labels wrap, preserve zoom and avoid page-wide horizontal scrolling. Provide a text equivalent for meaningful graphics. If motion helps explain a change, honor reduced motion and keep the resting state useful.\n`;

const dashboard = `# Reports with one source of data

Define the unit, time window, grouping, inclusion rules and missing values before computing. Preserve conflicts and explain exclusions. Keep averages and peaks distinct. For a large input, use available computation tools to aggregate verified rows before writing. Include only the data needed for the requested interaction. Never hide required records to save space. For embedded JSON escape literal < characters as \\u003c so a data value cannot end the script element.

Drive every changing headline, chart and detail row from the same filtered data. Label units, show active filters and give an empty state distinct from a total of zero. Prefer native HTML or inline SVG for small charts and label values directly. Test that subtotals reconcile, switching back restores totals, and selecting one group does not leave another group's narrative.

## Example · linked summary and monthly bars

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Repair log · Q2</title>
<style>
body{margin:2rem auto;max-width:38rem;padding:0 1rem;font:1rem/1.5 system-ui;color:#152f32;background:#f8f6f0}
select{font:inherit;min-height:44px;padding:0 .75rem}
output{display:block;font-size:2rem;font-weight:700;margin-top:1rem}
p{display:grid;grid-template-columns:3rem 1fr 3ch;align-items:center;gap:.6rem}
meter{width:100%;height:1.8rem}
</style></head>
<body>
<main><h1>Repairs completed in Q2</h1>
<label>Station <select id="station"><option>All</option><option>East</option><option>West</option></select></label>
<output id="total" aria-live="polite"></output><div id="months"></div>
<small>Source · Confirmed entries in the repair log. Pending rows excluded.</small></main>
<script>
const data = [['Apr',21,14],['May',17,24],['Jun',26,23]];
const station = document.querySelector('#station');
const scale = Math.max(1,...data.map(([,east,west]) => east + west));
function render() {
  const rows = data.map(([month,east,west]) => [month,
    station.value === 'East' ? east : station.value === 'West' ? west : east + west]);
  document.querySelector('#total').textContent = rows.reduce((sum,row) => sum + row[1],0) + ' repairs';
  const months = document.querySelector('#months');
  months.replaceChildren();
  for (const [month,count] of rows) {
    const row = document.createElement('p');
    const bar = document.createElement('meter');
    bar.max = scale;
    bar.value = count;
    bar.setAttribute('aria-hidden','true');
    row.append(month,bar,String(count));
    months.append(row);
  }
}
station.addEventListener('change',render);
render();
</script></body></html>
\`\`\`

The common scale covers all months. Recalculate it when the data changes. Here the all-station total is 125, East is 64 and West is 61.\n`;

const interactive = `# Standalone tools and explanations

Make the key relationship visible before interaction. Keep a valid starting state. Bind controls to one calculation, name units and ranges, and update all dependent output together. Provide a reset for exploration. Put results close to the controls on a phone. Validate actual user input, distinguish empty from zero and prevent division by zero. Use labeled native controls and visible focus. Never depend on hover, a keyboard shortcut or dragging alone.

## Example · compare trip length against a fixed budget

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trip budget</title>
<style>
body{max-width:30rem;margin:2rem auto;padding:0 1rem;font:1rem/1.5 system-ui;color:#192d4c;background:white}
output{display:block;font-size:1.5rem;font-weight:600;margin:1rem 0}
input,button{min-height:44px;accent-color:#174c97;font:inherit}
input{width:100%;margin:0}button{padding:0 1rem}
</style></head>
<body>
<main><h1>How long can I stay?</h1><p>Budget $500 · $70 per day</p>
<label for="days">Days · 1 to 14</label><input id="days" type="range" min="1" max="14" value="5">
<output id="estimate" for="days" aria-live="polite"></output>
<button id="reset" type="button">Reset</button></main>
<script>
const days = document.querySelector('#days');
function update() {
  const cost = Number(days.value) * 70;
  const left = 500 - cost;
  const units = days.value === '1' ? ' day' : ' days';
  document.querySelector('#estimate').textContent = days.value + units + ' · $' + cost +
    (left < 0 ? ' · $' + -left + ' over budget' : ' · $' + left + ' left');
}
days.addEventListener('input',update);
document.querySelector('#reset').addEventListener('click',() => {
  days.value = days.defaultValue;
  update();
});
update();
</script></body></html>
\`\`\`

Check initial, boundary and reset values. Keep controls honest about local state. A mock submit, cloud sync, file upload or payment must never masquerade as a completed action.\n`;

const presentation = `# HTML presentations

Use this format for an explicitly requested web deck. For a native editable PowerPoint file use the Office tools. Plan one claim and its evidence per page. Vary visual rhythm with a cover, examples, comparisons and decisions as the story warrants. Keep every page in the document in reading order with the outermost data-slide attribute. Reserve the slide class for actual slides. Keep the full content present before any tap.

## Example · vertical reading on phones and 16:9 at the capture width

\`\`\`html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Workshop review</title>
<style>
*{box-sizing:border-box}
html{scroll-snap-type:y proximity}
body{margin:0;font:1.1rem/1.5 system-ui}
section{scroll-snap-align:start;display:grid;align-content:center;gap:1rem;padding:7vw;min-height:100svh;background:#142f32;color:#fbf9ee}
section+section{background:#fbf9ee;color:#142f32}
h1,h2,p{margin:0;max-width:24em}
h1,h2{font-size:clamp(2rem,5vw,4rem);line-height:1.1}
a{color:inherit;display:inline-block;padding:.8rem 0}
@media(min-width:60rem){section{min-height:0;aspect-ratio:16/9;width:100%;font-size:2rem}}
</style></head>
<body>
<section data-slide id="result"><p>WORKSHOP · Q2</p><h1>June closed 14 more repairs than April</h1>
<p>35 in April, 41 in May and 49 in June. Confirmed work only.</p><a href="#next">Next ↓</a></section>
<section data-slide id="next"><p>DECISION</p><h2>Check incoming work before adjusting staffing</h2>
<p>Completed repairs alone cannot establish a change in backlog.</p><a href="#result">Back to results ↑</a></section>
</body></html>
\`\`\`

The share panel captures a fresh copy at 1280 CSS pixels wide. Aim at 1280 × 720 per slide there. Split dense content at meaning boundaries. Avoid clipping, fixed overlays, nested scrolling, hidden-by-default content and slides that require animation to become visible. Exported PPT slides are images.\n`;

const delivery = `# Publishing and revision

Use an authorized workspace-relative path or a plain filename at the file-library root when there is no workspace. For an edit read the current file, use its file_entry_id with edit_file, and group related replacements. Use exact source text for files over 1 MiB or when replacing all matches. After a conflict read the latest version. Keep sections easy to target with stable, meaningful identifiers and line breaks.

Count UTF-8 bytes, including inline data, with room for generated file metadata. A direct write and a full in-app preview each support up to 1 MiB. A staged file may save successfully up to 5 MiB yet show only truncated source. Keep required content. Reduce repeated markup or unused media first. Explain any remaining preview limit.

If one write fits, use it. For a long new file when segmented writes are available, start write_file with mode part and part 1. Split between complete sections, preserve separators, reuse the returned filename and nextPart. Each part is at most 512 KiB. Only finish publishes. Use status with empty content for an uncertain staged receipt. After an interrupted finish check for an existing file before retrying. Never publish a second copy to verify the first.

Confirm fileEntryId, filename, size and revision. Inspect only the ranges needed for any unresolved check. Verify script references, event targets, data totals, closing tags and the requested interactions. If rendering is available and authorized, check a narrow phone and a wide layout, a changed value, reset and offline behavior. Otherwise report only source checks.

Sharing the original preserves the file. Image and slide conversion reload saved defaults at a width of 1280 CSS pixels, without transient filter or input state. Keep content in document flow and choose a useful default view. Use data-slide only for intentional slide boundaries.\n`;

export function cherryHtmlFiles(): SkillPackageFiles {
  const encoder = new TextEncoder();
  return new Map([
    ['SKILL.md', encoder.encode(entry)],
    ['references/visual-design.md', encoder.encode(visual)],
    ['references/dashboard.md', encoder.encode(dashboard)],
    ['references/interactive.md', encoder.encode(interactive)],
    ['references/presentation.md', encoder.encode(presentation)],
    ['references/delivery.md', encoder.encode(delivery)],
  ]);
}
