---
name: cherry-office
description: Create or redesign editable PowerPoint decks, Word documents and Excel workbooks with source checks, visual hierarchy and native Office elements.
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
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

Choose among the tools available this turn. For quick, simple files—including simple Excel tables with same-sheet numeric SUM totals ({ op: "sum", range: "B2:B5" })—use the compact create tools directly and skip reading the full reference guide when the brief fits create_workbook. Use run_office_script for custom layouts, charts, complex/chained formulas or rich styling. Supply a matching filename and the necessary input IDs. The app provides JavaScript, inputs[id].bytes, zip and xml. Return file bytes, or log findings and return nothing when inspecting. The script has no shell, filesystem or network. Discover deferred tools by exact name via tool_search. Examples illustrate APIs. Replace all sample content and choose a visual direction for this audience.

For an existing file, inspect and read the original first. Use the returned source_sha256 for a targeted edit into a new copy. Keep unaffected parts intact, including styles, charts and links. Compare against the original with against_file_entry_id when checking the result.

When create_workbook returns verification.status "passed", its package health, sheet names/cell counts and saved SUM formulas are already verified on the final persisted file—deliver directly without extra inspect_office_file or read_office_content calls (still confirm source numbers and assumptions). Otherwise inspect the saved file's structure and check findings, then read back critical content against the brief. Resolve discrepancies before handing over the actual file. Package checks cannot confirm visual fit or factual accuracy.
