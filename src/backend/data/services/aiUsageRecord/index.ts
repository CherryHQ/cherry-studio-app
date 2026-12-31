import { loggerService } from '@logger';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

import { application } from '@/backend/core/application';
import { Emitter } from '@/backend/core/lifecycle/event';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  createSqliteRowDecoder,
  readSqliteRows,
  sqliteSelection,
} from '@/backend/data/db/readSqliteRows';
import { agentSessionMessageTable } from '@/backend/data/db/schemas/agentSessionMessage';
import {
  type AiUsageRecordRow,
  aiUsageRecordTable,
  type InsertAiUsageRecordRow,
} from '@/backend/data/db/schemas/aiUsageRecord';
import type {
  AiUsageRecordAnalyticsQuery,
  AiUsageRecordAnalyticsQueryParams,
  AiUsageRecordAnalyticsResponse,
  AiUsageRecordFilters,
  AiUsageRecordGranularity,
  AiUsageRecordPerformanceSummary,
  AiUsageRecordGroupBy,
  AiUsageRecordListQuery,
  AiUsageRecordListQueryParams,
  AiUsageRecordListResponse,
  AiUsageRecordMetric,
  AiUsageRecordModelPerformance,
  AiUsageRecordStatsBucket,
  AiUsageRecordStatsGroupIdentity,
  AiUsageRecordStatsMetrics,
  AiUsageRecordStatsQuery,
  AiUsageRecordStatsQueryParams,
  AiUsageRecordStatsResponse,
  AiUsageRecordTimelineBucket,
  AiUsageRecordTimelineQuery,
  AiUsageRecordTimelineQueryParams,
  AiUsageRecordTimelineResponse,
} from '@/shared/data/api/schemas/aiUsageRecords';
import {
  AiUsageRecordAnalyticsQuerySchema,
  AiUsageRecordListQuerySchema,
  AiUsageRecordStatsQuerySchema,
  AiUsageRecordTimelineQuerySchema,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type {
  AiUsageCostBreakdown,
  AiUsageCaptureContext,
  AiUsageMessageRef as MessageRef,
  AiUsagePricingSnapshot,
  AiUsageRecordAttribution,
  AiUsageRecordEntry,
  AiUsageRecordModality,
  AiUsageRecordSourceType,
} from '@/shared/data/types/aiUsageRecord';
import { getAiUsageRecordTotalTokens } from '@/shared/data/types/aiUsageRecord';
import type { MessageStats } from '@/shared/data/types/messageStats';
import type { Currency } from '@/shared/data/types/model';
import { getAiUsageRecordTokensPerSecond } from '@/shared/utils/aiUsage';

import { timestampToISO } from '../utils/rowMappers';

export type {
  AiUsageCaptureContext,
  AiUsageMessageRef as MessageRef,
  AiUsageSourceSnapshot as SourceSnapshot,
} from '@/shared/data/types/aiUsageRecord';

export interface RecordAiInvocationInput {
  requestId: string;
  context: AiUsageCaptureContext;
  modality: AiUsageRecordModality;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
    noCacheTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  imageCount?: number;
  providerCost?: {
    amount: number;
    currency: Currency;
    breakdown?: AiUsageCostBreakdown;
  };
  metrics?: {
    timeFirstTokenMs?: number;
    timeCompletionMs?: number;
    timeThinkingMs?: number;
  };
  completedAt: number;
}

export type MessageUsageProjection = Pick<
  MessageStats,
  | 'inputTokens'
  | 'outputTokens'
  | 'totalTokens'
  | 'inputTokenDetails'
  | 'outputTokenDetails'
  | 'requestCount'
  | 'estimatedRequestCount'
  | 'unpricedRequestCount'
  | 'costs'
  | 'providerPerformance'
>;

const PER_MILLION = 1_000_000;
const logger = loggerService.withContext('AiUsageRecordService');
const usageRecordSelection = sqliteSelection(getTableColumns(aiUsageRecordTable));
const decodeUsageRecordRow = createSqliteRowDecoder(aiUsageRecordTable);
type Sqlite = ReturnType<DbService['getSqlite']>;

function optionalCount(value: number | undefined, field: string): number | null {
  if (value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a nonnegative safe integer`);
  }
  return value;
}

function requiredTimestamp(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a nonnegative safe integer`);
  }
  return value;
}

function computeLanguageCost(
  usage: NonNullable<RecordAiInvocationInput['usage']>,
  pricing: AiUsagePricingSnapshot,
): { amount: number; breakdown: AiUsageCostBreakdown } | undefined {
  const inputTokens =
    usage.inputTokens ??
    (usage.noCacheTokens !== undefined
      ? usage.noCacheTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      : undefined);
  let rates: Pick<
    AiUsagePricingSnapshot,
    | 'inputPerMillionTokens'
    | 'outputPerMillionTokens'
    | 'cacheReadPerMillionTokens'
    | 'cacheWritePerMillionTokens'
  > = pricing;
  if (pricing.inputTokenTiers?.length) {
    if (inputTokens === undefined) return undefined;
    for (const tier of pricing.inputTokenTiers) {
      if (inputTokens < tier.minInputTokens) break;
      rates = tier;
    }
  }
  const cacheReadTokens = usage.cacheReadTokens;
  const cacheWriteTokens = usage.cacheWriteTokens;
  const hasCacheDetails = cacheReadTokens !== undefined || cacheWriteTokens !== undefined;
  const noCacheTokens =
    usage.noCacheTokens ??
    (inputTokens !== undefined
      ? hasCacheDetails
        ? Math.max(0, inputTokens - (cacheReadTokens ?? 0) - (cacheWriteTokens ?? 0))
        : inputTokens
      : undefined);
  const buckets = [
    ['input', noCacheTokens, rates.inputPerMillionTokens],
    ['cacheRead', cacheReadTokens, rates.cacheReadPerMillionTokens ?? rates.inputPerMillionTokens],
    [
      'cacheWrite',
      cacheWriteTokens,
      rates.cacheWritePerMillionTokens ?? rates.inputPerMillionTokens,
    ],
    ['output', usage.outputTokens, rates.outputPerMillionTokens],
  ] as const;

  if (!buckets.some(([, tokens]) => tokens !== undefined)) return undefined;
  if (
    buckets.some(([, tokens, rate]) => tokens !== undefined && tokens > 0 && rate === undefined)
  ) {
    return undefined;
  }

  const breakdown: AiUsageCostBreakdown = {};
  let amount = 0;
  for (const [key, tokens, rate] of buckets) {
    if (tokens === undefined || rate === undefined) continue;
    const bucketCost = (tokens * rate) / PER_MILLION;
    breakdown[key] = bucketCost;
    amount += bucketCost;
  }
  return Number.isFinite(amount) && amount >= 0 ? { amount, breakdown } : undefined;
}

function computedCost(
  input: RecordAiInvocationInput,
): { amount: number; breakdown: AiUsageCostBreakdown } | undefined {
  const pricing = input.context.pricingSnapshot;
  if (!pricing) return undefined;
  if (input.modality === 'image') {
    if (!pricing.perImage || pricing.perImage.unit !== 'image' || input.imageCount === undefined) {
      return undefined;
    }
    const amount = input.imageCount * pricing.perImage.price;
    return { amount, breakdown: { image: amount } };
  }
  if (input.modality === 'rerank' || !input.usage) return undefined;
  return computeLanguageCost(input.usage, pricing);
}

