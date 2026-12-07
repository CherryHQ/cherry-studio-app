import { readProviderErrorDiagnostics } from '@/shared/utils/providerDiagnostics';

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
  labelKey: string;
  value: string | number;
};

export type AiFailureDetail = {
  facts: readonly AiFailureFact[];
  message?: string;
  responseBody?: string;
};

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
  const provider =
    layer === 'provider' ? readProviderErrorDiagnostics(responseBody, message) : undefined;
  const providerCode = provider?.providerCode;
  const displaySourceCode =
    provider && (sourceCode === undefined || PLACEHOLDER_SOURCE_CODES.has(sourceCode))
      ? (providerCode ?? provider.providerType ?? sourceCode)
      : sourceCode;

  const facts: AiFailureFact[] = [];
  const addFact = (labelKey: string, value: string | number | undefined) => {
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
  addFact('chat.errorPart.detail.status', readInteger(context?.statusCode));
  addFact('chat.errorPart.detail.provider', readText(context?.providerId));
  addFact('chat.errorPart.detail.model', readText(context?.modelId));
  addFact('chat.errorPart.detail.protocol', readText(context?.protocol));
  addFact('chat.errorPart.detail.requestUrl', readText(context?.requestUrl));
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
