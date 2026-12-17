import {
  AI_USAGE_RECORD_MAX_RANGE_DAYS,
  type AiUsageRecordStatsBucket,
  type AiUsageRecordTimelineBucket,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';
import {
  aggregateFootprintPeriod,
  buildActivityHeatmap,
  generateDeterministicFootprintReport,
} from '@/shared/footprintReport';

import {
  adaptStatsBucketsToRankings,
  adaptTimelineBucketsToDailyRecords,
  adaptUsageEntriesToSamples,
  buildEditorialCoverIssueCodes,
  buildFootprintExportDocument,
  localizeHeatmapWeeks,
  localizedWeekdayLabels,
  trailingYearWindow,
} from '../footprintAdapter';

describe('footprintAdapter', () => {
  it('keeps trailingYearWindow strictly inside AI_USAGE_RECORD_MAX_RANGE_DAYS', () => {
    const window = trailingYearWindow(new Date(2026, 11, 17, 15, 30));
    expect(window.to).toBeGreaterThan(window.from);
    expect(window.to - window.from).toBeLessThanOrEqual(
      AI_USAGE_RECORD_MAX_RANGE_DAYS * 86_400_000,
    );
  });

  it('merges timeline buckets per day and projects usage entries without credentials', () => {
    const baseMetrics = {
      costCurrency: null,
      totalCost: 0,
      totalInputTokens: 100,
      totalOutputTokens: 50,
      totalTokens: 150,
      totalNoCacheTokens: 100,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      recordCount: 1,
      tokenRecordCount: 1,
      costRecordCount: 0,
      requestCount: 2,
      estimatedRequestCount: 0,
      unpricedRequestCount: 1,
    } as const;

    const timelineBuckets: AiUsageRecordTimelineBucket[] = [
      { ...baseMetrics, date: '2026-12-17', modelId: 'gpt-5' },
      { ...baseMetrics, date: '2026-12-17', modelId: 'claude-sonnet-4', requestCount: 3 },
    ];
    expect(adaptTimelineBucketsToDailyRecords(timelineBuckets)).toEqual([
      { date: '2026-12-17', requests: 5, tokens: 300 },
    ]);

    const entry: AiUsageRecordEntry = {
      id: '0195a3d4-0000-7000-8000-000000000001',
      requestId: 'req-1',
      recordKind: 'invocation',
      requestCount: 1,
      messageKind: 'agent-session',
      messageId: 'msg-1',
      providerId: 'openai',
      providerName: 'OpenAI',
      sourceType: 'agent',
      sourceId: 'agent-1',
      sourceName: 'Daily Writer',
      sourceIcon: null,
      modelId: 'gpt-5',
      modelName: 'GPT-5',
      modality: 'language',
      apiKeyId: 'key-1',
      apiKeyLabel: 'Work key',
      apiKeyMasked: 'sk-***1234',
      apiKeyAttribution: 'explicit',
      authMethod: null,
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      reasoningTokens: null,
      noCacheTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      imageCount: null,
      cost: null,
      costCurrency: null,
      costSource: null,
      costBreakdown: null,
      pricingSnapshot: null,
      timeFirstTokenMs: null,
      timeCompletionMs: null,
      timeThinkingMs: null,
      createdAt: '2026-12-17T22:15:00.000Z',
    };

    const [sample] = adaptUsageEntriesToSamples([entry]);
    expect(sample).toMatchObject({
      createdAt: '2026-12-17T22:15:00.000Z',
      sourceName: 'Daily Writer',
      modelName: 'GPT-5',
    });
    expect(sample).not.toHaveProperty('apiKeyMasked');
    expect(sample).not.toHaveProperty('apiKeyId');
    expect(sample).not.toHaveProperty('messageId');

    const rankings: AiUsageRecordStatsBucket[] = [
      {
        ...baseMetrics,
        groupBy: 'source',
        sourceType: 'agent',
        sourceId: 'agent-1',
        sourceName: 'Daily Writer',
        sourceIcon: null,
        requestCount: 12,
      },
      {
        ...baseMetrics,
        groupBy: 'model',
        providerId: 'openai',
        providerName: 'OpenAI',
        modelId: 'gpt-5',
        requestCount: 10,
      },
    ];
    expect(adaptStatsBucketsToRankings(rankings)).toEqual([
      { id: 'agent-1', name: 'Daily Writer', collaborations: 12 },
      { id: 'gpt-5', name: 'gpt-5', collaborations: 10 },
    ]);
  });

  it('localizes heatmap weeks, weekday labels, and builds an ExportDocument for /share', () => {
    const ref = new Date(2026, 11, 17, 12);
    const model = buildActivityHeatmap({
      dailyRecords: [{ date: '2026-12-17', requests: 6 }],
      referenceDate: ref,
    });
    const weeks = localizeHeatmapWeeks(model, 'en-US');
    expect(weeks.length).toBe(model.weeks.length);
    expect(localizedWeekdayLabels('en-US')).toHaveLength(7);

    const summary = aggregateFootprintPeriod({
      period: 'weekly',
      referenceDate: ref,
      dailyRecords: [{ date: '2026-12-17', requests: 6 }],
    });
    const report = generateDeterministicFootprintReport(summary, undefined, ref);
    const doc = buildFootprintExportDocument(report, {
      highlightsHeading: 'Highlights',
      reflectionHeading: 'Reflection',
      nextStepLabel: 'Next step',
    });

    expect(doc.title).toBe(report.title);
    expect(doc.header?.date).toBe(report.dateRangeLabel);
    expect(doc.sections).toHaveLength(3);
    expect(doc.sections[0]?.metadata?.length).toBe(report.heroStats.length);

    const codes = buildEditorialCoverIssueCodes(ref, 'en-US');
    expect(codes.weekly).toBe('W51');
    expect(codes.yearly).toBe('2026');
    expect(codes.daily.length).toBeGreaterThan(0);
    expect(codes.monthly.length).toBeGreaterThan(0);
  });
});