function completeProviderBreakdown(
  amount: number,
  breakdown: AiUsageCostBreakdown | undefined,
): AiUsageCostBreakdown | null {
  if (!breakdown) return null;
  const values = Object.values(breakdown);
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) {
    return null;
  }
  const sum = values.reduce((total, value) => total + value, 0);
  return Math.abs(sum - amount) <= Math.max(1e-9, Math.abs(amount) * 1e-9)
    ? structuredClone(breakdown)
    : null;
}

function invocationToRow(input: RecordAiInvocationInput): InsertAiUsageRecordRow {
  const { context, metrics, usage } = input;
  const providerCost =
    context.trustProviderReportedCost &&
    input.providerCost &&
    Number.isFinite(input.providerCost.amount) &&
    input.providerCost.amount >= 0
      ? input.providerCost
      : undefined;
  const localCost = providerCost ? undefined : computedCost(input);
  const cost = providerCost?.amount ?? localCost?.amount;
  const credential = context.credentialReceipt;

  return {
    requestId: input.requestId,
    recordKind: 'invocation',
    requestCount: 1,
    messageKind: context.messageRef?.kind ?? null,
    messageId: context.messageRef?.id ?? null,
    providerId: context.providerId,
    providerName: context.providerName,
    modelId: context.modelId,
    modelName: context.modelName,
    sourceType: context.source?.type ?? null,
    sourceId: context.source?.id ?? null,
    sourceName: context.source?.name ?? null,
    sourceIcon: context.source?.icon ?? null,
    modality: input.modality,
    apiKeyId:
      credential.attribution === 'explicit' || credential.attribution === 'matched'
        ? credential.id
        : null,
    apiKeyLabel:
      credential.attribution === 'explicit' || credential.attribution === 'matched'
        ? (credential.label ?? null)
        : null,
    apiKeyMasked:
      credential.attribution === 'explicit' || credential.attribution === 'matched'
        ? credential.masked
        : null,
    apiKeyAttribution: credential.attribution,
    authMethod: credential.attribution === 'auth' ? credential.method : null,
    inputTokens: optionalCount(usage?.inputTokens, 'inputTokens'),
    outputTokens: optionalCount(usage?.outputTokens, 'outputTokens'),
    totalTokens: optionalCount(usage?.totalTokens, 'totalTokens'),
    reasoningTokens: optionalCount(usage?.reasoningTokens, 'reasoningTokens'),
    noCacheTokens: optionalCount(usage?.noCacheTokens, 'noCacheTokens'),
    cacheReadTokens: optionalCount(usage?.cacheReadTokens, 'cacheReadTokens'),
    cacheWriteTokens: optionalCount(usage?.cacheWriteTokens, 'cacheWriteTokens'),
    imageCount:
      input.modality === 'image' ? optionalCount(input.imageCount ?? 0, 'imageCount') : null,
    cost: cost ?? null,
    costCurrency:
      providerCost?.currency ?? (localCost ? context.pricingSnapshot?.currency : null) ?? null,
    costSource: providerCost ? 'provider' : localCost ? 'computed' : null,
    costBreakdown: providerCost
      ? completeProviderBreakdown(providerCost.amount, providerCost.breakdown)
      : (localCost?.breakdown ?? null),
    pricingSnapshot: context.pricingSnapshot,
    timeFirstTokenMs: optionalCount(metrics?.timeFirstTokenMs, 'timeFirstTokenMs'),
    timeCompletionMs: optionalCount(metrics?.timeCompletionMs, 'timeCompletionMs'),
    timeThinkingMs: optionalCount(metrics?.timeThinkingMs, 'timeThinkingMs'),
    createdAt: requiredTimestamp(input.completedAt, 'completedAt'),
  };
}

type GroupDimension = AiUsageRecordGroupBy | undefined;
type ListSortBy = AiUsageRecordListQuery['sortBy'];
type ListSortOrder = AiUsageRecordListQuery['sortOrder'];
type MetricCursor = { value: number | null; createdAt: number; id: string };

function rowToRecord(row: AiUsageRecordRow): AiUsageRecordEntry {
  return {
    ...row,
    createdAt: timestampToISO(row.createdAt),
  };
}

function totalTokensValue(): SQL<number | null> {
  return sql<number | null>`CASE
    WHEN ${aiUsageRecordTable.totalTokens} IS NOT NULL THEN ${aiUsageRecordTable.totalTokens}
    WHEN ${aiUsageRecordTable.inputTokens} IS NOT NULL OR ${aiUsageRecordTable.outputTokens} IS NOT NULL
      THEN coalesce(${aiUsageRecordTable.inputTokens}, 0) + coalesce(${aiUsageRecordTable.outputTokens}, 0)
    ELSE NULL
  END`;
}

function tokensPerSecondValue(): SQL<number | null> {
  return sql<number | null>`CASE
    WHEN ${aiUsageRecordTable.outputTokens} IS NULL
      OR ${aiUsageRecordTable.outputTokens} <= 0
      OR ${aiUsageRecordTable.timeCompletionMs} IS NULL
      OR ${aiUsageRecordTable.timeCompletionMs} <= 0
    THEN NULL
    ELSE ${aiUsageRecordTable.outputTokens} / (
      (CASE
        WHEN ${aiUsageRecordTable.timeFirstTokenMs} IS NOT NULL
          AND ${aiUsageRecordTable.timeFirstTokenMs} < ${aiUsageRecordTable.timeCompletionMs}
        THEN ${aiUsageRecordTable.timeCompletionMs} - ${aiUsageRecordTable.timeFirstTokenMs}
        ELSE ${aiUsageRecordTable.timeCompletionMs}
      END) / 1000.0
    )
  END`;
}

function getListSortValue(row: AiUsageRecordRow, sortBy: ListSortBy): number | null {
  switch (sortBy) {
    case 'createdAt':
      return row.createdAt;
    case 'totalTokens':
      return getAiUsageRecordTotalTokens(row);
    case 'cost':
      return row.cost;
    case 'timeFirstTokenMs':
      return row.timeFirstTokenMs;
    case 'tokensPerSecond':
      return getAiUsageRecordTokensPerSecond(row);
  }
}

function encodeCursor(cursor: MetricCursor): string {
  return encodeURIComponent(JSON.stringify([cursor.value, cursor.createdAt, cursor.id]));
}

function decodeCursor(raw: string | undefined): MetricCursor | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw));
    if (!Array.isArray(parsed) || parsed.length !== 3) return null;
    const [value, createdAt, id] = parsed;
    if (
      (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) ||
      typeof createdAt !== 'number' ||
      !Number.isFinite(createdAt) ||
      typeof id !== 'string' ||
      id.length === 0
    ) {
      return null;
    }
    return { value, createdAt, id };
  } catch {
    return null;
  }
}

function requiredCondition(condition: SQL | undefined): SQL {
  if (!condition) throw new Error('Expected a non-empty SQL condition');
  return condition;
}

