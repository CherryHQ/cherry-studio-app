<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/xlsx/SKILL.md -->

# XLSX creation, editing, and analysis

| Task | Approach |
|---|---|
| **Simple table or basic same-sheet SUM total** | Use `create_workbook` with scalar cells and explicit `{ op: "sum", range: "B2:B5" }` cells (plain `"=..."` strings stay literal text). When `verification.status` is `"passed"`, deliver directly without extra `inspect_office_file` or `read_office_content` calls. |
| **Create** or **edit** with complex formulas/charts/rich formatting | Use `run_office_script` with a .xlsx filename and the supplied `XLSX` for formulas. Use targeted sheet and style XML edits for unsupported formatting. |
| **Bulk data** in or out | Read `XLSX.read(inputs[id].bytes, { type: 'array' })` once, then compute locally. Preserve keys, including leading zeroes, and keep imported text literal. |
| **Quick look** at a sheet | `inspect_office_file` for sheet names, dimensions, errors and missing caches. |
| **Read** a model (formulas *and* values) | `read_office_content` for exact A1 ranges or inspect both `f` and `v` on cells in the script. |
| **Filter or aggregate** flat tables locally | `query_data` filters and aggregates CSV/TSV/JSONL/JSON/XLSX/SQLite using cached values. Compare `rows.length` against `total` and `matched` (default 20, max 100 rows) before summarizing. |
| **Compare** two workbooks by key | `compare_workbooks` reconciles added, removed and changed rows by a unique key column using cached values. Keep `inspect_office_file` (`against_file_entry_id`) for package checks. |

## Requirements for every output

- **Professional font** (Arial, Times New Roman) throughout, unless the user says otherwise.
- **Zero formula errors.** When `create_workbook` returns `verification.status === "passed"`, package health, sheet names/cell counts and saved `SUM` formulas are already verified on the final file (still check business numbers and assumptions against the brief). For `run_office_script`, edits, missing receipts or `issues_found`, check the saved file with `inspect_office_file` using `kind: "structure"` and `kind: "check"`. Inspect every error and missing cache. If an error predates the change, establish this on the same cell in the untouched original.
- **Use formulas, never hardcoded results.** For a SheetJS cell write `sheet.B10 = { t: 'n', f: 'SUM(B2:B9)', v: total }`. Compute the saved value independently from the inputs. The formula remains editable and must update when inputs change.
- **Follow the user's spec literally.** Exact tab names, exact column headers, and the formula they spelled out. A redesign that computes something else fails, however elegant.
- **Document every assumption and hardcoded number** where the reader will see it — a cell comment, or an adjacent cell at a table's end. Cite a real source when one exists (`Source: Company 10-K, FY2024, Page 45, Revenue Note, [SEC EDGAR URL]`); when the number came from the user, say so plainly.
- **A workbook *you create* for someone to fill in** needs a short legend naming which cells to edit, and one example row of realistic values showing the expected format. Never add such a row to a file you were asked to edit.
- **Editing an existing file: match its conventions exactly.** They override every guideline here. Find its designated input cells first — a distinct font color, fill, or shading marks them — write only there, and leave every existing formula untouched.

## Recalculation and verification for every workbook with formulas

Cherry Mobile stores formulas and their last values. It has no spreadsheet calculation engine. For each new formula, set `f` without a leading equals sign and `v` to the independently computed value. For direct XML edits update the matching `<f>` and `<v>` in the correct type. Never retain a stale value for a changed formula. Scalar edits can leave dependent caches stale until the workbook is opened and recalculated.

For `create_workbook` outputs with `verification.status === "passed"`, skip duplicate `inspect_office_file`/`read_office_content` calls while still verifying source figures and assumptions. For `run_office_script`, edits, missing receipts or `issues_found`, inspect all relevant sheets and ranges, including hidden or filtered rows in scope. Page through all findings with `finding_offset`. Compare formula, inputs, result and number format for sample rows, totals and edge cases. Check for blanks, duplicate keys, conflicting records and unmatched joins before aggregating. Preserve conflicting rows, label exclusions and avoid double-counting. Validate the original assumptions and reconcile totals independently.

