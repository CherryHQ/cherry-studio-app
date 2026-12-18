import type { AiUsageRecordStatsBucket } from '@/shared/data/api/schemas/aiUsageRecords';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';

import { aggregateFootprintPeriod } from './aggregator';
import type {
  AggregateFootprintPeriodInput,
  FootprintRankedItemInput,
  RedactedFootprintSummary,
} from './types';

function rankings(buckets: readonly AiUsageRecordStatsBucket[]): FootprintRankedItemInput[] {
  return buckets.flatMap((bucket) => {
    const name =
      bucket.groupBy === 'source'
        ? bucket.sourceName
        : bucket.groupBy === 'model'
          ? bucket.modelId
          : null;
    return name ? [{ name, collaborations: bucket.requestCount }] : [];
  });
}

/** Project only report fields from the same completed reads for the preview and Skill. */
export function collectRedactedFootprintSummary({
  models,
  sources,
  recentRecords,
  ...period
}: Pick<
  AggregateFootprintPeriodInput,
  'period' | 'referenceDate' | 'locale' | 'dailyRecords' | 'annualActivity' | 'totalImages'
> & {
  models: readonly AiUsageRecordStatsBucket[];
  sources: readonly AiUsageRecordStatsBucket[];
  recentRecords: readonly AiUsageRecordEntry[];
}): RedactedFootprintSummary {
  return aggregateFootprintPeriod({
    ...period,
    agentRankings: rankings(sources),
    modelRankings: rankings(models),
    invocationSamples: recentRecords.map(({ createdAt, sourceType, imageCount }) => ({
      createdAt,
      sourceType,
      imageCount,
    })),
  });
}
