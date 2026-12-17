---
name: cherry-footprint-report
description: Synthesize magazine-style daily, weekly, monthly, or yearly AI footprint reports and shareable poster copy from a privacy-redacted local usage summary.
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry Footprint Report

Turn a user's privacy-redacted local AI footprint summary into an editorial, Wrapped-style report
or shareable promo page for daily, weekly, monthly, or yearly reflection.

Work in the user's language (`locale` in the summary or the user's active request language). Read
only the guide needed via `read_skill_file` with this `skill_id`:

- Editorial tone, persona storytelling, and privacy boundaries → `references/editorial-voice.md`
- Exact JSON card schema, character budgets, and optional poster HTML → `references/report-schema.md`

## Core Rules

1. **Privacy first.** Work strictly from aggregate counts, streaks, peak hours, top Agent/model
   labels, and creation tallies already supplied in the redacted summary. Never ask for, inspect,
   or quote raw chat transcripts, private prompts, API keys, local paths, or personal identifiers.
2. **Faithful numbers.** Never invent, round up, or extrapolate collaborations, streaks, dates,
   models, or creations that are absent from the summary. When a count is zero or a metric is
   missing, acknowledge a quiet period warmly instead of fabricating activity.
3. **Editorial restraint.** Write crisp, warm, magazine-grade copy—never accounting jargon, raw
   token ledgers, or hyperbolic filler. Keep every headline and metric short enough for mobile
   poster cards.
4. **Match the requested output.**
   - When asked for structured card data or in-app report synthesis, return one valid JSON object
     conforming to `references/report-schema.md` (with 4 slides: `cover`, `rhythm`, `creations`,
     `insight`).
   - When the user explicitly asks for a standalone shareable HTML promo page, pair with
     `write_file` to emit one offline-safe, mobile-first monochrome editorial `.html` file without
     external scripts or network fonts.
