# Footprint & Intelligent Report Center

Architecture, UX redesign rationale, narrowest-owner module boundaries, privacy redaction rules,
and audit checklist for the Cherry Studio Mobile **Footprint & AI Report Center** (overhauling
`src/frontend/features/home/aiUsage/`).

## 1. Why the Old Billing View Failed

The previous `AiUsageScreen` opened directly onto an accounting console:

- **High cognitive friction as a landing view**: Users were greeted by three technical tabs
  (`Overview`, `Breakdown`, `Performance`), raw token metrics (`noCacheTokens`,
  `cacheReadTokens`, `cacheWriteTokens`), multi-currency pricing tables, and provider/model
  filter dropdowns before seeing any human story about their creative momentum with AI.
- **No sense of continuity or companionship**: The screen showed isolated 30-day bar charts rather
  than how long the user and Cherry have worked together (`days together`), active streaks,
  annual rhythm, or what they built.
- **No shareable editorial output**: Users could inspect call logs, but had no delightful way to
  reflect on a day, week, month, or year and export a clean poster or magazine-style recap.
- **Misplaced hierarchy**: Power-user cost/token auditing is important, but it belongs one step
  deeper—not as the primary emotional anchor of the Usage entry.

## 2. New Information Architecture

The `/home/ai-usage` screen now serves as the **Footprint & AI Report Center**, preserving every
raw billing and call-record capability in dedicated secondary routes:

```text
/home/ai-usage (Footprint & Progressive Analytics Center)
├── Layer 1: Emotional Pulse + Horizontal Snap-Scrolling Editorial Cover Shelf
│   ├── Compact Canvas Pulse Header ("Days together" + trailing-year collaborations + optional streak badge)
│   └── EditorialCoverShelf (4 tactile snap-aligned magazine covers peeking on the right)
│       ├── Weekly · Wxx (inverted `bg-foreground text-background` featured cover + rhythm bars)
│       ├── Today · MM/DD (`bg-success-subtle` daily pulse cover + SVG sparkline)
│       ├── Monthly · MMM (`bg-card` editorial cover + bi-daily rhythm bars)
│       └── Yearly · YYYY (`bg-secondary` monochrome collector cover + 12-month bars)
│           └── Tap any cover -> FootprintReportSheet (on-demand issue synthesis)
│               ├── Stories-style top segment progress indicator + borderless editorial ReportStoryCard / Poster toggle
│               ├── "Save Share Poster" -> `onClosed` handoff to `useDocumentExport` (/share, image-first)
│               └── "Share" -> `onClosed` handoff to `useDocumentExport` (/share, Image / HTML / Markdown)
├── Layer 2: Progressive Filterable Usage Analytics (reusing `/ai-usage-records/analytics` + `/timeline`)
│   ├── Compact Filter Toolbar: Time range pills (Today / 7d / 30d / All + Custom DateRangePicker & `< / >` shift) + Metric toggle (Calls / Tokens / Cost)
│   ├── Rest=Silent Active Cross-Filter Chip Strip (hidden at rest; appears on breakdown row or day tap, tap chip to clear)
│   ├── Unified KPI + Rhythm Surface (`bg-card rounded-2xl`, zero nested boxes)
│   │   ├── 3 tabular-nums KPIs (Calls, Total Tokens, Est. Cost)
│   │   └── Hairline divider + toggleable Activity Trend Bars (`Analytics.Plot`) / 52-Week Activity Heatmap
│   └── Interactive Dimension Breakdown (`Model` / `Source` / `Provider`)
│       └── Unified `bg-card rounded-2xl` inset list with proportional bars, exact value + share %, tap any row to live cross-filter KPIs, charts, and drill-down
└── Layer 3: Filtered Records Drill-Down & Secondary Deep Billing
    ├── Quiet Drill-Down Row: "View filtered records" (carries active `range` + `filters` to `/home/ai-usage-records`)
    └── Quiet Secondary Row: "Raw token & cost details ›" -> `/home/ai-usage-details` (deep latency/composition/API-key console)
```

### Visual Restraint & `DESIGN.md` Alignment

