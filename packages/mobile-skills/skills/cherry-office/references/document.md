<!-- Anthropic, Apache-2.0 (LICENSE.txt). Cherry Studio adapted tool calls, runtime and file delivery.
https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/docx/SKILL.md -->

# DOCX creation, editing, and analysis

A `.docx` is a ZIP archive of XML files. Choose your approach by task:

| Task | Approach |
|---|---|
| **Create** a new document | Use `run_office_script` with a .docx filename and the supplied `docx` library. See the gotchas below. |
| **Edit** an existing document | Use `edit_document` for targeted replacements, `docx.patchDocument` for explicit {{key}} placeholders or edit selected XML parts in a copy. |
| **Read** content | Inspect the structure and read exact paragraphs with `read_office_content`. Use the script for other parts such as notes or headers. |
| **Compare** two documents' text | `compare_documents` compares locally extracted PDF/DOCX/PPTX text only (not layout, signatures or visuals) and never replaces `inspect_office_file` (`kind: "check"` / `against_file_entry_id`) or `source_sha256` verification. Verify `read_pdf_page` OCR output from scanned PDFs against rendered pages. |

## Creating with docx-js — gotchas

Use the provided `docx` module directly and return `docx.Packer.toArrayBuffer(document)`.

- **Page size defaults to A4.** For US Letter set `page: { size: { width: 12240, height: 15840 } }` (DXA; 1440 = 1″).
- **Landscape:** pass portrait dimensions and `orientation: PageOrientation.LANDSCAPE` — docx-js swaps width/height internally.
- **Tables need dual widths:** set `columnWidths` on the table AND `width` on every cell, both in `WidthType.DXA` (PERCENTAGE breaks in Google Docs). Column widths must sum to the table width.
- **Table shading:** use `ShadingType.CLEAR`, never `SOLID` (renders black).
- **Lists:** never insert `•` literally; use a `numbering` config with `LevelFormat.BULLET`.
- **`ImageRun` requires `type:`** (`"png"`, `"jpg"`, …).
- **`PageBreak` must be inside a `Paragraph`.**
- **Never use `\n`** — use separate `Paragraph` elements.
- **Headings:** style every level you use (`title`, `heading1`, `heading2`…) in `styles.default`: `heading1: { run: { font: "Arial", size: 32, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } }`. Every level needs its own font (even with a document default), `before` and `after` (even if 0) and `keepNext`: the built-in styles set none of them.
- **TOC:** headings must use built-in `HeadingLevel.*`; custom heading styles need `outlineLevel` set or they won't appear.
- **Don't use a table as a horizontal rule** — use a paragraph bottom border instead.
- **Dot-leader / right-aligned-on-same-line:** use `PositionalTab` (`alignment: PositionalTabAlignment.RIGHT`, `leader: PositionalTabLeader.DOT`) inside a `TextRun`, not literal `.` or space padding.

## Verify the output

Check the saved file and inspect its rendered pages when available. Keep folder-only entries out of manually assembled ZIPs. Verify headings, paragraph flow, section breaks, page numbers, table dimensions, repeated headers, required clauses, names and dates. Compare the start, changed passages and ending with the original. Inspect page boundaries and wrapping after changes. If pages cannot be rendered here, report visual verification as outstanding.

## Editing existing documents

Legacy .doc files require conversion to .docx first. Preserve template sections, headers, numbering, fields and styles. Keep part paths and namespace prefixes stable. Leave formatting whitespace intact. For raw edits, modify only the relevant parts with the supplied XML DOM, repackage and check the copy against the original.

Word splits text across many `<w:r>` runs (revision ids, spell-check markers), so a phrase you can see in the document often doesn't exist as a contiguous string in the XML. Match across adjacent runs and keep character formatting. Only coalesce equivalent runs in the same context. Do not merge across field, link, comment, bookmark or revision boundaries.

**Tracked changes:** compare the original and edited XML with the named reviewer in mind. Check for edits outside `<w:ins>` and `<w:del>` even if the accepted view looks right. Wrap runs in `<w:ins>`/`<w:del>` with `w:id`, `w:author`, `w:date` attributes. Inside `<w:del>`, the text element is `<w:delText>`, not `<w:t>`. A deleted paragraph mark (`<w:pPr><w:rPr><w:del w:id=".." w:author=".." w:date=".."/></w:rPr></w:pPr>`) means "merge this paragraph into the next" — so deleting a paragraph outright is that plus a `<w:del>` around every run. The `<w:del/>` must come before the rPr's other children; their order is schema-enforced.

For a requested clean copy, resolve revisions on a copy, keeping inserted content and removing deleted runs. Accepting a deleted paragraph mark should join that paragraph to the one below it, so a paragraph whose runs are *all* deleted vanishes. Check the XML, especially around spacer paragraphs, before treating an apparent empty bullet in a preview as a document defect.

## Comments

Comments require six cross-linked files. Use the existing parts if present. For modern threaded comments, maintain `comments.xml`, `commentsExtended.xml`, `commentsIds.xml`, `commentsExtensible.xml`, the relationships and content-type overrides together. Allocate distinct IDs and preserve parent links for replies. Place matching `<w:commentRangeStart>`, `<w:commentRangeEnd>` and `<w:commentReference>` markers in `word/document.xml` so each comment anchors to the intended passage. Check the saved references and ranges. Do not claim a visible comment from the presence of a comment part alone.

## Example · a decision brief with a real table

```js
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
```
