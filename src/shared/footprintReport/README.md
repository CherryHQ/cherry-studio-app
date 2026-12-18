# Footprint Report Shared Domain

Platform- and React-independent TypeScript domain module powering Cherry Mobile's Footprint & AI
Report Center (`src/frontend/features/home/aiUsage/`).

Following [Code Organization](../../../docs/references/code-organization.md), this capability stays
in `src/shared/footprintReport` rather than creating a new workspace package because it is
app-local pure logic with no standalone WebView runtime or external consumer.

## Responsibilities

- **Annual Activity Heatmap** uses `summarizeActivity` for the header and reports. Only the
  heatmap view calls `buildActivityHeatmap` to generate the trailing-year matrix with adaptive
  `0..4` intensity levels, `daysTogether`, `currentStreak`, `longestStreak`, and `peakDay`.
- **Peak Rhythm Classification** (`classifyPeakRhythm`): Maps local invocation timestamps into 24-hour
  buckets, a 2-hour peak window, and a rhythm persona (`early_bird`, `morning_maker`,
  `afternoon_builder`, `evening_thinker`, `night_owl`, or `balanced`).
- **Period Aggregation & Privacy Redaction** (`collectRedactedFootprintSummary`,
  `aggregateFootprintPeriod`, `sanitizeDisplayLabel`,
  `redactSummaryPayload`, `assertPrivacySafeSummary`): Aggregates `daily | weekly | monthly | yearly`
  statistics into a privacy-redacted `RedactedFootprintSummary` that never ingests or emits raw
  transcripts, prompts, credentials, file paths, or URLs.
- **Editorial Report Synthesis** uses `generateDeterministicFootprintReport` to produce four
  offline slides. `buildSkillReportPromptInput` validates the same summary before preparing
  a user-editable chat request. The AI response stays in chat. The Skill schema tests use
  `parseSkillFootprintReportJson` to validate the bundled example.
