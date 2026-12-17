# Report Document Schema & Poster Budgets

When returning structured data for Cherry Studio's `ReportStoryCard` and poster export, emit one
JSON object matching `FootprintReportDocument` (`schemaVersion: 1`):

```json
{
  "title": "Your Week with Cherry",
  "subtitle": "28 collaborations across 5 focused days.",
  "personaBadge": "Night Owl",
  "heroStats": [
    { "id": "collaborations", "label": "Collaborations", "value": "28", "detail": "5 active days" },
    { "id": "days-together", "label": "Days together", "value": "94", "detail": "5-day streak" },
    { "id": "creations", "label": "Creations", "value": "7", "detail": "22:00–24:00" }
  ],
  "highlights": [
    {
      "id": "partner",
      "eyebrow": "Top Partner",
      "title": "Writing Studio",
      "metric": "62%",
      "body": "Most paired with claude-sonnet-4."
    }
  ],
  "warmInsight": "Late-night quiet was your creative studio this week.",
  "nextPeriodSuggestion": "Save a reusable Skill for your favorite drafting loop.",
  "slides": [
    {
      "id": "slide-cover",
      "kind": "cover",
      "eyebrow": "CHERRY FOOTPRINT · WEEKLY",
      "headline": "Your Week with Cherry",
      "subheadline": "2026-12-11 – 2026-12-17",
      "badge": "Night Owl",
      "metrics": [{ "id": "m1", "label": "Collaborations", "value": "28" }],
      "body": "Five steady days of drafting, sketching, and problem solving.",
      "footnote": "Local aggregates only — no chat transcripts included."
    }
  ]
}
```

## Slot Character Budgets (Mobile Readability)

- `title` / slide `headline`: <= 72 characters (ideal 14–36)
- `subtitle` / `subheadline`: <= 120 characters (ideal 24–64)
- `personaBadge` / slide `badge`: <= 32 characters
- `heroStats` / slide `metrics`: 2–4 items; `label` <= 28 chars, `value` <= 24 chars
- `highlights`: 3 concise cards; `body` <= 180 chars
- `slides`: 4 cards in order: `cover`, `rhythm`, `creations`, `insight`; each `body` <= 240 chars
- `warmInsight`: <= 220 chars; `nextPeriodSuggestion`: <= 180 chars

## Optional Standalone Promo HTML

Only when the user explicitly requests an HTML file, write a single self-contained `.html` file
with UTF-8 charset, `width=device-width,initial-scale=1` viewport, monochrome editorial typography
with high-contrast light/dark support (`prefers-color-scheme`), zero external assets, and clean
vertical poster sections mirroring the 4 slides above.
