import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  AiUsageRecordFiltersSchema,
  type AiUsageRecordFilters,
} from '@/shared/data/api/schemas/aiUsageRecords';
import { CURRENCY, type Currency, objectValues } from '@/shared/data/types/model';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { type UsagePeriod, type UsageRange, usageRange } from './aiUsageAnalytics';

export type AiUsageRecordsRouteInput = {
  range: UsageRange;
  filters: AiUsageRecordFilters;
  costCurrency?: Currency;
  scopeLabel?: string;
};

export type AiUsageRecordsRawParams = {
  from?: string | string[];
  to?: string | string[];
  period?: string | string[];
  filters?: string | string[];
  costCurrency?: string | string[];
  scopeLabel?: string | string[];
};

const VALID_PERIODS = new Set<UsagePeriod>(['today', '7d', '30d', 'all', 'custom']);
const VALID_CURRENCIES = new Set<string>(objectValues(CURRENCY));

export function buildAiUsageRecordsRouteParams({
  costCurrency,
  filters,
  range,
  scopeLabel,
}: AiUsageRecordsRouteInput): Record<string, string> {
  const params: Record<string, string> = {
    from: String(range.from),
    period: range.period,
    to: String(range.to),
  };

  if (Object.keys(filters).length > 0) {
    params.filters = JSON.stringify(filters);
  }
  if (costCurrency) {
    params.costCurrency = costCurrency;
  }
  if (scopeLabel) {
    params.scopeLabel = scopeLabel;
  }

  return params;
}

export function parseAiUsageRecordsRouteParams(
  raw: AiUsageRecordsRawParams,
): AiUsageRecordsRouteInput {
  const from = parseNonNegativeInt(getSingleRouteParam(raw.from));
  const to = parseNonNegativeInt(getSingleRouteParam(raw.to));
  const rawPeriod = getSingleRouteParam(raw.period);
  const period =
    rawPeriod && VALID_PERIODS.has(rawPeriod as UsagePeriod)
      ? (rawPeriod as UsagePeriod)
      : undefined;
  const range: UsageRange =
    from !== undefined && to !== undefined && to >= from && period
      ? { from, period, to }
      : usageRange('30d');

  let filters: AiUsageRecordFilters = {};
  const rawFilters = getSingleRouteParam(raw.filters);
  if (rawFilters) {
    const parsedJson = safeParseJson(rawFilters);
    if (parsedJson.ok) {
      const validated = AiUsageRecordFiltersSchema.safeParse(parsedJson.value);
      if (validated.success) {
        filters = validated.data;
      }
    }
  }

  const rawCurrency = getSingleRouteParam(raw.costCurrency);
  const costCurrency =
    rawCurrency && VALID_CURRENCIES.has(rawCurrency) ? (rawCurrency as Currency) : undefined;
  const scopeLabel = getSingleRouteParam(raw.scopeLabel) || undefined;

  return { costCurrency, filters, range, scopeLabel };
}

function parseNonNegativeInt(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && Number.isFinite(new Date(parsed).getTime())
    ? parsed
    : undefined;
}
