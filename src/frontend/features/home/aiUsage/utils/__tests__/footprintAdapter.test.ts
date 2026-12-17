import {
  AI_USAGE_RECORD_MAX_RANGE_DAYS,
  type AiUsageRecordTimelineBucket,
} from '@/shared/data/api/schemas/aiUsageRecords';
import {
  aggregateFootprintPeriod,
  buildActivityHeatmap,
  generateDeterministicFootprintReport,
} from '@/shared/footprintReport';

import {
  adaptTimelineBucketsToDailyRecords,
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

  it('merges timeline buckets per day', () => {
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
    const priced = timelineBuckets.map((bucket, index) => ({
      ...bucket,
      costCurrency: 'USD' as const,
      costRecordCount: index,
    }));
    expect(adaptTimelineBucketsToDailyRecords(priced, 'USD')).toMatchObject([
      { date: '2026-12-17', requests: 1, recordCount: 1 },
    ]);
    expect(adaptTimelineBucketsToDailyRecords(timelineBuckets)).toEqual([
      { date: '2026-12-17', requests: 5, recordCount: 2, tokens: 300 },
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
    const doc = buildFootprintExportDocument(report, 'Cherry Footprint', 'Local aggregates');

    expect(doc.title).toBe(report.title);
    expect(doc.sections[0]?.metadata).toContainEqual({
      label: report.periodLabel,
      value: report.dateRangeLabel,
    });
    expect(doc.sections[0]?.metadata?.length).toBe(report.heroStats.length + 1);
    for (const slide of report.slides.slice(1)) {
      expect(doc.sections.find((item) => item.id === slide.id)?.blocks).toContainEqual({
        kind: 'text',
        text: slide.body,
      });
    }

    const codes = buildEditorialCoverIssueCodes(ref, 'en-US');
    expect(codes.weekly).toBe('W51');
    expect(codes.yearly).toBe('2026');
    expect(codes.daily.length).toBeGreaterThan(0);
    expect(codes.monthly.length).toBeGreaterThan(0);
  });
});
