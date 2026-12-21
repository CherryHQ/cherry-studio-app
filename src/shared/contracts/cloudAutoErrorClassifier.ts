import * as z from 'zod';

import { CloudAccessError, type CloudAutoModelFallbackError } from '@/shared/contracts/cloud';

export type AutoFallbackErrorClassification = Readonly<{
  category: CloudAutoModelFallbackError | null;
  isGlobalRateLimit: boolean;
  shouldRefreshPolicy: boolean;
  retryAfterMs?: number;
}>;

const NO_FALLBACK: AutoFallbackErrorClassification = {
  category: null,
  isGlobalRateLimit: false,
  shouldRefreshPolicy: false,
};

const TERMINAL_HTTP_STATUSES = new Set([400, 401, 403, 409, 426]);
const TERMINAL_CHERRY_CODES = new Set([
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'REAUTH_REQUIRED',
  'ACCOUNT_DISABLED',
  'REQUEST_REPLAYED',
  'IDEMPOTENCY_CONFLICT',
  'IDEMPOTENCY_IN_PROGRESS',
  'IDEMPOTENCY_RESULT_UNKNOWN',
  'AMD_ACTIVATION_REQUIRED',
  'AMD_CREDENTIAL_INVALID',
  'AMD_ACCESS_DENIED',
  'ENTITLEMENT_INACTIVE',
  'CLIENT_UPGRADE_REQUIRED',
  'INVALID_REQUEST',
]);

const gatewayCodeSchema = z.enum([
  'ACCOUNT_DISABLED',
  'ENTITLEMENT_INACTIVE',
  'CONCURRENCY_LIMITED',
  'QUOTA_EXHAUSTED',
  'UPSTREAM_UNAVAILABLE',
  'CLOUD_SERVICE_UNAVAILABLE',
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'REAUTH_REQUIRED',
  'REQUEST_REPLAYED',
  'AMD_ACTIVATION_REQUIRED',
  'AMD_CREDENTIAL_INVALID',
  'AMD_ACCESS_DENIED',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
]);

const gatewayErrorSchema = z.object({
  code: gatewayCodeSchema.optional().catch(undefined),
  error: z.object({ code: gatewayCodeSchema.optional() }).optional().catch(undefined),
});

function readCloudGatewayCode(body: unknown) {
  const data = gatewayErrorSchema.safeParse(body);
  if (!data.success) return undefined;
  return data.data.error?.code ?? data.data.code;
}

type ExtractedErrorFacts = {
  aborted: boolean;
  code?: string;
  status?: number;
  name?: string;
  message?: string;
  body?: unknown;
  retryAfterMs?: number;
  isUpstreamRateLimit?: boolean;
};

function parseRetryAfterMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value * 1000;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : undefined;
}

function extractFacts(input: unknown): ExtractedErrorFacts {
  const facts: ExtractedErrorFacts = { aborted: false };
  const visited = new Set<object>();
  const queue: unknown[] = [input];

  while (queue.length > 0) {
    const item = queue.shift();
    if (item === null || typeof item !== 'object' || visited.has(item)) continue;
    visited.add(item);

    if (item instanceof CloudAccessError) {
      facts.code ??= item.code;
      facts.name ??= item.name;
      facts.message ??= item.message;
      continue;
    }

    const record = item as Record<string, unknown>;
    if (record.stopReason === 'aborted' || record.reason === 'aborted') {
      facts.aborted = true;
    }
    if (typeof record.name === 'string') {
      facts.name ??= record.name;
      if (record.name === 'AbortError') facts.aborted = true;
    }
    if (typeof record.message === 'string') facts.message ??= record.message;
    if (typeof record.errorMessage === 'string') facts.message ??= record.errorMessage;
    if (typeof record.code === 'string') facts.code ??= record.code;
    if (typeof record.statusCode === 'number') facts.status ??= record.statusCode;
    if (typeof record.status === 'number') facts.status ??= record.status;
    if (record.body !== undefined) facts.body ??= record.body;
    if (record.responseBody !== undefined) facts.body ??= record.responseBody;
    if (record.retryAfter !== undefined)
      facts.retryAfterMs ??= parseRetryAfterMs(record.retryAfter);
    if (record.isUpstreamRateLimit === true) facts.isUpstreamRateLimit = true;

    if (record.error && typeof record.error === 'object') queue.push(record.error);
    if (record.cause && typeof record.cause === 'object') queue.push(record.cause);
    if (Array.isArray(record.diagnostics)) {
      for (let index = record.diagnostics.length - 1; index >= 0; index--) {
        queue.push(record.diagnostics[index]);
      }
    }
    if (record.details && typeof record.details === 'object') queue.push(record.details);
  }

  if (facts.body !== undefined) {
    const parsedBody =
      typeof facts.body === 'string'
        ? (() => {
            try {
              return JSON.parse(facts.body) as unknown;
            } catch {
              return undefined;
            }
          })()
        : facts.body;
    const gatewayCode = readCloudGatewayCode(parsedBody);
    // Explicit Cherry Gateway codes inside response bodies take precedence over wrapper codes like runtime_error.
    if (gatewayCode) facts.code = gatewayCode;
  }

  return facts;
}

