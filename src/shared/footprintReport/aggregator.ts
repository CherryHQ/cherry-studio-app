import { parseLocalDateKey, resolvePeriodWindow } from './calendar';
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

function pickTopRanked(
  items: readonly FootprintRankedItemInput[] | undefined,
  totalCollaborations: number,
): { name: string; sharePercent: number; collaborations: number } | null {
  if (!items || items.length === 0) return null;
  const merged = new Map<string, number>();

  for (const item of items) {
    const name = sanitizeDisplayLabel(item.name ?? item.id);
    const collaborations = Number.isFinite(item.collaborations)
      ? Math.max(0, Math.round(item.collaborations))
      : 0;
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
    const raw =
      kind === 'agent'
        ? (sample.sourceName ?? sample.sourceId)
        : (sample.modelName ?? sample.modelId);
    const label = sanitizeDisplayLabel(raw);
    if (!label) continue;
    const weight = Math.max(1, Math.round(sample.requestCount ?? 1));
    counts.set(label, (counts.get(label) ?? 0) + weight);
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
    const weight = Math.max(1, Math.round(sample.requestCount ?? 1));
    if (sample.imageCount && sample.imageCount > 0) {
      sampleImages += Math.round(sample.imageCount);
    } else if (sample.modality === 'image') {
      sampleImages += weight;
    }
    if (sample.hasDocumentOutput) sampleDocuments += 1;
    if (sample.hasMiniAppOutput || sample.sourceType === 'mini-app') sampleMiniApps += 1;
    if (sample.hasCodeOutput) sampleCodeTurns += 1;
  }

  const images = Math.max(
    Math.max(0, Math.round(input.totalImages ?? 0)),
    periodDailyImages,
    sampleImages,
    Math.max(0, Math.round(input.extraCreations?.images ?? 0)),
  );
  const documents = Math.max(
    sampleDocuments,
    Math.max(0, Math.round(input.extraCreations?.documents ?? 0)),
  );
  const miniApps = Math.max(
    sampleMiniApps,
    Math.max(0, Math.round(input.extraCreations?.miniApps ?? 0)),
  );
  const codeTurns = Math.max(
    sampleCodeTurns,
    Math.max(0, Math.round(input.extraCreations?.codeTurns ?? 0)),
  );

  return {
    totalCreations: images + documents + miniApps + codeTurns,
    documents,
    images,
    miniApps,
    codeTurns,
  };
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

  const periodRecords = input.dailyRecords.filter((record) => {
    if (!parseLocalDateKey(record.date)) return false;
    return record.date >= window.startDate && record.date <= window.endDate;
  });

  const spanDays =
    input.period === 'daily'
      ? 1
      : input.period === 'weekly'
        ? 7
        : input.period === 'monthly'
          ? 30
          : 365;

  // Build heatmap for streak/daysTogether across the full trailing year, while keeping period totals scoped.
  const annualHeatmap = buildActivityHeatmap({
    dailyRecords: input.dailyRecords,
    referenceDate,
    firstRecordAt: input.firstRecordAt,
    spanDays: 365,
  });

  const periodHeatmap =
    input.period === 'yearly'
      ? annualHeatmap
      : buildActivityHeatmap({
          dailyRecords: periodRecords,
          referenceDate,
          firstRecordAt: input.firstRecordAt,
          spanDays: Math.max(7, spanDays),
        });

  let periodCollaborations = 0;
  let periodActiveDays = 0;
  let periodDailyImages = 0;
  let periodPeakDay: { date: string; count: number } | null = null;

  const mergedPeriodDays = new Map<string, number>();
  for (const record of periodRecords) {
    const req = Number.isFinite(record.requests) ? Math.max(0, Math.round(record.requests)) : 0;
    const img =
      record.images !== undefined && Number.isFinite(record.images)
        ? Math.max(0, Math.round(record.images))
        : 0;
    periodDailyImages += img;
    mergedPeriodDays.set(record.date, (mergedPeriodDays.get(record.date) ?? 0) + req);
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
      periodCollaborations += Math.max(1, Math.round(sample.requestCount ?? 1));
    }
    if (periodActiveDays === 0) periodActiveDays = 1;
  }

  const rhythm = classifyPeakRhythm(periodSamples.map((sample) => sample.createdAt));

  const favoriteAgent = pickTopRanked(
    input.agentRankings?.length ? input.agentRankings : rankingsFromSamples(periodSamples, 'agent'),
    periodCollaborations,
  );
  const favoriteModel = pickTopRanked(
    input.modelRankings?.length ? input.modelRankings : rankingsFromSamples(periodSamples, 'model'),
    periodCollaborations,
  );

  const creations = computeCreationOutputs(input, periodSamples, periodDailyImages);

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
      input.period === 'yearly' ? annualHeatmap.longestStreak : periodHeatmap.longestStreak,
    peakDay: periodPeakDay,
    favoriteAgent,
    favoriteModel,
    rhythm: {
      persona: rhythm.persona,
      peakHour: rhythm.peakHour,
      peakWindowLabel: rhythm.peakWindowLabel,
    },
    creations,
    privacy: {
      redacted: true,
      omittedFields: REDACTED_OMITTED_FIELDS,
    },
  });
}
