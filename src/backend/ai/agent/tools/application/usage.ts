import * as z from 'zod';

import type {
  AiUsageRecordStatsBucket,
  AiUsageRecordStatsMetrics,
} from '@/shared/data/api/schemas/aiUsageRecords';
import { isUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';

import { rangeFields, timeRange } from './timeRange';
import {
  type ApplicationContext,
  appTool,
  ApplicationToolError,
  current,
  identifier,
} from './tool';

const usage = z.strictObject({
  ...rangeFields,
  metric: z.enum(['requests', 'tokens', 'cost']).optional(),
  group_by: z.enum(['agent', 'provider', 'model']).optional(),
  agent_id: identifier.optional(),
  provider_id: identifier.optional(),
  model_id: identifier.optional(),
  trend: z.boolean().optional(),
  limit: z.int().min(1).max(20).optional(),
});
function counts(row: AiUsageRecordStatsMetrics) {
  return {
    requests: row.requestCount,
    tokens: row.tokenRecordCount ? row.totalTokens : null,
    unpriced_requests: row.unpricedRequestCount,
  };
}
function identity(row: AiUsageRecordStatsBucket) {
  switch (row.groupBy) {
    case 'source':
      return { agent_id: row.sourceId, name: row.sourceName };
    case 'provider':
      return { provider_id: row.providerId, name: row.providerName };
    case 'model':
      return { provider_id: row.providerId, model_id: row.modelId };
    case 'apiKey':
      throw new ApplicationToolError('unsupported_group', 'Key details are unavailable.');
  }
}
export function createUsageTools(ctx: ApplicationContext) {
  return [
    appTool(
      'usage_summary',
      'Summarize recorded local AI usage, costs, trends or rankings. Defaults to this month, tokens. Set group_by=agent to compare Agents. Dates are local, weeks start Monday. Not a billing statement.',
      usage,
      async (input, signal) => {
        const { from, before, range } = timeRange(input, 'this_month');
        const metric = input.metric ?? 'tokens';
        const group = input.group_by;
        const target = isUniqueModelId(input.model_id)
          ? parseUniqueModelId(input.model_id)
          : undefined;
        if (target && input.provider_id && target.providerId !== input.provider_id)
          throw new ApplicationToolError('provider_mismatch', 'Provider and model do not match.');
        const { report, costs } = await ctx.services.usage.summary(
          {
            from,
            to: before - 1,
            groupBy: group === 'agent' ? 'source' : (group ?? 'provider'),
            sourceType: group === 'agent' || input.agent_id ? 'agent' : undefined,
            sourceId: input.agent_id && current(input.agent_id, ctx.agentId),
            modelId: target?.modelId ?? input.model_id,
            providerId: target?.providerId ?? input.provider_id,
            limit: input.limit ?? 5,
            metric: metric === 'cost' ? 'requests' : metric,
          },
          !!group && metric === 'cost',
          signal,
        );
        const { stats, timeline, composition } = report;
        const { totals } = stats;
        const ranking =
          group && metric !== 'cost'
            ? {
                top: stats.buckets.map((row) => ({ ...identity(row), ...counts(row) })),
                other: counts(stats.other),
              }
            : undefined;
        const byCurrency = costs.map(({ currency, stats: ranked }) => ({
          currency,
          top: ranked.buckets.map((row) => ({ ...identity(row), cost: row.totalCost })),
          other_cost: ranked.other.totalCost,
        }));
        const trend = input.trend
          ? {
              unit: report.granularity,
              points:
                metric === 'cost'
                  ? timeline.dailyCosts.map(({ date, currency, total }) => ({
                      date,
                      currency,
                      total,
                    }))
                  : timeline.buckets.map((row) => ({ date: row.date, ...counts(row) })),
            }
          : undefined;
        return {
          status: 'ok',
          range,
          metric,
          group_by: group ?? null,
          ...counts(totals),
          input_tokens: composition.inputTokens,
          output_tokens: composition.outputTokens,
          coverage: {
            records: totals.recordCount,
            records_with_tokens: totals.tokenRecordCount,
            estimated_requests: totals.estimatedRequestCount,
            provider_priced_requests: report.providerReportedRequestCount,
            computed_price_requests: report.computedRequestCount,
          },
          costs: timeline.costTotals.map(({ currency, total }) => ({ currency, total })),
          ...(ranking ? { ranking } : {}),
          ...(byCurrency.length ? { rankings_by_currency: byCurrency } : {}),
          ...(trend ? { trend } : {}),
        };
      },
    ),
  ];
}