**A successful recalculation alone cannot establish correctness.** An off-by-one
range or a reference to the wrong row yields a clean, error-free file with wrong numbers.
Write 2–3 formulas first and check they pull the values you expect, before building out a grid.

For external links, unsupported functions and dependent cells, preserve the original formulas and distinguish missing, stale and verified values. Avoid fabricated results or fallbacks that conceal a missing dependency. Fix new errors and recheck. If actual recalculation is unavailable, explicitly report what remains unverified. Never describe a cached preview as a recalculation.

## Choosing formulas that survive verification

- **Prefer Excel-2007-era functions** — `SUMIFS`, `INDEX`, `MATCH`, `IFERROR`, `SUMPRODUCT` — which need no prefix.
- **These six post-2007 functions require an `_xlfn.` prefix**, because SheetJS writes your formula into the XML verbatim and Excel stores post-2007 names prefixed (its UI hides the prefix): `_xlfn.TEXTJOIN`, `_xlfn.CONCAT`, `_xlfn.IFS`, `_xlfn.SWITCH`, `_xlfn.MAXIFS`, `_xlfn.MINIFS`. Written bare, each yields `#NAME?`.
- **Avoid `XLOOKUP`, `XMATCH`, `SORT`, `FILTER`, `UNIQUE` and `SEQUENCE` for new workbooks here.** Spill metadata and calculation support cannot be assumed in the mobile writer. Use `INDEX`/`MATCH` for lookups and sort, filter and de-duplicate in JavaScript when preparing output rows.
- Check balanced brackets and argument counts such as a missing second argument to `ROUND`. A saved result does not validate syntax.

## SheetJS and workbook XML gotchas

- Preserve both formulas and saved values. Turning the whole file into values and saving it destroys formulas. A missing result is distinct from zero or an empty string.
- **Merged cells: write the top-left anchor only.** Do not edit merged followers, shared or array formulas as scalar cells.
- The mobile output is .xlsx. Preserve the original when macros are involved. Do not claim a macro-enabled round trip.
- **A sheet name containing a space must be quoted** in a cross-sheet reference: `='Assumptions Inputs'!$B$5`. Unquoted, it evaluates to `#VALUE!`.
- **Inspect drawings, text boxes, shapes, rich text and slicers before editing.** A SheetJS round trip can discard them, styles and charts. Prefer `edit_workbook` for scalar changes. Patch specific XML parts for richer changes. Preserve untouched parts, relationships, formatting runs and style indices.
- **Nothing mends a malformed workbook**: an unclosed quote in a number format (`'0.00 "USD'`), a defined name starting with `=`, or duplicate or empty table headers are saved as written, and Excel may offer to repair the file.
- **Every new formula needs the intended number format.** Supply the SheetJS `z` format for dates, percentages and currency. Otherwise a date can display as 45337 and 30% as 0.3.
- For new chart XML, disable rounded corners and title/legend overlays. Keep axes visible where applicable and cross-reference the actual axis IDs, including for a date axis.

## Financial models

Unless the user says otherwise, or the existing file already does something else.

**Color:** blue text (`0,0,255`) for hardcoded inputs and scenario levers · black for formulas ·
green (`0,128,0`) for links to another sheet · red (`255,0,0`) for links to another file ·
yellow fill (`255,255,0`) for key assumptions and cells the user should fill in.

**Numbers:** currency `$#,##0`, with the unit named in the header (`Revenue ($mm)`) · zeros
render as `-`, including in percentages (`$#,##0;($#,##0);-`) · negatives in parentheses ·
percentages `0.0%`, **stored as fractions** (`0.15` renders `15.0%`; storing `15` renders
`1500.0%`) · valuation multiples `0.0x` · years as text (`"2024"`, never `2,024`).

**Structure:** every assumption in its own labeled cell, referenced by the formulas that use it
(`=B5*(1+$B$6)`, never `=B5*1.05`) · formulas consistent across every projection period, since a
lone edited cell mid-row is the commonest silent error · guard denominators that can be zero.

## Example · flag both sides of a conflict and subtotal confirmed rows

```js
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
```

Choose matching rules for the actual identifiers. COUNTIF ignores case and treats some characters as wildcards. Check saved ranges, row counts and exceptions.