function cursorWhere(
  sortExpression: SQLWrapper,
  sortOrder: ListSortOrder,
  cursor: MetricCursor,
): SQL {
  const afterTie = requiredCondition(
    or(
      lt(aiUsageRecordTable.createdAt, cursor.createdAt),
      and(eq(aiUsageRecordTable.createdAt, cursor.createdAt), gt(aiUsageRecordTable.id, cursor.id)),
    ),
  );
  if (cursor.value === null) {
    return requiredCondition(and(isNull(sortExpression), afterTie));
  }
  const afterMetric =
    sortOrder === 'asc' ? gt(sortExpression, cursor.value) : lt(sortExpression, cursor.value);
  return requiredCondition(
    or(
      isNull(sortExpression),
      and(
        isNotNull(sortExpression),
        or(afterMetric, and(eq(sortExpression, cursor.value), afterTie)),
      ),
    ),
  );
}

async function listAiUsageRecords(
  sqlite: Sqlite,
  query: AiUsageRecordListQuery,
): Promise<AiUsageRecordListResponse> {
  const filterConditions = usageFilterConditions(query);
  if (query.from !== undefined)
    filterConditions.push(gte(aiUsageRecordTable.createdAt, query.from));
  if (query.to !== undefined) filterConditions.push(lte(aiUsageRecordTable.createdAt, query.to));
  if (query.messageKind !== undefined && query.messageId !== undefined) {
    filterConditions.push(
      eq(aiUsageRecordTable.messageKind, query.messageKind),
      eq(aiUsageRecordTable.messageId, query.messageId),
    );
  }
  if (query.costCurrency) {
    filterConditions.push(eq(aiUsageRecordTable.costCurrency, query.costCurrency));
  }
  const filterWhere = and(...filterConditions) ?? sql`1 = 1`;
  const sortExpression =
    query.sortBy === 'totalTokens'
      ? totalTokensValue()
      : query.sortBy === 'cost'
        ? aiUsageRecordTable.cost
        : query.sortBy === 'timeFirstTokenMs'
          ? aiUsageRecordTable.timeFirstTokenMs
          : query.sortBy === 'tokensPerSecond'
            ? tokensPerSecondValue()
            : aiUsageRecordTable.createdAt;
  const conditions = [...filterConditions];
  const cursor = decodeCursor(query.cursor);
  if (cursor) conditions.push(cursorWhere(sortExpression, query.sortOrder, cursor));
  const where = and(...conditions) ?? sql`1 = 1`;
  const orderExpression = query.sortOrder === 'asc' ? asc(sortExpression) : desc(sortExpression);
  const [rows, [countRow]] = await Promise.all([
    readSqliteRows(
      sqlite,
      sql`SELECT ${usageRecordSelection} FROM ${aiUsageRecordTable} WHERE ${where}
        ORDER BY ${sortExpression} IS NULL, ${orderExpression},
          ${desc(aiUsageRecordTable.createdAt)}, ${asc(aiUsageRecordTable.id)}
        LIMIT ${query.limit + 1}`,
    ),
    readSqliteRows<{ count: number }>(
      sqlite,
      sql`SELECT count(*) AS count FROM ${aiUsageRecordTable} WHERE ${filterWhere}`,
    ),
  ]);
  const pageRows = rows.slice(0, query.limit).map(decodeUsageRecordRow);
  const tail = pageRows.at(-1);
  return {
    items: pageRows.map(rowToRecord),
    total: countRow?.count ?? 0,
    ...(rows.length > query.limit && tail
      ? {
          nextCursor: encodeCursor({
            value: getListSortValue(tail, query.sortBy),
            createdAt: tail.createdAt,
            id: tail.id,
          }),
        }
      : {}),
  };
}

function groupIdentityColumns(groupBy: GroupDimension): AnySQLiteColumn[] {
  switch (groupBy) {
    case 'provider':
      return [aiUsageRecordTable.providerId];
    case 'apiKey':
      return [
        aiUsageRecordTable.providerId,
        aiUsageRecordTable.apiKeyId,
        aiUsageRecordTable.apiKeyAttribution,
        aiUsageRecordTable.authMethod,
      ];
    case 'model':
      return [aiUsageRecordTable.providerId, aiUsageRecordTable.modelId];
    case 'source':
      return [aiUsageRecordTable.sourceType, aiUsageRecordTable.sourceId];
    default:
      return [];
  }
}

function groupIdentitySelect(groupBy: GroupDimension) {
  const bySource = groupBy === 'source';
  const byProvider = groupBy !== undefined && !bySource;
  const byApiKey = groupBy === 'apiKey';
  return {
    providerId: byProvider ? aiUsageRecordTable.providerId : sql<string | null>`NULL`,
    providerName: byProvider
      ? sql<string | null>`max(${aiUsageRecordTable.providerName})`
      : sql<string | null>`NULL`,
    sourceType: bySource
      ? aiUsageRecordTable.sourceType
      : sql<AiUsageRecordSourceType | null>`NULL`,
    sourceId: bySource ? aiUsageRecordTable.sourceId : sql<string | null>`NULL`,
    sourceName: bySource
      ? sql<string | null>`max(${aiUsageRecordTable.sourceName})`
      : sql<string | null>`NULL`,
    sourceIcon: bySource
      ? sql<string | null>`max(${aiUsageRecordTable.sourceIcon})`
      : sql<string | null>`NULL`,
    apiKeyId: byApiKey ? aiUsageRecordTable.apiKeyId : sql<string | null>`NULL`,
    apiKeyLabel: byApiKey
      ? sql<string | null>`max(${aiUsageRecordTable.apiKeyLabel})`
      : sql<string | null>`NULL`,
    apiKeyMasked: byApiKey
      ? sql<string | null>`max(${aiUsageRecordTable.apiKeyMasked})`
      : sql<string | null>`NULL`,
    apiKeyAttribution: byApiKey ? aiUsageRecordTable.apiKeyAttribution : sql<string | null>`NULL`,
    authMethod: byApiKey ? aiUsageRecordTable.authMethod : sql<string | null>`NULL`,
    modelId: groupBy === 'model' ? aiUsageRecordTable.modelId : sql<string | null>`NULL`,
  };
}

type GroupIdentityRow = {
  [Key in keyof ReturnType<typeof groupIdentitySelect>]: string | null;
};

function toGroupIdentity(
  row: GroupIdentityRow,
  groupBy: GroupDimension,
): Omit<AiUsageRecordTimelineBucket, 'date' | keyof AiUsageRecordStatsMetrics> {
  if (!groupBy) return {};
  return {
    ...(groupBy === 'source'
      ? {
          sourceType: row.sourceType as AiUsageRecordSourceType | null,
          sourceId: row.sourceId,
          sourceName: row.sourceName,
          sourceIcon: row.sourceIcon,
        }
      : { providerId: row.providerId, providerName: row.providerName }),
    ...(groupBy === 'apiKey'
      ? {
          apiKeyId: row.apiKeyId,
          apiKeyLabel: row.apiKeyLabel,
          apiKeyMasked: row.apiKeyMasked,
          apiKeyAttribution: row.apiKeyAttribution as AiUsageRecordAttribution,
          authMethod: row.authMethod as AiUsageRecordEntry['authMethod'],
        }
      : {}),
    ...(groupBy === 'model' ? { modelId: row.modelId } : {}),
  };
}