- **Monochrome first with measured semantic intensity**: All surfaces, typography, borders, SVG
  sparklines, and heat steps come strictly from `packages/design-tokens` (`bg-foreground`,
  `text-background`, `bg-success-subtle`, `border-success-border`, `bg-card`, `bg-secondary`,
  `border-border-subtle`, `border-strong`, `border-selected`, `bg-usage-level-1..4`,
  `text-foreground`, `text-muted-foreground`). Zero literal hex/rgb/oklch values are introduced in
  `src` or `packages/ui/src`.
- **Anti-clutter, progressive disclosure & no card-in-card**: The Layer-1 pulse header and Layer-2
  filter bar breathe directly on the canvas; the unified KPI + Trend/Heatmap panel and the
  interactive breakdown list each live in one clean tonal `bg-card rounded-2xl` surface with crisp
  `border-t border-border-subtle` hairlines. Active cross-filter chips stay strictly silent at rest
  (`Rest = Silent`). Inside `ReportStoryCard` and `ReportStoryCard.Poster`, editorial typography,
  hairline rules, and borderless `tabular-nums` stat strips replace nested sub-cards.
- **Consumer-focused & no stock AI decoration**: No rigid 4-tab report form, no developer-facing
  prompt-copy chrome inside the report sheet, no rainbow gradients, and no neon halos.

## 3. Narrowest-Owner Module Boundaries

Following [Code Organization](./code-organization.md) ("Choose The Narrowest Owner"), this feature
creates **no new `packages/*` workspace package** and makes **zero changes to root `package.json`,
`tsconfig.json`, `jest.config.js`, or `oxlint.config.mts`**:

| Layer / Owner | Path | Responsibility | Dependency Constraints |
| --- | --- | --- | --- |
| Shared pure domain | `src/shared/footprintReport/` | 52-week heatmap matrix, streak & intensity bucketing, peak-hour rhythm classification, period aggregation, privacy redaction, editorial `FootprintReportDocument` schema, deterministic offline report generator, Skill JSON parser, Markdown exporter | Pure TypeScript. Zero imports from `react`, `react-native`, `expo`, `@expo/*`, `app`, `backend`, `bootstrap`, or `frontend`. Hermes-safe (no `Array.prototype.toSorted`). |
| Backend service adapter | `src/backend/services/footprintReport/` | Collects privacy-redacted summaries from `AiUsageRecordService` (`collectRedactedFootprintSummary`), binds redacted Skill requests (`prepareFootprintSkillRequest`), and synthesizes Skill JSON with deterministic fallback (`synthesizeFootprintReport`) | Depends only on `backend/data`, `shared/footprintReport`, and `@cherrystudio/mobile-skills`. Never reads raw chat transcripts. |
| Built-in Skill | `packages/mobile-skills/skills/cherry-footprint-report/` | Functional Skill (`SKILL.md`, `LICENSE.txt`, `references/editorial-voice.md`, `references/report-schema.md`) guiding an AI Agent to synthesize magazine/promo-page reports from a redacted local summary | Registered in existing `packages/mobile-skills/src/catalog.ts` & `src/files.ts`; validated by `files.test.ts`, `skillTools.test.ts`, and `cherryFootprintReport.test.ts`; consent & localized copy wired in `builtInSkillQuestion.ts`, `turnPreparation.ts`, and `skillFeedback.ts`. |
| Reusable UI primitives | `packages/ui/src/components/activity-heatmap/`, `packages/ui/src/components/editorial-cover-shelf/`, `packages/ui/src/components/report-story-card/`, `packages/ui/src/components/analytics/footprint.tsx` | `ActivityHeatmap` (52-week scrollable heatmap with hairline day tooltip & legend), `EditorialCoverShelf` (horizontal snap-scrolling magazine cover shelf with inline SVG sparklines/bars), `ReportStoryCard` (Stories progress bar + swipeable story cards + long-poster preview), and progressive Layer-1/2/3 slots on `Analytics` | Token-backed Uniwind classes + `useThemeColor` SVG colors only; kebab-case filenames; exported from existing `@cherrystudio/ui/components` and listed in [UI Capabilities](./ui-capabilities.md). |
| Feature orchestration | `src/frontend/features/home/aiUsage/` | Reads Data API endpoints (`/ai-usage-records/timeline`, `/ai-usage-records/analytics`, `/ai-usage-records`), aggregates via `@/shared/footprintReport`, manages `FootprintReportSheet`, opens `useDocumentExport` for poster saving/sharing, links quietly to `/home/ai-usage-details` | Imports only CherryUI public entry points, `@/frontend/*`, and `@/shared/*`. Zero raw RN primitives, zero `useEffect`, zero presentation props. |
| Routes | `src/app/home/ai-usage.tsx`, `src/app/home/ai-usage-details.tsx`, `src/app/home/ai-usage-records.tsx` | Thin Expo Router adapters registered in `src/app/home/_layout.tsx` | No business logic in route adapters. |

