import { BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME } from '@cherrystudio/mobile-skills';

import { assertPrivacySafeSummary } from '@/shared/footprintReport';

import {
  type FootprintUsageReader,
  collectRedactedFootprintSummary,
  prepareFootprintSkillRequest,
  synthesizeFootprintReport,
} from '../footprintReportService';

const baseMetrics = {
  costCurrency: null,
  totalCost: 0,
  totalInputTokens: 200,
  totalOutputTokens: 100,
  totalTokens: 300,
  totalNoCacheTokens: 200,
  totalCacheReadTokens: 0,
  totalCacheWriteTokens: 0,
  recordCount: 1,
  tokenRecordCount: 1,
  costRecordCount: 0,
  requestCount: 4,
  estimatedRequestCount: 0,
  unpricedRequestCount: 1,
} as const;

describe('footprintReportService', () => {
  it('collects a privacy-redacted summary from AiUsageRecordService and builds a Skill request', async () => {
    const referenceDate = new Date(2026, 11, 17, 12, 0, 0);
    const usage: FootprintUsageReader = {
      timeline: jest.fn(async () => ({
        buckets: [{ ...baseMetrics, date: '2026-12-17', requestCount: 6 }],
        costTotals: [],
        dailyCosts: [],
      })),
      analytics: jest.fn(async (query) => ({
        stats: {
          buckets:
            query.groupBy === 'source'
              ? [
                  {
                    ...baseMetrics,
                    groupBy: 'source',
                    sourceType: 'agent',
                    sourceId: 'agent-1',
                    sourceName: 'Editorial Agent alice@example.com',
                    sourceIcon: null,
                    requestCount: 6,
                  },
                ]
              : [
                  {
                    ...baseMetrics,
                    groupBy: 'model',
                    providerId: 'openai',
                    providerName: 'OpenAI',
                    modelId: 'gpt-5',
                    requestCount: 6,
                  },
                ],
          totals: { ...baseMetrics, requestCount: 6 },
          other: { ...baseMetrics, requestCount: 0, recordCount: 0 },
        },
        timeline: { buckets: [], costTotals: [], dailyCosts: [] },
        granularity: 'day',
        firstRecordAt: new Date(2026, 9, 1, 8, 0, 0).getTime(),
        composition: {
          totalTokens: 1800,
          inputTokens: 1200,
          outputTokens: 600,
          reasoningTokens: null,
          noCacheTokens: 1200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          imageCount: 2,
        },
        providerReportedRequestCount: 0,
        computedRequestCount: 0,
      })),
      list: jest.fn(async () => ({
        total: 1,
        items: [
          {
            id: '0195a3d4-0000-7000-8000-000000000002',
            requestId: 'req-2',
            recordKind: 'invocation',
            requestCount: 1,
            messageKind: 'agent-session',
            messageId: 'msg-secret',
            providerId: 'openai',
            providerName: 'OpenAI',
            sourceType: 'agent',
            sourceId: 'agent-1',
            sourceName: 'Editorial Agent alice@example.com',
            sourceIcon: null,
            modelId: 'gpt-5',
            modelName: 'GPT-5',
            modality: 'language',
            apiKeyId: 'key-1',
            apiKeyLabel: 'Personal',
            apiKeyMasked: 'sk-***9999',
            apiKeyAttribution: 'explicit',
            authMethod: null,
            inputTokens: 200,
            outputTokens: 100,
            totalTokens: 300,
            reasoningTokens: null,
            noCacheTokens: 200,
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
            createdAt: new Date(2026, 11, 17, 22, 30, 0).toISOString(),
          },
        ],
      })),
    };

    const summary = await collectRedactedFootprintSummary(usage, {
      period: 'weekly',
      locale: 'en-US',
      referenceDate,
    });
    expect(summary.favoriteAgent?.name).toBe('Editorial Agent');
    expect(summary.favoriteModel?.name).toBe('gpt-5');
    expect(summary.creations.images).toBe(2);
    expect(() => assertPrivacySafeSummary(summary)).not.toThrow();

    const request = prepareFootprintSkillRequest(summary);
    expect(request.skillName).toBe(BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME);
    expect(request.prompt).not.toContain('alice@example.com');
    expect(request.prompt).not.toContain('sk-***9999');

    const fallbackReport = synthesizeFootprintReport(null, summary, undefined, referenceDate);
    expect(fallbackReport.source).toBe('deterministic-fallback');
    expect(fallbackReport.slides).toHaveLength(4);
  });
});
