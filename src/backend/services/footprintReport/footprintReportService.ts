import { BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME } from '@cherrystudio/mobile-skills';

import type { AiUsageRecordService } from '@/backend/data/services/AiUsageRecordService';
import {
  type DailyActivityRecord,
  type FootprintInvocationSample,
  type FootprintPeriod,
  type FootprintRankedItemInput,
  type FootprintReportDocument,
  type RedactedFootprintSummary,
  type ReportCopyPack,
  aggregateFootprintPeriod,
  buildSkillReportPromptInput,
  parseSkillFootprintReportJson,
  redactSummaryPayload,
  resolvePeriodWindow,
  resolveTrailingYearWindow,
} from '@/shared/footprintReport';

export type FootprintUsageReader = Pick<AiUsageRecordService, 'analytics' | 'timeline' | 'list'>;

export interface FootprintSkillSynthesisRequest {
  skillName: typeof BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME;
  summary: RedactedFootprintSummary;
  prompt: string;
}

/**
 * Reads local usage aggregates from `AiUsageRecordService` and returns a strictly
 * privacy-redacted summary for the requested period without ever touching chat transcripts.
 */
export async function collectRedactedFootprintSummary(
  usage: FootprintUsageReader,
  options: {
    period: FootprintPeriod;
    locale?: string;
    referenceDate?: Date;
  },
): Promise<RedactedFootprintSummary> {
  const referenceDate = options.referenceDate ?? new Date();
  const yearBounds = resolveTrailingYearWindow(referenceDate);
  const periodWindow = resolvePeriodWindow(options.period, referenceDate);

  const [timeline, allTime, periodModels, periodSources, recentList] = await Promise.all([
    usage.timeline({
      from: yearBounds.from,
      to: yearBounds.to,
      metric: 'requests',
      limit: 50,
    }),
    usage.analytics({
      from: 0,
      to: yearBounds.to,
      groupBy: 'model',
      metric: 'requests',
      limit: 1,
    }),
    usage.analytics({
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      groupBy: 'model',
      metric: 'requests',
      limit: 10,
    }),
    usage.analytics({
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      groupBy: 'source',
      metric: 'requests',
      limit: 10,
    }),
    usage.list({
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      limit: 200,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    }),
  ]);

  const dailyRecords: DailyActivityRecord[] = timeline.buckets.map((bucket) => ({
    date: bucket.date,
    requests: bucket.requestCount,
    tokens: bucket.totalTokens,
  }));

  const agentRankings: FootprintRankedItemInput[] = periodSources.stats.buckets.flatMap((bucket) =>
    bucket.groupBy === 'source' && (bucket.sourceName ?? bucket.sourceId)
      ? [
          {
            id: bucket.sourceId,
            name: bucket.sourceName ?? bucket.sourceId,
            collaborations: bucket.requestCount,
          },
        ]
      : [],
  );

  const modelRankings: FootprintRankedItemInput[] = periodModels.stats.buckets.flatMap((bucket) =>
    bucket.groupBy === 'model' && bucket.modelId
      ? [{ id: bucket.modelId, name: bucket.modelId, collaborations: bucket.requestCount }]
      : [],
  );

  const invocationSamples: FootprintInvocationSample[] = recentList.items.map((entry) => ({
    createdAt: entry.createdAt,
    modality: entry.modality,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    modelId: entry.modelId,
    modelName: entry.modelName,
    imageCount: entry.imageCount,
    requestCount: entry.requestCount,
    hasMiniAppOutput: entry.sourceType === 'mini-app',
  }));

  return aggregateFootprintPeriod({
    period: options.period,
    referenceDate,
    locale: options.locale,
    firstRecordAt: allTime.firstRecordAt,
    dailyRecords,
    agentRankings,
    modelRankings,
    invocationSamples,
    totalImages: periodModels.composition.imageCount ?? 0,
  });
}

/** Prepares the redacted Skill request payload bound to `cherry-footprint-report`. */
export function prepareFootprintSkillRequest(
  rawSummary: RedactedFootprintSummary,
): FootprintSkillSynthesisRequest {
  const summary = redactSummaryPayload(rawSummary);
  return {
    skillName: BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME,
    summary,
    prompt: buildSkillReportPromptInput(summary),
  };
}

/** Parses Skill JSON output with deterministic offline fallback protection. */
export function synthesizeFootprintReport(
  rawSkillOutput: string | null | undefined,
  summary: RedactedFootprintSummary,
  copy?: Partial<ReportCopyPack>,
  now?: Date,
): FootprintReportDocument {
  return parseSkillFootprintReportJson(rawSkillOutput ?? '', summary, copy, now);
}
