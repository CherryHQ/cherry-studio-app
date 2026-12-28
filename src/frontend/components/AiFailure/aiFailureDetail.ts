import type { TextKey } from '@/frontend/i18n';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import {
  diagnosticProviderCode,
  readProviderErrorDiagnostics,
} from '@/shared/utils/providerDiagnostics';

const AI_FAILURE_TITLE_KEYS = {
  auth: 'chat.errorPart.reason.auth',
  permission: 'chat.errorPart.reason.permission',
  region: 'chat.errorPart.reason.region',
  model_not_found: 'chat.errorPart.reason.modelNotFound',
  quota: 'chat.errorPart.reason.quota',
  rate_limit: 'chat.errorPart.reason.rateLimit',
  context_length: 'chat.errorPart.reason.contextLength',
  payload_too_large: 'chat.errorPart.reason.payloadTooLarge',
  network: 'chat.errorPart.reason.network',
  proxy_tls: 'chat.errorPart.reason.proxyTls',
  stream_interrupted: 'chat.errorPart.reason.streamInterrupted',
  content_filter: 'chat.errorPart.reason.contentFilter',
  provider_unavailable: 'chat.errorPart.reason.providerUnavailable',
  timeout: 'chat.errorPart.reason.timeout',
  invalid_input: 'chat.errorPart.reason.invalidInput',
  tool_limit: 'chat.errorPart.reason.toolLimit',
  tool_failed: 'chat.errorPart.reason.toolFailed',
  mcp: 'chat.errorPart.reason.mcp',
  parse: 'chat.errorPart.reason.parse',
  internal: 'chat.errorPart.reason.internal',
  unknown: 'chat.errorPart.reason.unknown',
} as const satisfies Record<AiFailureReason, string>;

export function isAiFailureReason(value: unknown): value is AiFailureReason {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_FAILURE_TITLE_KEYS, value)
  );
}

/** Translation key naming a classified failure reason; undefined for anything else. */
export function aiFailureReasonTitleKey(reasonCode: unknown): TextKey | undefined {
  return isAiFailureReason(reasonCode) ? AI_FAILURE_TITLE_KEYS[reasonCode] : undefined;
}

const PLACEHOLDER_SOURCE_CODES = new Set(['provider_error', 'runtime_error']);

export type AiFailureData = {
  code?: string;
  message?: string | null;
  reasonCode?: unknown;
  source?: unknown;
  context?: unknown;
  name?: unknown;
  retryable?: boolean;
};

export type AiFailureFact = {
  /** Translation key for the row label; the renderer owns the copy. */
  labelKey: TextKey;
  value: string | number;
};

export type AiFailureDetail = {
  facts: readonly AiFailureFact[];
  message?: string;
  responseBody?: string;
};

export function readProviderFailureSummary(data: AiFailureData) {
  const source = readRecord(data.source);
  if (source?.layer !== 'provider') return undefined;
  const context = readRecord(data.context);
  const provider = readProviderErrorDiagnostics(
    readText(context?.responseBody),
    readText(data.message),
    context?.providerError,
  );
  const sourceCode = diagnosticProviderCode(source.code);
  return {
    ...provider,
    status: readInteger(context?.statusCode),
    code:
      provider.providerCode ??
      provider.providerType ??
      (sourceCode && !PLACEHOLDER_SOURCE_CODES.has(sourceCode) ? sourceCode : undefined),
  };
}

/**
 * Diagnostic detail for the error sheet, read from the persisted failure
 * snapshot. Only facts that exist become rows, in a fixed reading order.
 */
export function readAiFailureDetail(data: AiFailureData): AiFailureDetail {
  const source = readRecord(data.source);
  const context = readRecord(data.context);
  const layer = readText(source?.layer);
  const sourceCode = readText(source?.code);
  const message = readText(data.message);
  const responseBody = readText(context?.responseBody);
  const provider = readProviderFailureSummary(data);
  const providerCode = provider?.providerCode;
  const displaySourceCode =
    provider && (sourceCode === undefined || PLACEHOLDER_SOURCE_CODES.has(sourceCode))
      ? (providerCode ?? provider.providerType ?? sourceCode)
      : sourceCode;

  const facts: AiFailureFact[] = [];
  const addFact = (labelKey: TextKey, value: string | number | undefined) => {
    if (value !== undefined) facts.push({ labelKey, value });
  };
  addFact('chat.errorPart.detail.reason', readText(data.reasonCode));
  addFact(
    'chat.errorPart.detail.source',
    layer && displaySourceCode
      ? `${layer} \u00B7 ${displaySourceCode}`
      : (layer ?? displaySourceCode),
  );
  if (providerCode !== undefined && providerCode !== displaySourceCode) {
    addFact('chat.errorPart.detail.providerCode', providerCode);
  }
  addFact('chat.errorPart.detail.name', readText(source?.name) ?? readText(data.name));
  addFact('chat.errorPart.detail.stage', readText(context?.stage));
  addFact('chat.errorPart.detail.status', readInteger(context?.statusCode));
  addFact('chat.errorPart.detail.parameter', provider?.parameter);
  addFact('chat.errorPart.detail.provider', readText(context?.providerId));
  addFact('chat.errorPart.detail.model', readText(context?.modelId));
  addFact('chat.errorPart.detail.protocol', readText(context?.protocol));
  addFact('chat.errorPart.detail.requestUrl', readText(context?.requestUrl));
  addFact('chat.errorPart.detail.taskId', readText(context?.taskId));
  addFact('chat.errorPart.detail.finishReason', readText(context?.finishReason));

  return {
    facts,
    ...(message !== undefined ? { message } : {}),
    ...(responseBody !== undefined ? { responseBody } : {}),
  };
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}
