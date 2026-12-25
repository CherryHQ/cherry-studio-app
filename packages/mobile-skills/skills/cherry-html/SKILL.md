---
name: cherry-html
description: Create or redesign a standalone HTML file explicitly requested for saving, sharing or opening as a web page. Keep ordinary answers, code examples, interactive chat cards and visualizations in chat.
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry HTML

Check the current request, even if this Skill was loaded earlier. Only create a file for an explicit standalone page or HTML file request. When the user asks for a single-page HTML interactive page or tool without explicitly ruling out a MiniApp and `mini_app_pack` is available, ask the user to choose between a standalone `.html` file and an installable Cherry MiniApp (`.miniapp`) before writing the file — use `ask_user_question` when offered, ask briefly in plain text when `ask_user_question` is unavailable (for example in automatic approval mode), or stop and report the choice needed to the parent when running as a delegated task. For an in-chat calculator, chart, form or explanation use the available native card or Markdown. A card limitation, a mention of HTML or a previous file does not authorize a new file. For a requested edit, read the actual source first. Preserve unrelated behavior and use edit_file for a small change.

Work in the user's language. Choose the relevant guide via read_skill_file with this skill_id. For a small edit skip unrelated reading. Examples demonstrate techniques. Replace their data, copy and visual direction.

- An article, landing page or visual explanation → references/visual-design.md
- A data report with linked filters → references/dashboard.md
- A calculator or interactive explanation → references/interactive.md
- A configurable playground with live preview and copyable prompt output → references/playground.md
- A slide deck in HTML → references/presentation.md
- Large files, recovery or conversion → references/delivery.md

Default to one portable .html file. Write an explicit head containing the UTF-8 declaration, mobile viewport, meaningful title and inline styles. The app adds file metadata to this head. Put content and any necessary scripts in the body. Use real controls that work by touch and keyboard. Keep core content visible on first load. For offline use, embed essential assets without network dependencies. The file viewer has no app bridge or local file access. Treat input as data, escape markup and use textContent for user text. Do not embed secrets or assume persistent browser storage.

Use write_file once when the page fits. Target at most 1 MiB including metadata for in-app preview. Verify the saved receipt, required sections and critical calculations. Distinguish source checks from a rendered or interactive test. Deliver only the requested files.
