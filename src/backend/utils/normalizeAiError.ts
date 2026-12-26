import { type AiFailureInput, AiRequestStageSchema } from '@/shared/contracts/aiFailure';
import {
  ProviderAccountError,
  readProviderAccountErrorDiagnostic,
} from '@/shared/contracts/providerAccounts';
import { selectAiProviderCode } from '@/shared/utils/aiFailure';
import {
  diagnosticProviderCode,
  readProviderErrorDiagnostics,
} from '@/shared/utils/providerDiagnostics';

import { getErrorChain } from './errorChain';

const DEFAULT_EXECUTION_ERROR_MESSAGE = 'The model provider call failed.';
const MAX_EXECUTION_ERROR_MESSAGE_CHARS = 4_000;
const REDACTED_SECRET = '[REDACTED]';
const RETRYABLE_PROVIDER_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'ETIMEDOUT',
]);

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  return typeof error === 'object' && error !== null
    ? (error as Record<string, unknown>)
    : undefined;
}

export function sanitizeErrorText(
  value: string,
  secrets: readonly string[],
  maxChars: number,
): string {
  const stackStart = value.search(/\n\s+at\s+/);
  let text = (stackStart >= 0 ? value.slice(0, stackStart) : value).trim();

  text = text.replace(
    /https?:\/\/[^\s"'<>\\]+/gi,
    (url) => stripUrlCredentials(url) ?? REDACTED_SECRET,
  );

  for (const secret of [...new Set(secrets)].sort((left, right) => right.length - left.length)) {
    if (secret) {
      text = text.replaceAll(secret, REDACTED_SECRET);
      try {
        text = text.replaceAll(encodeURIComponent(secret), REDACTED_SECRET);
      } catch {
        // The literal value was already redacted.
      }
    }
  }
  text = text
    .replace(/(bearer\s+)[a-z0-9._~+/=-]+/gi, `$1${REDACTED_SECRET}`)
    .replace(
      /(["']?(?:api[_-]?key|authorization|cookie|password|secret|access[_-]?token|refresh[_-]?token)["']?\s*[:=]\s*["']?)[^"',\s}]+/gi,
      `$1${REDACTED_SECRET}`,
    );

  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

function stripUrlCredentials(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin + parsed.pathname;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function sanitizeDiagnosticUrl(value: unknown, secrets: readonly string[]): string | undefined {
  const url = typeof value === 'string' ? stripUrlCredentials(value.trim()) : undefined;
  return url ? sanitizeErrorText(url, secrets, 512) || undefined : undefined;
}

function readErrorStatus(record: Record<string, unknown> | undefined): number | undefined {
  const value = record?.statusCode ?? record?.status;
  const status =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  return Number.isSafeInteger(status) && status >= 100 && status <= 599 ? status : undefined;
}

/**
 * Carry only missing protocol facts across an error boundary. A nested error may
 * contain a request, credentials or arbitrary text, so never serialize it directly.
 */
export function readAiErrorMetadata(error: unknown, secrets: readonly string[] = []) {
  let statusCode: number | undefined;
  const codes: (string | undefined)[] = [];
  const types: (string | undefined)[] = [];
  let fallbackCode: string | undefined;
  let param: string | undefined;
  const outer = errorRecord(error);
  const directStatus = readErrorStatus(outer);
  for (const record of getErrorChain(error)) {
    const nested = record !== outer;
    const context = errorRecord(record.context);
    const account = readProviderAccountErrorDiagnostic(record);
    statusCode ??= readErrorStatus(record) ?? readErrorStatus(context) ?? account?.statusCode;
    const body = record.responseBody ?? context?.responseBody;
    const provider = readProviderErrorDiagnostics(
      record.data ?? (record.name === 'CloudGatewayRequestError' ? record.body : undefined),
      undefined,
      context?.providerError,
    );
    codes.push(provider.providerCode);
    types.push(provider.providerType);
    param ??= provider.parameter;
    if (body !== undefined) {
      const response = readProviderErrorDiagnostics(body);
      codes.push(response.providerCode);
      types.push(response.providerType);
      param ??= response.parameter;
    }
    if (record instanceof ProviderAccountError) {
      // A rejected refresh grant is a confirmed protocol error even on HTTP 400.
      if (account?.detail === 'oauth_invalid_grant') codes.push('invalid_grant');
      else if (account?.detail === 'http_timeout') fallbackCode ??= 'timeout';
      else if (record.reason === 'network') fallbackCode ??= 'network_error';
      else if (record.reason === 'authorization' && statusCode === undefined)
        fallbackCode ??= 'authentication_error';
      else if (account?.detail === 'model_not_in_catalog') fallbackCode ??= 'model_not_found';
      else if (account?.detail === 'model_not_in_account') fallbackCode ??= 'permission_denied';
    }
    if (nested) {
      codes.push(diagnosticProviderCode(record.code));
      if (record.name === 'TimeoutError') fallbackCode ??= 'timeout';
      if (
        record.name === 'AI_TypeValidationError' ||
        record.name === 'AI_JSONParseError' ||
        record.name === 'AI_NoResponseBodyError'
      )
        fallbackCode ??= 'invalid_response';
      if (
        record instanceof TypeError &&
        /^(network request failed|failed to fetch|fetch failed)$/i.test(record.message)
      )
        fallbackCode ??= 'network_error';
    }
  }
  const code = selectAiProviderCode([...codes, fallbackCode]);
  const type = selectAiProviderCode(types);
  const safeCode = code && diagnosticProviderCode(sanitizeErrorText(code, secrets, 80));
  const safeType = type && diagnosticProviderCode(sanitizeErrorText(type, secrets, 80));
  const data = {
    ...(safeCode && { code: safeCode }),
    ...(safeType && { type: safeType }),
    ...(param && { param }),
  };
  const missingStatus = directStatus === undefined ? statusCode : undefined;
  const hasData = Object.keys(data).length > 0;
  if (missingStatus === undefined && !hasData) return undefined;
  return {
    ...(missingStatus !== undefined && { statusCode: missingStatus }),
    ...(hasData && { data }),
  };
}

function isRetryableProviderFailure(
  code: string,
  message: string,
  statusCode: number | undefined,
): boolean {
  const embeddedStatus = message.match(
    /\b(?:status(?: code)?|http|api error)\D{0,12}([1-5]\d{2})\b/iu,
  )?.[1];
  const leadingStatus = message.match(/^\s*([1-5]\d{2})(?=\s|:|$)/u)?.[1];
  const resolvedStatusCode = statusCode ?? Number(embeddedStatus ?? leadingStatus ?? Number.NaN);
  if (
    resolvedStatusCode === 408 ||
    resolvedStatusCode === 409 ||
    resolvedStatusCode === 425 ||
    resolvedStatusCode === 429 ||
    resolvedStatusCode >= 500
  ) {
    return true;
  }
  if (RETRYABLE_PROVIDER_ERROR_CODES.has(code.toUpperCase())) return true;

  return /(?:connection (?:error|failed|reset)|fetch failed|network request failed|premature close|stream (?:closed|ended unexpectedly)|timed? out)/iu.test(
    message,
  );
}

type FailureModel = { providerId: string; modelId: string; protocol?: string; stage?: 'submit' };

/** Derive retryability from the direct attempt before adding any diagnostic context. */
export function normalizeAiErrorSource(
  error: unknown,
  secrets: readonly string[] = [],
  model?: FailureModel,
  redact?: (value: string) => string,
): AiFailureInput {
  const record = errorRecord(error);
  const rawMessage =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : typeof record?.message === 'string'
          ? record.message
          : '';
  const safeText = (text: string) =>
    sanitizeErrorText(redact ? redact(text) : text, secrets, MAX_EXECUTION_ERROR_MESSAGE_CHARS);
  const message = safeText(rawMessage);
  const providerError = errorRecord(errorRecord(record?.data)?.error);
  const codeValue = typeof record?.code === 'string' ? record.code : providerError?.code;
  const code =
    typeof codeValue === 'string'
      ? sanitizeErrorText(codeValue, secrets, 128) || 'runtime_error'
      : 'runtime_error';
  const name =
    typeof record?.name === 'string' ? sanitizeErrorText(record.name, secrets, 256) : undefined;
  const statusCode = readErrorStatus(record);
  const finishReason =
    typeof record?.finishReason === 'string'
      ? sanitizeErrorText(record.finishReason, secrets, 256)
      : undefined;
  const responseBody =
    typeof record?.responseBody === 'string' ? safeText(record.responseBody) : undefined;
  const requestUrl = sanitizeDiagnosticUrl(record?.url, secrets);
  const rawProtocol = record?.protocol ?? model?.protocol;
  const stage = AiRequestStageSchema.safeParse(record?.stage).data ?? model?.stage;
  const taskId =
    typeof record?.taskId === 'string'
      ? sanitizeErrorText(record.taskId, secrets, 256) || undefined
      : undefined;
  const protocol =
    typeof rawProtocol === 'string'
      ? sanitizeErrorText(rawProtocol, secrets, 128) || undefined
      : undefined;
  const explicitRetryable =
    typeof record?.isRetryable === 'boolean'
      ? record.isRetryable
      : typeof record?.retryable === 'boolean'
        ? record.retryable
        : undefined;
  const retryable =
    stage === 'download' || stage === 'poll'
      ? false
      : (explicitRetryable ?? isRetryableProviderFailure(code, message, statusCode));

  return {
    code,
    message: message || DEFAULT_EXECUTION_ERROR_MESSAGE,
    retryable,
    origin: 'provider',
    ...(name ? { name } : {}),
    ...(model ||
    statusCode !== undefined ||
    finishReason ||
    responseBody ||
    requestUrl ||
    protocol ||
    stage ||
    taskId
      ? {
          context: {
            ...(statusCode !== undefined ? { statusCode } : {}),
            ...(model ? { providerId: model.providerId, modelId: model.modelId } : {}),
            ...(finishReason ? { finishReason } : {}),
            ...(responseBody ? { responseBody } : {}),
            ...(requestUrl ? { requestUrl } : {}),
            ...(protocol ? { protocol } : {}),
            ...(stage ? { stage } : {}),
            ...(taskId ? { taskId } : {}),
          },
        }
      : {}),
  };
}

/** Project the source and any wrapped diagnostics once the request has terminated. */
export function normalizeAiError(
  error: unknown,
  secrets: readonly string[] = [],
  model?: FailureModel,
): AiFailureInput {
  const source = normalizeAiErrorSource(error, secrets, model);
  const metadata = readAiErrorMetadata(error, secrets);
  if (!metadata) return source;
  const { data, statusCode } = metadata;
  const body = readProviderErrorDiagnostics(source.context?.responseBody, source.message);
  const providerError =
    data &&
    ((data.code && data.code !== body.providerCode && data.code !== source.code) ||
      (data.type && data.type !== body.providerType) ||
      (data.param && data.param !== body.parameter))
      ? data
      : undefined;
  if (statusCode === undefined && !providerError) return source;
  return {
    ...source,
    context: {
      ...source.context,
      ...(statusCode !== undefined && { statusCode }),
      ...(providerError && { providerError }),
    },
  };
}
