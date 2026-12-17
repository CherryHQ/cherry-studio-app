import {
  addCalendarDays,
  diffCalendarDays,
  parseLocalDateKey,
  resolvePeriodWindow,
  toLocalDateKey,
} from './calendar';
import { buildActivityHeatmap } from './heatmap';
import { REDACTED_OMITTED_FIELDS, redactSummaryPayload, sanitizeDisplayLabel } from './redaction';
import { classifyPeakRhythm } from './rhythm';
import type {
  AggregateFootprintPeriodInput,
  CreationOutputsSummary,
  FootprintInvocationSample,
  FootprintRankedItemInput,
  RedactedFootprintSummary,
} from './types';

const nonNegInt = (value: number | null | undefined): number =>
  value !== null && value !== undefined && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;

function pickTopRanked(
  items: readonly FootprintRankedItemInput[] | undefined,
  totalCollaborations: number,
): { name: string; sharePercent: number; collaborations: number } | null {
  if (!items || items.length === 0) return null;
  const merged = new Map<string, number>();

  for (const item of items) {
    const name = sanitizeDisplayLabel(item.name ?? item.id);
    const collaborations = nonNegInt(item.collaborations);
    if (!name || collaborations <= 0) continue;
    merged.set(name, (merged.get(name) ?? 0) + collaborations);
  }

  if (merged.size === 0) return null;

  let topName = '';
  let topCount = -1;
  let rankedSum = 0;

  for (const [name, count] of merged) {
    rankedSum += count;
    if (count > topCount || (count === topCount && name.localeCompare(topName) < 0)) {
      topName = name;
      topCount = count;
    }
  }

  const denominator = Math.max(totalCollaborations, rankedSum, 1);
  return {
    name: topName,
    collaborations: topCount,
    sharePercent: Math.min(100, Math.round((topCount / denominator) * 100)),
  };
}

function rankingsFromSamples(
  samples: readonly FootprintInvocationSample[],
  kind: 'agent' | 'model',
): FootprintRankedItemInput[] {
  const counts = new Map<string, number>();
  for (const sample of samples) {
    const label = sanitizeDisplayLabel(
      kind === 'agent'
        ? (sample.sourceName ?? sample.sourceId)
        : (sample.modelName ?? sample.modelId),
    );
    if (!label) continue;
    counts.set(label, (counts.get(label) ?? 0) + Math.max(1, nonNegInt(sample.requestCount ?? 1)));
  }
  return [...counts.entries()].map(([name, collaborations]) => ({ name, collaborations }));
}

function computeCreationOutputs(
  input: AggregateFootprintPeriodInput,
  periodSamples: readonly FootprintInvocationSample[],
  periodDailyImages: number,
): CreationOutputsSummary {
  let sampleImages = 0;
  let sampleDocuments = 0;
  let sampleMiniApps = 0;
  let sampleCodeTurns = 0;

  for (const sample of periodSamples) {
    const weight = Math.max(1, nonNegInt(sample.requestCount ?? 1));
    if (sample.imageCount && sample.imageCount > 0) {
      sampleImages += nonNegInt(sample.imageCount);
    } else if (sample.modality === 'image') {
      sampleImages += weight;
    }
    if (sample.hasDocumentOutput) sampleDocuments += 1;
    if (sample.hasMiniAppOutput || sample.sourceType === 'mini-app') sampleMiniApps += 1;
    if (sample.hasCodeOutput) sampleCodeTurns += 1;
  }

  const images = Math.max(
    nonNegInt(input.totalImages),
    periodDailyImages,
    sampleImages,
    nonNegInt(input.extraCreations?.images),
  );
  const documents = Math.max(sampleDocuments, nonNegInt(input.extraCreations?.documents));
  const miniApps = Math.max(sampleMiniApps, nonNegInt(input.extraCreations?.miniApps));
  const codeTurns = Math.max(sampleCodeTurns, nonNegInt(input.extraCreations?.codeTurns));

  return {
    totalCreations: images + documents + miniApps + codeTurns,
    documents,
    images,
    miniApps,
    codeTurns,
  };
}

