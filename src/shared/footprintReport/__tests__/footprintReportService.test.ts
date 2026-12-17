import { BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME } from '@cherrystudio/mobile-skills';

import type { AiUsageRecordStatsBucket } from '@/shared/data/api/schemas/aiUsageRecords';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';

import { collectRedactedFootprintSummary } from '../footprintReportService';
import { assertPrivacySafeSummary } from '../redaction';
import {
  buildSkillReportPromptInput,
  generateDeterministicFootprintReport,
} from '../reportGenerator';

describe('footprintReportService', () => {
  it('projects only redacted usage facts into the local preview and the editable Skill request', () => {
    const referenceDate = new Date(2026, 11, 17, 12);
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
      sourceName: 'Daily Writer alice@example.com',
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
      createdAt: new Date(2026, 11, 17, 22, 15).toISOString(),
    };

    const rankings: AiUsageRecordStatsBucket[] = [
      {
        ...baseMetrics,
        groupBy: 'source',
        sourceType: 'agent',
        sourceId: 'agent-1',
        sourceName: 'Daily Writer alice@example.com',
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

    const summary = collectRedactedFootprintSummary({
      period: 'weekly',
      referenceDate,
      locale: 'en-US',
      dailyRecords: [{ date: '2026-12-17', requests: 12 }],
      models: rankings.slice(1),
      sources: rankings.slice(0, 1),
      recentRecords: [entry],
      totalImages: 2,
    });
    expect(summary.favoriteAgent?.name).toBe('Daily Writer');
    expect(summary.favoriteModel?.name).toBe('gpt-5');
    expect(summary.creations.images).toBe(2);
    expect(summary.rhythm).toMatchObject({ peakHour: 22, sampleCount: 1 });
    expect(() => assertPrivacySafeSummary(summary)).not.toThrow();

    const draft = buildSkillReportPromptInput(
      summary,
      `Use ${BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME}`,
    );
    expect(draft).toContain(BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME);
    expect(draft).toContain(JSON.stringify(summary));
    expect(draft).not.toMatch(/alice@example|sk-\*|key-1|msg-1|agent-1|req-1/);

    const preview = generateDeterministicFootprintReport(summary, undefined, referenceDate);
    expect(preview.source).toBe('deterministic-fallback');
    expect(preview.slides).toHaveLength(4);
    expect(preview.slides[1]?.metrics).toContainEqual(
      expect.objectContaining({ value: 'Daily Writer' }),
    );
  });
});