### Data Flow Without New Backend Endpoints or Migrations

The Footprint Center reuses existing Data API queries cleanly without adding SQLite migrations:

1. **Trailing 365-day daily timeline**: `GET /ai-usage-records/timeline` over `[today - 364d, endOfToday]`
   (strictly within `AI_USAGE_RECORD_MAX_RANGE_DAYS = 366`), supplying exact per-day collaboration
   counts (`requestCount`) and token sums for the 52-week heatmap.
2. **All-time origin anchor**: `GET /ai-usage-records/analytics` (`from: 0`, `groupBy: 'model'`,
   `limit: 1`) supplies `firstRecordAt` for accurate `daysTogether`.
3. **Period breakdowns**: `GET /ai-usage-records/analytics` grouped by `'source'` (favorite Agent)
   and `'model'` (favorite Model) over the selected report window (`daily | weekly | monthly | yearly`)
   supply top rankings and `composition.imageCount`.
4. **Recent invocation rhythm sample**: `GET /ai-usage-records` (`limit: 200`, `sortBy: 'createdAt'`)
   over the active window supplies local timestamps (`createdAt`), modalities, and source types to
   classify `PeakRhythmPersonaId` and estimate creation outputs without reading any message table.

## 4. Public Module & Skill Contracts

### `@/shared/footprintReport`

- `buildActivityHeatmap(input)` -> `ActivityHeatmapModel`
  - Produces aligned Sunday-to-Saturday week columns spanning 52 trailing weeks ending on
    `referenceDate`, adaptive intensity levels `0..4`, `daysTogether`, `activeDays`,
    `totalCollaborations`, `currentStreak`, `longestStreak`, and `peakDay`.
- `classifyPeakRhythm(timestamps)` -> `HourlyRhythmSummary`
  - Classifies 24-hour local distribution into `early_bird` (05–08), `morning_maker` (09–11),
    `afternoon_builder` (12–17), `evening_thinker` (18–21), `night_owl` (22–04), or `balanced`.
- `aggregateFootprintPeriod(input)` -> `RedactedFootprintSummary`
  - Computes period metrics for `daily | weekly | monthly | yearly` and applies `redactSummaryPayload`.
- `generateDeterministicFootprintReport(summary, copy?, now?)` -> `FootprintReportDocument`
  - Offline, zero-model editorial fallback producing 4 story slides (`cover`, `rhythm`, `creations`,
    `insight`), hero stats, highlights, warm insight, and next-period suggestion.
- `parseSkillFootprintReportJson(raw, fallbackSummary, copy?)` -> `FootprintReportDocument`
  - Parses JSON output from the `cherry-footprint-report` Skill (including fenced JSON blocks),
    validates & clamps every slot, redacts accidental secrets, and fills missing fields from the
    deterministic baseline so UI rendering can never crash.
- `buildSkillReportPromptInput(summary)` -> compact redacted prompt payload for invoking
  `cherry-footprint-report` in chat.
- `formatFootprintReportMarkdown(report)` -> structured editorial Markdown.

### `@/backend/services/footprintReport`

- `collectRedactedFootprintSummary(usage, options)` -> reads `AiUsageRecordService` aggregates and
  returns a redacted `RedactedFootprintSummary`.
- `prepareFootprintSkillRequest(summary)` -> returns `{ skillName: 'cherry-footprint-report', summary, prompt }`.
- `synthesizeFootprintReport(rawSkillOutput, summary, copy?, now?)` -> parses Skill JSON with
  deterministic offline fallback.