function toStatsGroupIdentity(
  row: GroupIdentityRow,
  groupBy: AiUsageRecordGroupBy,
): AiUsageRecordStatsGroupIdentity {
  switch (groupBy) {
    case 'provider':
      return { groupBy, providerId: row.providerId, providerName: row.providerName };
    case 'model':
      return {
        groupBy,
        providerId: row.providerId,
        providerName: row.providerName,
        modelId: row.modelId,
      };
    case 'source':
      return {
        groupBy,
        sourceType: row.sourceType as AiUsageRecordSourceType | null,
        sourceId: row.sourceId,
        sourceName: row.sourceName,
        sourceIcon: row.sourceIcon,
      };
    case 'apiKey':
      return {
        groupBy,
        providerId: row.providerId,
        providerName: row.providerName,
        apiKeyId: row.apiKeyId,
        apiKeyLabel: row.apiKeyLabel,
        apiKeyMasked: row.apiKeyMasked,
        apiKeyAttribution: row.apiKeyAttribution as AiUsageRecordAttribution,
        authMethod: row.authMethod as AiUsageRecordEntry['authMethod'],
      };
  }
}

function usageFilterConditions(query: AiUsageRecordFilters): SQL[] {
  const conditions: SQL[] = [];
  const identities = [
    'providerId',
    'modelId',
    'sourceType',
    'sourceId',
    'apiKeyId',
    'apiKeyAttribution',
    'authMethod',
    'modality',
  ] as const;
  for (const key of identities) {
    const value = query[key];
    if (value !== undefined) conditions.push(nullableIdentity(aiUsageRecordTable[key], value));
  }
  if (query.search) {
    // instr treats user '%' and '_' literally; search never exposes credentials.
    const search = query.search;
    conditions.push(
      requiredCondition(
        or(
          ...[
            aiUsageRecordTable.modelId,
            aiUsageRecordTable.modelName,
            aiUsageRecordTable.providerId,
            aiUsageRecordTable.providerName,
            aiUsageRecordTable.sourceId,
            aiUsageRecordTable.sourceName,
            aiUsageRecordTable.apiKeyLabel,
            aiUsageRecordTable.apiKeyMasked,
          ].map((column) => sql`instr(lower(coalesce(${column}, '')), lower(${search})) > 0`),
        ),
      ),
    );
  }
  return conditions;
}

function rangeConditions(query: { from: number; to: number } & AiUsageRecordFilters): SQL[] {
  return [
    ...usageFilterConditions(query),
    gte(aiUsageRecordTable.createdAt, query.from),
    lte(aiUsageRecordTable.createdAt, query.to),
  ];
}

function scopedCostSum(currency: Currency | undefined): SQL<number> {
  return currency
    ? sql<number>`coalesce(sum(CASE WHEN ${aiUsageRecordTable.costCurrency} = ${currency} THEN ${aiUsageRecordTable.cost} ELSE 0 END), 0)`
    : sql<number>`0`;
}

function totalTokensSum(): SQL<number> {
  return sql<number>`coalesce(sum(${totalTokensValue()}), 0)`;
}

function currencyRecordCount(currency: Currency | undefined): SQL<number> {
  return currency
    ? sql<number>`coalesce(sum(case when ${aiUsageRecordTable.costCurrency} = ${currency} then 1 else 0 end), 0)`
    : sql<number>`0`;
}