export function classifyAutoFallbackError(
  error: unknown,
  signalAborted = false,
): AutoFallbackErrorClassification {
  if (signalAborted) return NO_FALLBACK;

  const facts = extractFacts(error);
  if (facts.aborted) return NO_FALLBACK;
  if (error instanceof CloudAccessError) return NO_FALLBACK;

  const normalizedCode = facts.code?.trim().toUpperCase();
  const status = facts.status;

  if (status !== undefined && TERMINAL_HTTP_STATUSES.has(status)) {
    return NO_FALLBACK;
  }
  if (normalizedCode && TERMINAL_CHERRY_CODES.has(normalizedCode)) {
    return NO_FALLBACK;
  }

  if (normalizedCode) {
    switch (normalizedCode) {
      case 'UPSTREAM_UNAVAILABLE':
      case 'CLOUD_SERVICE_UNAVAILABLE':
        return {
          category: 'upstream_unavailable',
          isGlobalRateLimit: false,
          shouldRefreshPolicy: false,
        };
      case 'CLOUD_RESPONSE_HEADERS_TIMEOUT':
      case 'STREAM_IDLE_TIMEOUT':
      case 'TIMEOUT':
      case 'UPSTREAM_TIMEOUT':
      case 'ETIMEDOUT':
        return {
          category: 'timeout',
          isGlobalRateLimit: false,
          shouldRefreshPolicy: false,
        };
      case 'RATE_LIMITED':
        return {
          category: 'rate_limited',
          isGlobalRateLimit: !facts.isUpstreamRateLimit,
          shouldRefreshPolicy: false,
          ...(facts.retryAfterMs !== undefined ? { retryAfterMs: facts.retryAfterMs } : {}),
        };
      case 'CONCURRENCY_LIMITED':
        return {
          category: 'rate_limited',
          isGlobalRateLimit: true,
          shouldRefreshPolicy: false,
          ...(facts.retryAfterMs !== undefined ? { retryAfterMs: facts.retryAfterMs } : {}),
        };
      case 'QUOTA_EXHAUSTED':
        return {
          category: 'quota_exhausted',
          isGlobalRateLimit: false,
          shouldRefreshPolicy: false,
        };
      case 'MODEL_UNAVAILABLE':
        return {
          category: 'model_unavailable',
          isGlobalRateLimit: false,
          shouldRefreshPolicy: true,
        };
      default:
        break;
    }
  }

  if (
    facts.name === 'TimeoutError' ||
    status === 408 ||
    status === 504 ||
    (facts.message && /\b(?:timed?\s*out|timeout)\b/i.test(facts.message))
  ) {
    return {
      category: 'timeout',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    };
  }

  if (status === 429) {
    return {
      category: 'rate_limited',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
      ...(facts.retryAfterMs !== undefined ? { retryAfterMs: facts.retryAfterMs } : {}),
    };
  }

  if (status === 500 || status === 502 || status === 503 || status === 529) {
    return {
      category: 'upstream_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    };
  }

  return NO_FALLBACK;
}