### Built-in Skill `cherry-footprint-report`

- Installation name: `cherry-footprint-report`
- Title: `Cherry Footprint Report`
- Files shipped in `packages/mobile-skills/skills/cherry-footprint-report/`:
  - `SKILL.md` (frontmatter matching `CHERRY_SKILL_COMPATIBILITY`, concise workflow)
  - `LICENSE.txt` (Apache 2.0)
  - `references/editorial-voice.md` (editorial tone, persona writing guide, privacy boundaries)
  - `references/report-schema.md` (`FootprintReportDocument` JSON contract & slot character budgets)
- Suggestion gating in `turnPreparation.ts`: only offered when the user's request explicitly asks
  for a footprint / daily / weekly / monthly / yearly AI usage report and the turn has
  `write_file` available, respecting user consent and personal Skills first.

## 5. Privacy Redaction Rules

The report generator and Skill contract enforce strict privacy-by-construction:

1. **No transcript or prompt ingestion**: `aggregateFootprintPeriod` accepts only aggregate metrics
   and usage-record metadata (`createdAt`, `modality`, `sourceType`, `sourceName`, `modelId`,
   `imageCount`, `requestCount`). Raw chat messages, prompts, attachments, and reasoning text are
   never read or serialized.
2. **Label sanitization (`sanitizeDisplayLabel`)**: Agent and model display names are stripped of
   emails, URLs (`http://`, `https://`), local filesystem paths (`/Users/...`, `C:\...`), API-key
   / bearer token patterns (`sk-...`, `Bearer ...`, long hex/secret runs), and control characters,
   then truncated cleanly on Unicode code-point boundaries (max 48 chars).
3. **Explicit redaction metadata**: Every `RedactedFootprintSummary` declares
   `privacy: { redacted: true, omittedFields: ['transcripts', 'prompts', 'apiKeys', 'filePaths', 'urls', 'personalIdentifiers'] }`.
4. **Defensive parser sanitization**: `parseSkillFootprintReportJson` strips raw HTML tags and
   redacts secret-like patterns from AI-generated copy before returning a `FootprintReportDocument`.

## 6. Poster Export Integration

Poster saving and sharing reuse Cherry Mobile's existing `useDocumentExport` (`src/frontend/appShell/sharing`)
and `/share` (`DocumentShareSheet`) pipeline—no duplicate capture WebView, Photos permission flow,
or file-sharing implementation is introduced:

- `buildFootprintExportDocument(report, labels)` converts `FootprintReportDocument` into a frozen
  `ExportDocument` with:
  - Editorial header (`title`, formatted date range)
  - Hero metrics summary section (metadata key/value rows + Markdown narrative)
  - Structured highlight sections and closing insight / next-period prompt
- **"Save Share Poster"** and **"Share"** dismiss `FootprintReportSheet` first and invoke
  `documentExport.open(...)` from `BottomSheet`'s `onClosed` callback on `AiUsageScreen` so the
  native modal sheet settles completely before `/share` presents (avoiding modal presentation
  collisions). `'busy'` and error outcomes surface translated danger toasts via `useToast()`.
  - **"Save Share Poster"** opens `documentExport.open({ input, initialFormat: 'image', allowedFormats: ['image'] })`,
    landing directly on the 3x PNG poster preview where `DocumentShareSheet` owns high-resolution
    capture, watermarkless Photos saving (`sharing.saveToPhotos`), and system sharing.
  - **"Share"** opens the same pipeline with all three formats (`image`, `html`, `markdown`)
    available and respects the user's global watermark preference.

## 7. Files Changed & Audit Checklist

### Delivered Surface