function metricsSelect(currency: Currency | undefined) {
  return {
    totalCost: scopedCostSum(currency),
    totalInputTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.inputTokens}), 0)`,
    totalOutputTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.outputTokens}), 0)`,
    totalTokens: totalTokensSum(),
    totalNoCacheTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.noCacheTokens}), 0)`,
    totalCacheReadTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.cacheReadTokens}), 0)`,
    totalCacheWriteTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.cacheWriteTokens}), 0)`,
    recordCount: sql<number>`count(*)`,
    tokenRecordCount: sql<number>`count(${totalTokensValue()})`,
    costRecordCount: currencyRecordCount(currency),
    requestCount: sql<number>`coalesce(sum(${aiUsageRecordTable.requestCount}), 0)`,
    estimatedRequestCount: sql<number>`coalesce(sum(CASE WHEN ${aiUsageRecordTable.recordKind} = 'legacy-aggregate' THEN ${aiUsageRecordTable.requestCount} ELSE 0 END), 0)`,
    unpricedRequestCount: sql<number>`coalesce(sum(CASE WHEN ${aiUsageRecordTable.cost} IS NULL THEN ${aiUsageRecordTable.requestCount} ELSE 0 END), 0)`,
  };
}

type MetricsRow = { [Key in keyof ReturnType<typeof metricsSelect>]: number };

function toMetrics(row: MetricsRow, currency: Currency | undefined): AiUsageRecordStatsMetrics {
  return { costCurrency: currency ?? null, ...row };
}

function subtractMetrics(
  totals: AiUsageRecordStatsMetrics,
  buckets: readonly AiUsageRecordStatsMetrics[],
): AiUsageRecordStatsMetrics {
  const subtract = (read: (value: AiUsageRecordStatsMetrics) => number) =>
    Math.max(0, read(totals) - buckets.reduce((sum, bucket) => sum + read(bucket), 0));
  return {
    costCurrency: totals.costCurrency,
    totalCost: subtract((value) => value.totalCost),
    totalInputTokens: subtract((value) => value.totalInputTokens),
    totalOutputTokens: subtract((value) => value.totalOutputTokens),
    totalTokens: subtract((value) => value.totalTokens),
    totalNoCacheTokens: subtract((value) => value.totalNoCacheTokens),
    totalCacheReadTokens: subtract((value) => value.totalCacheReadTokens),
    totalCacheWriteTokens: subtract((value) => value.totalCacheWriteTokens),
    recordCount: subtract((value) => value.recordCount),
    tokenRecordCount: subtract((value) => value.tokenRecordCount),
    costRecordCount: subtract((value) => value.costRecordCount),
    requestCount: subtract((value) => value.requestCount),
    estimatedRequestCount: subtract((value) => value.estimatedRequestCount),
    unpricedRequestCount: subtract((value) => value.unpricedRequestCount),
  };
}

function aggregateOrder(metric: AiUsageRecordMetric, currency: Currency | undefined): SQL<number> {
  if (metric === 'requests') {
    return sql<number>`coalesce(sum(${aiUsageRecordTable.requestCount}), 0)`;
  }
  return metric === 'cost' ? scopedCostSum(currency) : totalTokensSum();
}

async function getAiUsageRecordStats(
  sqlite: Sqlite,
  query: AiUsageRecordStatsQuery,
  pricedCurrency?: Currency,
): Promise<AiUsageRecordStatsResponse> {
  const where = and(
    ...rangeConditions(query),
    pricedCurrency
      ? and(eq(aiUsageRecordTable.costCurrency, pricedCurrency), isNotNull(aiUsageRecordTable.cost))
      : undefined,
  );
  const groups = groupIdentityColumns(query.groupBy);
  const metrics = metricsSelect(query.currency);
  const [rows, [totalRow]] = await Promise.all([
    readSqliteRows<GroupIdentityRow & MetricsRow>(
      sqlite,
      sql`SELECT ${sqliteSelection({ ...groupIdentitySelect(query.groupBy), ...metrics })}
        FROM ${aiUsageRecordTable} WHERE ${where}
        ${groups.length ? sql`GROUP BY ${sql.join(groups, sql`, `)}` : sql.empty()}
        ORDER BY ${desc(aggregateOrder(query.metric, query.currency))} LIMIT ${query.limit}`,
    ),
    readSqliteRows<MetricsRow>(
      sqlite,
      sql`SELECT ${sqliteSelection(metrics)} FROM ${aiUsageRecordTable} WHERE ${where}`,
    ),
  ]);
  const buckets: AiUsageRecordStatsBucket[] = rows.map((row) => ({
    ...toStatsGroupIdentity(row, query.groupBy),
    ...toMetrics(row, query.currency),
  }));
  const totals = toMetrics(totalRow, query.currency);
  return { buckets, totals, other: subtractMetrics(totals, buckets) };
}

function nullableIdentity(column: AnySQLiteColumn, value: string | null): SQL {
  return value === null ? isNull(column) : eq(column, value);
}

function topGroupCondition(
  groupBy: AiUsageRecordGroupBy,
  buckets: AiUsageRecordStatsBucket[],
): SQL | undefined {
  const conditions = buckets.flatMap((bucket): SQL[] => {
    if (bucket.groupBy !== groupBy) return [];
    switch (bucket.groupBy) {
      case 'provider':
        return [nullableIdentity(aiUsageRecordTable.providerId, bucket.providerId)];
      case 'model':
        return [
          requiredCondition(
            and(
              nullableIdentity(aiUsageRecordTable.providerId, bucket.providerId),
              nullableIdentity(aiUsageRecordTable.modelId, bucket.modelId),
            ),
          ),
        ];
      case 'source':
        return [
          requiredCondition(
            and(
              bucket.sourceType === null
                ? isNull(aiUsageRecordTable.sourceType)
                : eq(aiUsageRecordTable.sourceType, bucket.sourceType),
              nullableIdentity(aiUsageRecordTable.sourceId, bucket.sourceId),
            ),
          ),
        ];
      case 'apiKey':
        return [
          requiredCondition(
            and(
              nullableIdentity(aiUsageRecordTable.providerId, bucket.providerId),
              nullableIdentity(aiUsageRecordTable.apiKeyId, bucket.apiKeyId),
              eq(aiUsageRecordTable.apiKeyAttribution, bucket.apiKeyAttribution),
              nullableIdentity(aiUsageRecordTable.authMethod, bucket.authMethod),
            ),
          ),
        ];
      default:
        return [];
    }
  });
  return conditions.length > 0 ? or(...conditions) : undefined;
}

function toTimelineMetrics(
  row: {
    totalCost: number;
    totalTokens: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalNoCacheTokens: number;
    totalCacheReadTokens: number;
    totalCacheWriteTokens: number;
    recordCount: number;
    tokenRecordCount: number;
    costRecordCount: number;
    requestCount: number;
    estimatedRequestCount: number;
    unpricedRequestCount: number;
  },
  currency: Currency | undefined,
) {
  return { costCurrency: currency ?? null, ...row };
}

async function getAiUsageRecordTimeline(
  sqlite: Sqlite,
  query: AiUsageRecordTimelineQuery,
  granularity: AiUsageRecordGranularity = 'day',
  rankedGroups?: AiUsageRecordStatsResponse,
): Promise<AiUsageRecordTimelineResponse> {
  const baseConditions = rangeConditions(query);
  const where = and(...baseConditions);
  const dayBucket =
    granularity === 'year'
      ? sql<string>`strftime('%Y-01-01', ${aiUsageRecordTable.createdAt} / 1000, 'unixepoch', 'localtime')`
      : granularity === 'month'
        ? sql<string>`date(${aiUsageRecordTable.createdAt} / 1000, 'unixepoch', 'localtime', 'start of month')`
        : sql<string>`date(${aiUsageRecordTable.createdAt} / 1000, 'unixepoch', 'localtime')`;
  const timelineMetrics = {
    totalCost: scopedCostSum(query.currency),
    totalTokens: totalTokensSum(),
    totalInputTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.inputTokens}), 0)`,
    totalOutputTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.outputTokens}), 0)`,
    totalNoCacheTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.noCacheTokens}), 0)`,
    totalCacheReadTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.cacheReadTokens}), 0)`,
    totalCacheWriteTokens: sql<number>`coalesce(sum(${aiUsageRecordTable.cacheWriteTokens}), 0)`,
    recordCount: sql<number>`count(*)`,
    tokenRecordCount: sql<number>`count(${totalTokensValue()})`,
    costRecordCount: currencyRecordCount(query.currency),
    requestCount: sql<number>`coalesce(sum(${aiUsageRecordTable.requestCount}), 0)`,
    estimatedRequestCount: sql<number>`coalesce(sum(CASE WHEN ${aiUsageRecordTable.recordKind} = 'legacy-aggregate' THEN ${aiUsageRecordTable.requestCount} ELSE 0 END), 0)`,
    unpricedRequestCount: sql<number>`coalesce(sum(CASE WHEN ${aiUsageRecordTable.cost} IS NULL THEN ${aiUsageRecordTable.requestCount} ELSE 0 END), 0)`,
  };
  const [dailyTotals, dailyCostRows] = await Promise.all([
    readSqliteRows<MetricsRow & { date: string }>(
      sqlite,
      sql`SELECT ${sqliteSelection({ date: dayBucket, ...timelineMetrics })}
        FROM ${aiUsageRecordTable} WHERE ${where}
        GROUP BY ${dayBucket} ORDER BY ${asc(dayBucket)}`,
    ),
    readSqliteRows<{
      date: string;
      currency: Currency | null;
      total: number;
    }>(
      sqlite,
      sql`SELECT ${dayBucket} AS date, ${aiUsageRecordTable.costCurrency} AS currency,
          coalesce(sum(${aiUsageRecordTable.cost}), 0) AS total
        FROM ${aiUsageRecordTable} WHERE ${and(where, isNotNull(aiUsageRecordTable.costCurrency))}
        GROUP BY ${dayBucket}, ${aiUsageRecordTable.costCurrency}
        ORDER BY ${asc(dayBucket)}, ${asc(aiUsageRecordTable.costCurrency)}`,
    ),
  ]);
  const dailyCosts = dailyCostRows.flatMap((row) =>
    row.currency === null ? [] : [{ date: row.date, currency: row.currency, total: row.total }],
  );
  const costTotals = Array.from(
    dailyCosts.reduce((totals, item) => {
      totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.total);
      return totals;
    }, new Map<Currency, number>()),
    ([currency, total]) => ({ currency, total }),
  ).sort((left, right) => left.currency.localeCompare(right.currency));
  const ungrouped = dailyTotals.map((row): AiUsageRecordTimelineBucket => ({
    date: row.date,
    ...toTimelineMetrics(row, query.currency),
  }));
  if (!query.groupBy || dailyTotals.length === 0) {
    return { buckets: ungrouped, costTotals, dailyCosts };
  }

  const top =
    rankedGroups ?? (await getAiUsageRecordStats(sqlite, { ...query, groupBy: query.groupBy }));
  const identityWhere = topGroupCondition(query.groupBy, top.buckets);
  if (!identityWhere) return { buckets: [], costTotals, dailyCosts };

  const selectedRows = await readSqliteRows<GroupIdentityRow & MetricsRow & { date: string }>(
    sqlite,
    sql`SELECT ${sqliteSelection({ date: dayBucket, ...groupIdentitySelect(query.groupBy), ...timelineMetrics })}
      FROM ${aiUsageRecordTable} WHERE ${and(...baseConditions, identityWhere)}
      GROUP BY ${sql.join([dayBucket, ...groupIdentityColumns(query.groupBy)], sql`, `)}
      ORDER BY ${asc(dayBucket)}`,
  );
  const selected = selectedRows.map((row): AiUsageRecordTimelineBucket => ({
    ...toGroupIdentity(row, query.groupBy),
    date: row.date,
    ...toTimelineMetrics(row, query.currency),
  }));
  const selectedByDate = new Map<string, AiUsageRecordTimelineBucket[]>();
  for (const bucket of selected) {
    const dateBuckets = selectedByDate.get(bucket.date) ?? [];
    dateBuckets.push(bucket);
    selectedByDate.set(bucket.date, dateBuckets);
  }
  const other = ungrouped.flatMap((total): AiUsageRecordTimelineBucket[] => {
    const dateBuckets = selectedByDate.get(total.date) ?? [];
    const sum = (read: (bucket: AiUsageRecordTimelineBucket) => number) =>
      dateBuckets.reduce((value, bucket) => value + read(bucket), 0);
    const recordCount = Math.max(0, total.recordCount - sum((bucket) => bucket.recordCount));
    if (recordCount === 0) return [];
    return [
      {
        date: total.date,
        costCurrency: total.costCurrency,
        totalCost: Math.max(0, total.totalCost - sum((bucket) => bucket.totalCost)),
        totalTokens: Math.max(0, total.totalTokens - sum((bucket) => bucket.totalTokens)),
        totalInputTokens: Math.max(
          0,
          total.totalInputTokens - sum((bucket) => bucket.totalInputTokens),
        ),
        totalOutputTokens: Math.max(
          0,
          total.totalOutputTokens - sum((bucket) => bucket.totalOutputTokens),
        ),
        totalNoCacheTokens: Math.max(
          0,
          total.totalNoCacheTokens - sum((bucket) => bucket.totalNoCacheTokens),
        ),
        totalCacheReadTokens: Math.max(
          0,
          total.totalCacheReadTokens - sum((bucket) => bucket.totalCacheReadTokens),
        ),
        totalCacheWriteTokens: Math.max(
          0,
          total.totalCacheWriteTokens - sum((bucket) => bucket.totalCacheWriteTokens),
        ),
        recordCount,
        tokenRecordCount: Math.max(
          0,
          total.tokenRecordCount - sum((bucket) => bucket.tokenRecordCount),
        ),
        costRecordCount: Math.max(
          0,
          total.costRecordCount - sum((bucket) => bucket.costRecordCount),
        ),
        requestCount: Math.max(0, total.requestCount - sum((bucket) => bucket.requestCount)),
        estimatedRequestCount: Math.max(
          0,
          total.estimatedRequestCount - sum((bucket) => bucket.estimatedRequestCount),
        ),
        unpricedRequestCount: Math.max(
          0,
          total.unpricedRequestCount - sum((bucket) => bucket.unpricedRequestCount),
        ),
        isOther: true,
      },
    ];
  });
  return { buckets: [...selected, ...other], costTotals, dailyCosts };
}

const performanceSummarySelection = sql`
  count(*) AS "sampleCount", avg(sample_value) AS average,
  avg(case when sample_rank in ((sample_count + 1) / 2, (sample_count + 2) / 2)
    then sample_value end) AS median,
  max(case when sample_rank = (sample_count * 95 + 99) / 100 then sample_value end) AS p95