function computeLongestStreak(
  startDateKey: string,
  endDateKey: string,
  dayCounts: ReadonlyMap<string, number>,
): number {
  const start = parseLocalDateKey(startDateKey);
  const end = parseLocalDateKey(endDateKey);
  if (!start || !end) return 0;
  const days = diffCalendarDays(start, end) + 1;
  let best = 0;
  let running = 0;
  for (let offset = 0; offset < days; offset += 1) {
    const key = toLocalDateKey(addCalendarDays(start, offset));
    if ((dayCounts.get(key) ?? 0) > 0) {
      running += 1;
      if (running > best) best = running;
    } else {
      running = 0;
    }
  }
  return best;
}

/**
 * Aggregates usage records for a `daily | weekly | monthly | yearly` period into
 * a privacy-redacted summary safe for both deterministic rendering and AI Skills.
 */
export function aggregateFootprintPeriod(
  input: AggregateFootprintPeriodInput,
): RedactedFootprintSummary {
  const referenceDate = input.referenceDate ?? new Date();
  const window = resolvePeriodWindow(input.period, referenceDate);

  // Build trailing-year heatmap once for streak & daysTogether, while scoping totals to the active window.
  const annualHeatmap = buildActivityHeatmap({
    dailyRecords: input.dailyRecords,
    referenceDate,
    firstRecordAt: input.firstRecordAt,
    spanDays: 365,
  });

  let periodCollaborations = 0;
  let periodActiveDays = 0;
  let periodDailyImages = 0;
  let periodPeakDay: { date: string; count: number } | null = null;

  const mergedPeriodDays = new Map<string, number>();
  for (const record of input.dailyRecords) {
    if (
      !parseLocalDateKey(record.date) ||
      record.date < window.startDate ||
      record.date > window.endDate
    ) {
      continue;
    }
    periodDailyImages += nonNegInt(record.images);
    mergedPeriodDays.set(
      record.date,
      (mergedPeriodDays.get(record.date) ?? 0) + nonNegInt(record.requests),
    );
  }
  for (const [date, count] of mergedPeriodDays) {
    periodCollaborations += count;
    if (count > 0) {
      periodActiveDays += 1;
      if (
        !periodPeakDay ||
        count > periodPeakDay.count ||
        (count === periodPeakDay.count && date > periodPeakDay.date)
      ) {
        periodPeakDay = { date, count };
      }
    }
  }

  const periodSamples = (input.invocationSamples ?? []).filter((sample) => {
    const ms =
      typeof sample.createdAt === 'number' ? sample.createdAt : Date.parse(sample.createdAt);
    return Number.isFinite(ms) && ms >= window.fromMs && ms <= window.toMs;
  });

  // Fall back to sample counts when daily records are empty (e.g. brand-new daily query).
  if (periodCollaborations === 0 && periodSamples.length > 0) {
    for (const sample of periodSamples) {
      periodCollaborations += Math.max(1, nonNegInt(sample.requestCount ?? 1));
    }
    if (periodActiveDays === 0) periodActiveDays = 1;
  }

  const rhythm = classifyPeakRhythm(periodSamples.map((sample) => sample.createdAt));

  return redactSummaryPayload({
    schemaVersion: 1,
    period: input.period,
    periodStart: window.startDate,
    periodEnd: window.endDate,
    locale: input.locale ?? 'en-US',
    daysTogether: annualHeatmap.daysTogether,
    activeDays: periodActiveDays,
    totalCollaborations: periodCollaborations,
    currentStreak: annualHeatmap.currentStreak,
    longestStreak:
      input.period === 'yearly'
        ? annualHeatmap.longestStreak
        : computeLongestStreak(window.startDate, window.endDate, mergedPeriodDays),
    peakDay: periodPeakDay,
    favoriteAgent: pickTopRanked(
      input.agentRankings?.length
        ? input.agentRankings
        : rankingsFromSamples(periodSamples, 'agent'),
      periodCollaborations,
    ),
    favoriteModel: pickTopRanked(
      input.modelRankings?.length
        ? input.modelRankings
        : rankingsFromSamples(periodSamples, 'model'),
      periodCollaborations,
    ),
    rhythm: {
      persona: rhythm.persona,
      peakHour: rhythm.peakHour,
      peakWindowLabel: rhythm.peakWindowLabel,
    },
    creations: computeCreationOutputs(input, periodSamples, periodDailyImages),
    privacy: {
      redacted: true,
      omittedFields: REDACTED_OMITTED_FIELDS,
    },
  });
}