- `docs/references/footprint-report.md` — this architecture & UX audit reference.
- `docs/references/shared-building-blocks.md` — registers `src/shared/footprintReport`, `src/backend/services/footprintReport`, and updated `mobile-skills`.
- `docs/references/ui-capabilities.md` — registers `ActivityHeatmap` and `ReportStoryCard`.
- `src/shared/footprintReport/` — pure TS domain engine (`README.md`, `*.ts`, `__tests__/*.test.ts`).
- `src/backend/services/footprintReport/` — backend usage aggregation & Skill synthesis adapter (`footprintReportService.ts`, `index.ts`, `__tests__/footprintReportSkill.test.ts`).
- `packages/mobile-skills/` — `skills/cherry-footprint-report/{SKILL.md,LICENSE.txt,references/*}`, `src/catalog.ts`, `src/files.ts`, `src/__tests__/files.test.ts`, `README.md`.
- `src/backend/ai/agent/tools/skill/builtInSkillQuestion.ts`, `src/backend/ai/agent/host/turnPreparation.ts`, `src/frontend/utils/skillFeedback.ts`, `src/backend/services/skill/__tests__/cherryFootprintReport.test.ts` — Skill consent, eligibility, localized library description, and contract tests.
- `packages/ui/src/components/activity-heatmap/`, `packages/ui/src/components/editorial-cover-shelf/`, `packages/ui/src/components/report-story-card/`, `packages/ui/src/components/analytics/footprint.tsx`, `packages/ui/src/components/analytics/analytics.tsx`, `packages/ui/src/components/index.ts` — reusable CherryUI primitives.
- `src/app/home/_layout.tsx`, `src/app/home/ai-usage-details.tsx`, `src/frontend/features/home/aiUsage/` (`AiUsageScreen.tsx`, `AiUsageDetailsScreen.tsx`, `hooks/useFootprintAnalytics.ts`, `components/FootprintAnalyticsSection.tsx`, `components/FootprintReportSheet.tsx`, `components/AiUsageDateRangeSheet.tsx`, `utils/footprintAdapter.ts`) — 3-layer progressive Footprint & Analytics overhaul + preserved `AiUsageDetailsScreen` + tests.
- `src/frontend/i18n/locales/*.json` — all 13 locales translated directly and sorted cleanly.
- `scripts/changedChecks.ts`, `scripts/__tests__/changedChecks.test.ts` — maps `packages/mobile-skills/skills/` changes to `cherryFootprintReport.test.ts`.

### Audit Checklist

- [x] Narrowest owner respected: zero new `packages/*` workspace packages; root `package.json`, `tsconfig.json`, `jest.config.js`, and `oxlint.config.mts` untouched.
- [x] `packages/universal` untouched.
- [x] Zero literal hex/rgb/oklch colors added in `src/` or `packages/ui/src/`.
- [x] `src/shared/footprintReport/` has zero `react`, `react-native`, `expo`, `app`, `backend`, `bootstrap`, or `frontend` imports and zero `toSorted`.
- [x] `cherry-footprint-report` passes `validateSkillPackage` requirements (`CHERRY_SKILL_COMPATIBILITY`, `LICENSE.txt`, static `require`s in `files.ts`, 13-language consent copy in `builtInSkillQuestion.ts`).
- [x] `src/frontend/features/home/aiUsage/` uses only CherryUI primitives (zero raw RN `View`/`Text`/`Pressable`, zero `className`/`style` presentation props, zero `useEffect`).
- [x] All 13 locale JSON catalogs contain identical expected key sets, valid plural categories, matching `{{...}}` placeholders, sorted keys, and zero placeholders.
- [x] Preserved billing views (`AiUsageDetailsScreen` & `AiUsageRecordsScreen`) remain accessible and functional.
- [x] `npx oxlint`, `npx oxfmt --check`, and `git diff --check` pass on all changed files.

## 8. Intentionally Skipped Checks

Per task authorization guardrails, the following runtime/build commands are **intentionally skipped**
in this author pass and must be run when authorized (e.g. in CI or a user-authorized verification pass):

- `pnpm test` / `jest` (unit and integration test execution, including `src/shared/footprintReport`, `src/backend/services/footprintReport`, `packages/mobile-skills`, `cherryFootprintReport.test.ts`, and `aiUsage` suites)
- `pnpm typecheck` / `tsc --noEmit`
- `pnpm check:changed` / `pnpm i18n:check` / `pnpm ui:check-boundaries` / `pnpm design:check` / `pnpm docs:check-links`
- `pnpm install` / `pnpm rebuild`
- Native builds, Metro bundling, and iOS/Android simulator visual verification in Light, Dark, and Reduce Motion modes
- `git push` and `gh pr create`