`;

async function getPerformanceSummary(
  sqlite: Sqlite,
  where: SQL | undefined,
  value: SQLWrapper,
): Promise<AiUsageRecordPerformanceSummary> {
  // Rank inside SQLite: full history does not transfer every timing sample to JS.
  const [result] = await readSqliteRows<AiUsageRecordPerformanceSummary>(
    sqlite,
    sql`WITH usage_samples AS (
        SELECT ${value} AS sample_value FROM ${aiUsageRecordTable}
        WHERE ${and(where, eq(aiUsageRecordTable.recordKind, 'invocation'), isNotNull(value))}
      ), ranked_usage_samples AS (
        SELECT sample_value, row_number() OVER (ORDER BY sample_value) AS sample_rank,
          count(*) OVER () AS sample_count FROM usage_samples
      )
      SELECT ${performanceSummarySelection} FROM ranked_usage_samples`,
  );
  return result;
}

async function getModelPerformance(
  sqlite: Sqlite,
  where: SQL | undefined,
  limit: number,
): Promise<AiUsageRecordModelPerformance[]> {
  const partition = sql`${aiUsageRecordTable.providerId}, ${aiUsageRecordTable.modelId}`;
  const value = aiUsageRecordTable.timeFirstTokenMs;
  const filter = and(where, eq(aiUsageRecordTable.recordKind, 'invocation'), isNotNull(value));
  return readSqliteRows<AiUsageRecordModelPerformance>(
    sqlite,
    sql`WITH ranked_model_samples AS (
        SELECT ${partition}, ${aiUsageRecordTable.providerName}, ${value} AS sample_value,
          row_number() OVER (PARTITION BY ${partition} ORDER BY ${value}) AS sample_rank,
          count(*) OVER (PARTITION BY ${partition}) AS sample_count
        FROM ${aiUsageRecordTable} WHERE ${filter}
      )
      SELECT provider_id AS "providerId", max(provider_name) AS "providerName", model_id AS "modelId",
        ${performanceSummarySelection} FROM ranked_model_samples
      GROUP BY provider_id, model_id
      ORDER BY count(*) DESC, provider_id ASC, model_id ASC LIMIT ${limit}`,
  );
}

async function getAiUsageRecordAnalytics(
  sqlite: Sqlite,
  query: AiUsageRecordAnalyticsQuery,
  totalsTimeline = false,
): Promise<AiUsageRecordAnalyticsResponse> {
  const where = and(...rangeConditions(query));
  const sum = (column: AnySQLiteColumn) => sql<number | null>`sum(${column})`;
  const selection = sqliteSelection({
    firstRecordAt: sql<number | null>`min(${aiUsageRecordTable.createdAt})`,
    totalTokens: sql<number | null>`sum(${totalTokensValue()})`,
    inputTokens: sum(aiUsageRecordTable.inputTokens),
    outputTokens: sum(aiUsageRecordTable.outputTokens),
    reasoningTokens: sum(aiUsageRecordTable.reasoningTokens),
    noCacheTokens: sum(aiUsageRecordTable.noCacheTokens),
    cacheReadTokens: sum(aiUsageRecordTable.cacheReadTokens),
    cacheWriteTokens: sum(aiUsageRecordTable.cacheWriteTokens),
    imageCount: sum(aiUsageRecordTable.imageCount),
    providerReportedRequestCount: sql<number>`coalesce(sum(case when ${aiUsageRecordTable.costSource} = 'provider' then ${aiUsageRecordTable.requestCount} else 0 end), 0)`,
    computedRequestCount: sql<number>`coalesce(sum(case when ${aiUsageRecordTable.costSource} = 'computed' then ${aiUsageRecordTable.requestCount} else 0 end), 0)`,
  });
  const [[summary], stats] = await Promise.all([
    readSqliteRows<
      AiUsageRecordAnalyticsResponse['composition'] &
        Pick<
          AiUsageRecordAnalyticsResponse,
          'firstRecordAt' | 'providerReportedRequestCount' | 'computedRequestCount'
        >
    >(sqlite, sql`SELECT ${selection} FROM ${aiUsageRecordTable} WHERE ${where}`),
    getAiUsageRecordStats(sqlite, query),
  ]);
  const { firstRecordAt, providerReportedRequestCount, computedRequestCount, ...composition } =
    summary;
  const days =
    (query.to - (query.from === 0 ? (firstRecordAt ?? query.to) : query.from)) / 86_400_000;
  const granularity = days <= 62 ? 'day' : days <= 3650 ? 'month' : 'year';
  let timeline: AiUsageRecordTimelineResponse;
  let performance: AiUsageRecordAnalyticsResponse['performance'];
  let performanceByModel: AiUsageRecordAnalyticsResponse['performanceByModel'];
  if (query.includePerformance) {
    const [
      timelineResult,
      timeFirstTokenMs,
      timeCompletionMs,
      timeThinkingMs,
      tokensPerSecond,
      modelPerformance,
    ] = await Promise.all([
      getAiUsageRecordTimeline(sqlite, query, granularity, stats),
      getPerformanceSummary(sqlite, where, aiUsageRecordTable.timeFirstTokenMs),
      getPerformanceSummary(sqlite, where, aiUsageRecordTable.timeCompletionMs),
      getPerformanceSummary(sqlite, where, aiUsageRecordTable.timeThinkingMs),
      getPerformanceSummary(
        sqlite,
        and(where, eq(aiUsageRecordTable.modality, 'language')),
        tokensPerSecondValue(),
      ),
      getModelPerformance(sqlite, where, query.limit),
    ]);
    timeline = timelineResult;
    performance = { timeFirstTokenMs, timeCompletionMs, timeThinkingMs, tokensPerSecond };
    performanceByModel = modelPerformance;
  } else {
    timeline = await getAiUsageRecordTimeline(
      sqlite,
      totalsTimeline ? { ...query, groupBy: undefined } : query,
      granularity,
      stats,
    );
  }
  return {
    stats,
    timeline,
    granularity,
    firstRecordAt,
    composition,
    performance,
    performanceByModel,
    providerReportedRequestCount,
    computedRequestCount,
  };
}

function sumOptional(
  rows: readonly AiUsageRecordRow[],
  read: (row: AiUsageRecordRow) => number | null,
): number | undefined {
  let sawValue = false;
  let total = 0;
  for (const row of rows) {
    const value = read(row);
    if (value === null) continue;
    sawValue = true;
    total += value;
  }
  return sawValue ? total : undefined;
}

async function getMessageUsageProjectionTx(
  db: Database,
  ref: MessageRef,
): Promise<MessageUsageProjection> {
  const rows = await db
    .select()
    .from(aiUsageRecordTable)
    .where(
      and(eq(aiUsageRecordTable.messageKind, ref.kind), eq(aiUsageRecordTable.messageId, ref.id)),
    );

  const inputTokens = sumOptional(rows, (row) => row.inputTokens);
  const outputTokens = sumOptional(rows, (row) => row.outputTokens);
  const totalTokens = sumOptional(
    rows,
    (row) =>
      row.totalTokens ??
      (row.inputTokens !== null || row.outputTokens !== null
        ? (row.inputTokens ?? 0) + (row.outputTokens ?? 0)
        : null),
  );
  const noCacheTokens = sumOptional(rows, (row) => row.noCacheTokens);
  const cacheReadTokens = sumOptional(rows, (row) => row.cacheReadTokens);
  const cacheWriteTokens = sumOptional(rows, (row) => row.cacheWriteTokens);
  const reasoningTokens = sumOptional(rows, (row) => row.reasoningTokens);
  const textTokens = sumOptional(rows, (row) =>
    row.outputTokens !== null ? Math.max(0, row.outputTokens - (row.reasoningTokens ?? 0)) : null,
  );
  let measuredOutputTokens = 0;
  let generationDurationMs = 0;
  let measuredInvocationCount = 0;
  const costs = new Map<
    string,
    {
      currency: NonNullable<MessageStats['costs']>[number]['currency'];
      amount: number;
      providerReportedRequestCount: number;
      computedRequestCount: number;
    }
  >();

  for (const row of rows) {
    if (row.outputTokens !== null && row.timeCompletionMs !== null && row.timeCompletionMs > 0) {
      const duration =
        row.timeFirstTokenMs !== null && row.timeFirstTokenMs < row.timeCompletionMs
          ? row.timeCompletionMs - row.timeFirstTokenMs
          : row.timeCompletionMs;
      if (duration > 0) {
        measuredOutputTokens += row.outputTokens;
        generationDurationMs += duration;
        measuredInvocationCount += 1;
      }
    }

    if (row.cost === null || row.costCurrency === null || row.costSource === null) continue;
    const bucket = costs.get(row.costCurrency) ?? {
      currency: row.costCurrency,
      amount: 0,
      providerReportedRequestCount: 0,
      computedRequestCount: 0,
    };
    bucket.amount += row.cost;
    if (row.costSource === 'provider') bucket.providerReportedRequestCount += row.requestCount;
    else bucket.computedRequestCount += row.requestCount;
    costs.set(row.costCurrency, bucket);
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(noCacheTokens !== undefined ||
    cacheReadTokens !== undefined ||
    cacheWriteTokens !== undefined
      ? {
          inputTokenDetails: {
            ...(noCacheTokens !== undefined ? { noCacheTokens } : {}),
            ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
            ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
          },
        }
      : {}),
    ...(textTokens !== undefined || reasoningTokens !== undefined
      ? {
          outputTokenDetails: {
            ...(textTokens !== undefined ? { textTokens } : {}),
            ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
          },
        }
      : {}),
    requestCount: rows.reduce((sum, row) => sum + row.requestCount, 0),
    estimatedRequestCount: rows.reduce(
      (sum, row) => sum + (row.recordKind === 'legacy-aggregate' ? row.requestCount : 0),
      0,
    ),
    unpricedRequestCount: rows.reduce(
      (sum, row) => sum + (row.cost === null ? row.requestCount : 0),
      0,
    ),
    costs: [...costs.values()].sort((left, right) => left.currency.localeCompare(right.currency)),
    ...(measuredInvocationCount > 0
      ? {
          providerPerformance: {
            measuredOutputTokens,
            generationDurationMs,
          },
        }
      : {}),
  };
}

/**
 * Materializes the message's statistics from its records and returns the
 * terminal message's Session for post-commit invalidation. Active messages still
 * refresh through the Agent protocol; tool usage can arrive after finalization.
 */
async function rebuildMessageUsageProjectionTx(
  db: Database,
  ref: MessageRef,
): Promise<string | undefined> {
  // Mobile owns Agent Session messages; retired chat references remain valid analytical facts.
  if (ref.kind !== 'agent-session') return;
  const [message] = await db
    .select({
      sessionId: agentSessionMessageTable.sessionId,
      stats: agentSessionMessageTable.stats,
      status: agentSessionMessageTable.status,
    })
    .from(agentSessionMessageTable)
    .where(eq(agentSessionMessageTable.id, ref.id))
    .limit(1);
  if (!message) return;
  const projection = await getMessageUsageProjectionTx(db, ref);
  const stats: MessageStats = {
    ...(message.stats?.runtimeTiming
      ? { runtimeTiming: message.stats.runtimeTiming }
      : {
          ...(message.stats?.timeFirstTokenMs !== undefined
            ? { timeFirstTokenMs: message.stats.timeFirstTokenMs }
            : {}),
          ...(message.stats?.timeCompletionMs !== undefined
            ? { timeCompletionMs: message.stats.timeCompletionMs }
            : {}),
          ...(message.stats?.timeThinkingMs !== undefined
            ? { timeThinkingMs: message.stats.timeThinkingMs }
            : {}),
        }),
    ...(message.stats?.contextTokens !== undefined
      ? { contextTokens: message.stats.contextTokens }
      : {}),
    ...projection,
  };
  await db
    .update(agentSessionMessageTable)
    .set({ stats })
    .where(eq(agentSessionMessageTable.id, ref.id));
  if (message.status !== 'pending' && message.status !== 'streaming') {
    return message.sessionId;
  }
}

/** Persisted usage facts, without credentials or reporting-specific fields. */
export type CommittedAiInvocationUsage = Readonly<
  Pick<
    InsertAiUsageRecordRow,
    'requestId' | 'providerId' | 'modelId' | 'sourceType' | 'inputTokens' | 'outputTokens'
  >
>;

/** Endpoint caches a newly committed usage record invalidates. */
const USAGE_ANALYTICS_PATHS = [
  '/ai-usage-records/analytics',
  '/ai-usage-records',
  '/ai-usage-records/stats',
  '/ai-usage-records/timeline',
] as const;

export class AiUsageRecordService {
  private readonly committedInvocations = new Emitter<readonly CommittedAiInvocationUsage[]>();
  /** Only newly inserted invocations, after commit. Subscribers own their lifetime. */
  readonly onInvocationsCommitted = this.committedInvocations.event;

  async getMessageUsageProjection(ref: MessageRef): Promise<MessageUsageProjection> {
    return this.dbService.withReadDb((db) => getMessageUsageProjectionTx(db, ref));
  }

  async refreshMessageProjection(ref: MessageRef): Promise<void> {
    await this.dbService.withWriteTx((tx) => rebuildMessageUsageProjectionTx(tx, ref));
  }

  /**
   * Resolved per call rather than injected once, so the instance holds no
   * reference to a particular host generation and a replaced host cannot leave
   * this singleton writing to a closed connection.
   */
  private get dbService() {
    return application.get('DbService');
  }

  async recordInvocation(input: RecordAiInvocationInput): Promise<void> {
    await this.recordInvocations([input]);
  }

  /** A durable producer may retire its receipt only after commit, including a duplicate replay. */
  async recordInvocations(inputs: readonly RecordAiInvocationInput[]): Promise<boolean> {
    if (inputs.length === 0) return true;
    try {
      const rows = inputs.map(invocationToRow);
      const { insertedRows, messagePaths } = await this.dbService.withWriteTx(async (tx) => {
        const insertedRows: InsertAiUsageRecordRow[] = [];
        const messageRefs = new Map<string, MessageRef>();
        const messagePaths = new Set<string>();
        for (const row of rows) {
          const returned = await tx
            .insert(aiUsageRecordTable)
            .values(row)
            .onConflictDoNothing()
            .returning({ id: aiUsageRecordTable.id });
          if (returned.length > 0) {
            insertedRows.push(row);
            if (row.messageKind && row.messageId)
              messageRefs.set(`${row.messageKind}:${row.messageId}`, {
                kind: row.messageKind,
                id: row.messageId,
              });
            continue;
          }

          const [existing] = await tx
            .select()
            .from(aiUsageRecordTable)
            .where(eq(aiUsageRecordTable.requestId, row.requestId))
            .limit(1);
          if (!existing) throw new Error('Usage insert was skipped without a matching request');
          if (!sameImmutablePayload(existing, row)) {
            logger.warn('Duplicate requestId has a different immutable payload', {
              requestId: row.requestId,
            });
          }
        }
        for (const ref of messageRefs.values()) {
          const sessionId = await rebuildMessageUsageProjectionTx(tx, ref);
          if (sessionId) messagePaths.add(`/agent-sessions/${sessionId}/messages`);
        }
        return { insertedRows, messagePaths: [...messagePaths] };
      });
      if (insertedRows.length > 0) {
        publishDataApiChanges([...USAGE_ANALYTICS_PATHS, ...messagePaths]);
        this.committedInvocations.fire(
          Object.freeze(
            insertedRows.map(
              ({ requestId, providerId, modelId, sourceType, inputTokens, outputTokens }) =>
                Object.freeze({
                  requestId,
                  providerId,
                  modelId,
                  sourceType,
                  inputTokens,
                  outputTokens,
                }),
            ),
          ),
        );
      }
      return true;
    } catch (error) {
      const first = inputs[0];
      logger.error('Failed to record AI usage', error as Error, {
        operation: 'ai.usage.record',
        requestId: first?.requestId,
        providerId: first?.context.providerId,
        modelId: first?.context.modelId,
        requestIds: inputs.map(({ requestId }) => requestId),
      });
      return false;
    }
  }

  /** A single read scope for coverage, all-currency totals and optional per-currency rankings. */
  async summary(
    query: AiUsageRecordAnalyticsQueryParams,
    rankCosts: boolean,
    signal?: AbortSignal,
  ) {
    const parsed = AiUsageRecordAnalyticsQuerySchema.parse(query);
    return this.dbService.withRead(async (sqlite) => {
      const report = await getAiUsageRecordAnalytics(sqlite, parsed, true);
      signal?.throwIfAborted();
      const costs = rankCosts
        ? await Promise.all(
            report.timeline.costTotals.map(async ({ currency }) => ({
              currency,
              stats: await getAiUsageRecordStats(
                sqlite,
                { ...parsed, metric: 'cost', currency },
                currency,
              ),
            })),
          )
        : [];
      return { report, costs };
    }, signal);
  }

  async analytics(
    query: AiUsageRecordAnalyticsQueryParams,
  ): Promise<AiUsageRecordAnalyticsResponse> {
    const parsed = AiUsageRecordAnalyticsQuerySchema.parse(query);
    return this.dbService.withRead((sqlite) => getAiUsageRecordAnalytics(sqlite, parsed));
  }

  async list(query: AiUsageRecordListQueryParams = {}): Promise<AiUsageRecordListResponse> {
    const parsed = AiUsageRecordListQuerySchema.parse(query);
    return this.dbService.withRead((sqlite) => listAiUsageRecords(sqlite, parsed));
  }

  async stats(query: AiUsageRecordStatsQueryParams): Promise<AiUsageRecordStatsResponse> {
    const parsed = AiUsageRecordStatsQuerySchema.parse(query);
    return this.dbService.withRead((sqlite) => getAiUsageRecordStats(sqlite, parsed));
  }

  async timeline(query: AiUsageRecordTimelineQueryParams): Promise<AiUsageRecordTimelineResponse> {
    const parsed = AiUsageRecordTimelineQuerySchema.parse(query);
    return this.dbService.withRead((sqlite) => getAiUsageRecordTimeline(sqlite, parsed));
  }
}

function sameImmutablePayload(
  existing: AiUsageRecordRow,
  incoming: InsertAiUsageRecordRow,
): boolean {
  const { id: _existingId, ...existingPayload } = existing;
  const { id: _incomingId, ...incomingPayload } = incoming;
  return JSON.stringify(existingPayload) === JSON.stringify(incomingPayload);
}

export const aiUsageRecordService = new AiUsageRecordService();
