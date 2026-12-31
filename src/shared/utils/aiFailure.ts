import type {
  AiFailureInput,
  AiFailureReason,
  AiFailureSnapshot,
} from '@/shared/contracts/aiFailure';
import type { ModelPullFailure } from '@/shared/contracts/models';

import { type readProviderErrorDiagnostics, readProviderRejection } from './providerDiagnostics';

export type AiFailureFacts = {
  code?: string;
  context?: AiFailureInput['context'];
  finishReason?: string;
  message: string;
  name?: string;
  responseBody?: string;
  statusCode?: number;
  stage?: NonNullable<AiFailureSnapshot['context']>['stage'];
};

// Known provider values only: compatible gateways can return arbitrary finish-reason text.
const KNOWN_FINISH_REASONS = new Set([
  'stop',
  'length',
  'tool_calls',
  'function_call',
  'content_filter',
  // Pi retains Responses statuses, including the two known incomplete-reason combinations.
  'completed',
  'failed',
  'cancelled',
  'in_progress',
  'queued',
  'incomplete',
  'incomplete.max_output_tokens',
  'incomplete.content_filter',
  'end_turn',
  'max_tokens',
  'stop_sequence',
  'tool_use',
  'pause_turn',
  'refusal',
  'model_context_window_exceeded',
  'FINISH_REASON_UNSPECIFIED',
  'STOP',
  'MAX_TOKENS',
  'CONTINUATION',
  'SAFETY',
  'RECITATION',
  'LANGUAGE',
  'OTHER',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'MALFORMED_FUNCTION_CALL',
  'UNEXPECTED_TOOL_CALL',
  'TOO_MANY_TOOL_CALLS',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
  'IMAGE_OTHER',
  'NO_IMAGE',
]);

export function readKnownAiFinishReason(value: unknown): string | undefined {
  return typeof value === 'string' && KNOWN_FINISH_REASONS.has(value) ? value : undefined;
}

export const AI_FAILURE_CLASSIFICATION_SIGNALS = [
  'attachment_limit',
  'stage',
  'code',
  'finish_reason',
  'provider_code',
  'cloud_code',
  'status_code',
  'keyword',
  'rate_limit',
  'request_size',
  'error_name',
  'provider_param',
  'fallback_code',
  'unknown',
] as const;

export type AiFailureClassificationSignal = (typeof AI_FAILURE_CLASSIFICATION_SIGNALS)[number];

export type AiFailureClassification = {
  reason: AiFailureReason;
  signal: AiFailureClassificationSignal;
};

const AI_FAILURE_CLASSIFICATION_SIGNAL_SET: ReadonlySet<string> = new Set(
  AI_FAILURE_CLASSIFICATION_SIGNALS,
);

export function readAiFailureClassificationSignal(
  value: unknown,
): AiFailureClassificationSignal | undefined {
  return typeof value === 'string' && AI_FAILURE_CLASSIFICATION_SIGNAL_SET.has(value)
    ? (value as AiFailureClassificationSignal)
    : undefined;
}

const REQUEST_SIZE_CODES = {
  context_length_exceeded: 'context_length',
  input_too_long: 'context_length',
  payload_too_large: 'payload_too_large',
  request_too_large: 'payload_too_large',
} as const;

const RATE_LIMIT_CODES = {
  rate_limit: 'rate_limit',
  rate_limit_error: 'rate_limit',
  rate_limit_exceeded: 'rate_limit',
  rate_limited: 'rate_limit',
} as const;

const CODE_REASONS: Readonly<Partial<Record<string, AiFailureReason>>> = {
  ...REQUEST_SIZE_CODES,
  ...RATE_LIMIT_CODES,
  cloud_signed_out: 'auth',
  cloud_subscription_required: 'permission',
  entitlement_inactive: 'permission',
  cloud_activation_required: 'permission',
  cloud_account_disabled: 'permission',
  account_disabled: 'permission',
  cloud_reauth_required: 'auth',
  concurrency_limited: 'provider_unavailable',
  upstream_unavailable: 'provider_unavailable',
  cloud_service_unavailable: 'provider_unavailable',
  cloud_unavailable: 'provider_unavailable',
  cloud_not_entitled: 'permission',
  cloud_quota_exhausted: 'quota',
  cloud_amd_activation_required: 'permission',
  amd_activation_required: 'permission',
  amd_credential_invalid: 'permission',
  amd_access_denied: 'permission',
  auth_required: 'auth',
  session_expired: 'auth',
  reauth_required: 'auth',
  model_unavailable: 'model_not_found',
  quota_exhausted: 'quota',
  authentication_error: 'auth',
  billing_not_active: 'quota',
  content_filter: 'content_filter',
  content_policy_violation: 'content_filter',
  contentfilter: 'content_filter',
  duplicate_tool_call_id: 'tool_failed',
  eai_again: 'network',
  econnrefused: 'network',
  econnreset: 'stream_interrupted',
  enetdown: 'network',
  enetunreach: 'network',
  enotfound: 'network',
  etimedout: 'timeout',
  forbidden: 'permission',
  freeusagelimiterror: 'quota',
  gousagelimiterror: 'quota',
  host_error: 'internal',
  insufficient_balance: 'quota',
  insufficient_credit: 'quota',
  insufficient_quota: 'quota',
  insufficient_user_quota: 'quota',
  invalid_api_key: 'auth',
  invalid_grant: 'auth',
  invalid_json: 'parse',
  invalid_response: 'parse',
  mcp_error: 'mcp',
  missing_terminal_event: 'internal',
  model_not_found: 'model_not_found',
  model_not_supported: 'model_not_found',
  network_error: 'network',
  permission_denied: 'permission',
  provider_unavailable: 'provider_unavailable',
  subscription_sharing_usage_limit_exceeded: 'quota',
  subscription_sharing_workplace_individual_usage_limit_exceeded: 'quota',
  timeout: 'timeout',
  tool_call_limit_exceeded: 'tool_limit',
  tool_execution_error: 'tool_failed',
  tool_step_limit_exceeded: 'tool_limit',
  unsupported_approval: 'invalid_input',
  unsupported_input: 'invalid_input',
  unsupported_tool: 'invalid_input',
  unsupported_tools: 'invalid_input',
  unsupported_parameter: 'invalid_input',
  unsupported_value: 'invalid_input',
  usage_limit_reached: 'quota',
  usage_not_included: 'quota',
};

// Derived from CODE_REASONS so newly added cloud_*/amd_* codes are matched in plain-text errors too.
const CLOUD_ERROR_CODE_PATTERN = new RegExp(
  `\\b(?:${Object.keys(CODE_REASONS)
    .filter((key) => key.startsWith('cloud_') || key.startsWith('amd_'))
    .sort((a, b) => b.length - a.length)
    .map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})\\b`,
);

// These provider/transport codes fill an unknown cause without replacing the existing
// status and message policy (for example, TLS or timeout evidence in a no_response error).
const FALLBACK_CODE_REASONS: Readonly<Partial<Record<string, AiFailureReason>>> = {
  api_error: 'provider_unavailable',
  no_response: 'network',
  overloaded_error: 'provider_unavailable',
  permission_error: 'permission',
  server_error: 'provider_unavailable',
  stream_disconnected: 'network',
  stream_idle_timeout: 'timeout',
};

const REFINABLE_PROVIDER_CODES = new Set(['permission_denied', ...Object.keys(RATE_LIMIT_CODES)]);

function includesAny(text: string, values: readonly string[]): boolean {
  return values.some((value) => text.includes(value));
}

function reasonForCode(reasons: typeof CODE_REASONS, code?: string) {
  return code && Object.hasOwn(reasons, code) ? reasons[code] : undefined;
}

function providerCodeReason(
  provider: ReturnType<typeof readProviderErrorDiagnostics>,
  reasons: typeof CODE_REASONS,
  skip?: ReadonlySet<string>,
) {
  for (const value of [provider.providerCode, provider.providerType]) {
    const key = value?.toLowerCase();
    if (!key || key === 'forbidden' || skip?.has(key)) continue;
    const reason = reasonForCode(reasons, key);
    if (reason) return reason;
  }
  return undefined;
}

/** Prefer a specific protocol code over a generic wrapper at any point in the cause chain. */
export function selectAiProviderCode(codes: readonly (string | undefined)[]): string | undefined {
  return (
    codes.find((providerCode) =>
      providerCodeReason({ providerCode }, CODE_REASONS, REFINABLE_PROVIDER_CODES),
    ) ?? codes.find(Boolean)
  );
}

const ATTACHMENT_LIMIT_CODE = /\b(?:image|attachment|file)_too_large\b/iu;
const ATTACHMENT_LIMIT_MESSAGE =
  /\b(?:image|attachment|file) (?:is )?too large\b|\b(?:image|attachment|file) size exceeds\b|\b(?:image|attachment|file) exceeds[^\n]{0,80}\b(?:bytes?|[kmgt]i?b)\b/iu;
const RATE_LIMIT_MESSAGE =
  /\brate[ _-]limit|too many requests|^throttling error:|too many tokens per (?:minute|second)\b/im;

function readRejectionStatus(text: string) {
  const status =
    /\b(?:status(?: code)?|http|api error)\D{0,12}([1-5]\d{2})\b/iu.exec(text)?.[1] ??
    /(?:^|\n)\s*([1-5]\d{2})(?=\s|:|$)/u.exec(text)?.[1];
  return status ? Number(status) : undefined;
}

/** Interpret only the provider's rejection. Keep request echoes and metadata out of policy. */
export function readAiRequestRejection(input: AiFailureFacts) {
  const { code, message } = input;
  const responseBody = input.context?.responseBody ?? input.responseBody;
  const { provider, text } = readProviderRejection(
    message,
    responseBody,
    input.context?.providerError,
  );
  const codes = [code, provider.providerCode, provider.providerType];
  const statusCode = input.context?.statusCode ?? input.statusCode ?? readRejectionStatus(text);
  return {
    provider,
    text,
    statusCode,
    isOversizedAttachment:
      codes.some((value) => value && ATTACHMENT_LIMIT_CODE.test(value)) ||
      ATTACHMENT_LIMIT_CODE.test(text) ||
      ATTACHMENT_LIMIT_MESSAGE.test(text),
    isRateLimit:
      statusCode === 429 ||
      codes.some(
        (value) =>
          value === '429' || (value && Object.hasOwn(RATE_LIMIT_CODES, value.trim().toLowerCase())),
      ) ||
      RATE_LIMIT_MESSAGE.test(text),
  };
}

export function isOversizedAiAttachment(facts: AiFailureFacts): boolean {
  return readAiRequestRejection(facts).isOversizedAttachment;
}

export function readAiRequestSizeCode(
  code: string,
  provider: ReturnType<typeof readProviderErrorDiagnostics>,
) {
  return (
    reasonForCode(REQUEST_SIZE_CODES, code.trim().toLowerCase()) ??
    providerCodeReason(provider, REQUEST_SIZE_CODES)
  );
}

/** Direct size signals shared by classification and runtime recovery. */
export function readAiRequestSizeMessage(
  message: string,
  statusCode?: number,
  parameter?: string,
): 'context_length' | 'payload_too_large' | undefined {
  const text = message.toLowerCase();
  if (
    statusCode === 413 ||
    /\b(?:payload|request)_too_large\b/u.test(text) ||
    /\b(?:entity|body|payload) too large\b/u.test(text) ||
    /\b(?:request|payload|body)\b[^\n]{0,60}\bexceeds?\b[^\n]{0,60}\b\d[\d,.]*\s*(?:bytes?|[kmgt]i?b)\b/u.test(
      text,
    )
  ) {
    return 'payload_too_large';
  }
  if (
    includesAny(text, [
      'context_length_exceeded',
      'too many tokens',
      'maximum context length',
      'context window exceeded',
      'exceeds the context window',
    ]) ||
    /\bis longer than (?:the )?model'?s context length\b/u.test(text)
  ) {
    return 'context_length';
  }
  if (/\b(?:payload|request) too large\b/u.test(text)) {
    return 'payload_too_large';
  }
  const hasNonContextParameter =
    parameter !== undefined &&
    parameter !== 'messages' &&
    parameter !== 'input' &&
    parameter !== 'contents';
  if (
    !hasNonContextParameter &&
    (/\bprompt\s+(?:is\s+)?too long\b/u.test(text) ||
      /\buser\s+input\s+(?:is\s+)?too long\b/u.test(text) ||
      /\binput\s+is\s+too long\b/u.test(text) ||
      /(?:^|[\n:(["',;]\s*)input\s+too long\b/u.test(text))
  ) {
    return 'context_length';
  }
  return undefined;
}

/** Select the existing provider rejection copy for otherwise unclassified snapshots. */
export function isAiProviderRequestRejected({
  reasonCode,
  source,
  context,
  code,
}: {
  reasonCode?: unknown;
  source?: unknown;
  context?: unknown;
  code?: string;
}): boolean {
  if (
    reasonCode !== 'unknown' ||
    !source ||
    typeof source !== 'object' ||
    !('layer' in source) ||
    source.layer !== 'provider'
  )
    return false;
  const sourceCode =
    'code' in source && typeof source.code === 'string' ? source.code.toLowerCase() : undefined;
  const statusCode =
    context && typeof context === 'object' && 'statusCode' in context
      ? context.statusCode
      : undefined;
  return (
    (sourceCode ?? code?.toLowerCase()) === 'upstream_bad_request' ||
    statusCode === 400 ||
    (statusCode === undefined && sourceCode === 'invalid_request_error')
  );
}

function isUnavailableCatalogEndpoint(status: number | undefined): boolean {
  return status === 404 || status === 405 || status === 501;
}

/** Discovery addresses a catalog, so a missing route does not imply a missing model. */
export function createModelPullFailure(input: AiFailureInput): ModelPullFailure {
  const reasonCode = classifyAiFailureReason(input, 'catalog');
  const status = input.context?.statusCode;
  if (isUnavailableCatalogEndpoint(status)) return { reasonCode, catalogIssue: 'endpoint' };
  if (status !== undefined && status >= 500) return { reasonCode, catalogIssue: 'server' };
  return { reasonCode };
}

/**
 * Stable product classification derived from allowlisted failure facts, plus the
 * closed rule signal that produced it for privacy-safe diagnostic tracing.
 * Specific source codes win; generic `forbidden`, `permission_denied`, and
 * rate-limit codes still yield to more precise region, authentication, model,
 * or quota evidence in the payload.
 */
export function classifyAiFailure(
  input: AiFailureFacts,
  target: 'model' | 'catalog' = 'model',
): AiFailureClassification {
  const facts = input.context ? { ...input, ...input.context } : input;
  const rejection = readAiRequestRejection(facts);
  if (rejection.isOversizedAttachment)
    return { reason: 'payload_too_large', signal: 'attachment_limit' };
  const code = facts.code?.trim().toLowerCase();
  if (facts.stage === 'download')
    return { reason: code === 'invalid_response' ? 'parse' : 'network', signal: 'stage' };
  if (facts.stage === 'poll' && facts.statusCode === 404)
    return { reason: 'unknown', signal: 'stage' };
  const codeReason = reasonForCode(CODE_REASONS, code);
  if (code && codeReason && code !== 'forbidden' && !REFINABLE_PROVIDER_CODES.has(code)) {
    return { reason: codeReason, signal: 'code' };
  }

  const finishReason = facts.finishReason?.trim().toLowerCase();
  if (
    finishReason &&
    [
      'content-filter',
      'content_filter',
      'safety',
      'recitation',
      'blocklist',
      'prohibited_content',
      'spii',
      'image_safety',
      'image_prohibited_content',
      'image_recitation',
    ].includes(finishReason)
  ) {
    return { reason: 'content_filter', signal: 'finish_reason' };
  }

  const { provider, statusCode: resolvedStatusCode } = rejection;
  const providerReason = providerCodeReason(provider, CODE_REASONS, REFINABLE_PROVIDER_CODES);
  if (providerReason) return { reason: providerReason, signal: 'provider_code' };
  const text = [facts.name, rejection.text, provider.providerCode, provider.providerType]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  const cloudCode = CLOUD_ERROR_CODE_PATTERN.exec(text)?.[0];
  if (cloudCode && CODE_REASONS[cloudCode]) {
    return { reason: CODE_REASONS[cloudCode], signal: 'cloud_code' };
  }

  if (
    includesAny(text, [
      'unsupported_country',
      'country, region',
      'country/region',
      'region not supported',
      'not available in your region',
      'not available in your country',
      'not available in your location',
      'not available in your territory',
    ])
  ) {
    return { reason: 'region', signal: 'keyword' };
  }

  if (
    resolvedStatusCode === 401 ||
    includesAny(text, [
      'invalid_api_key',
      'authentication',
      'unauthorized',
      'requires an api key',
      'no api key',
      'api key is missing',
      'api key was not provided',
      'incorrect api key',
    ])
  ) {
    return { reason: 'auth', signal: resolvedStatusCode === 401 ? 'status_code' : 'keyword' };
  }
  if (target === 'catalog' && isUnavailableCatalogEndpoint(facts.statusCode))
    return { reason: 'provider_unavailable', signal: 'status_code' };
  if (
    resolvedStatusCode === 404 ||
    includesAny(text, [
      'model_not_found',
      'model_not_supported',
      'model not found',
      'model does not exist',
      'requested model is not supported',
    ]) ||
    (text.includes('model with id') && text.includes('not found'))
  ) {
    return {
      reason: 'model_not_found',
      signal: resolvedStatusCode === 404 ? 'status_code' : 'keyword',
    };
  }
  if (
    resolvedStatusCode === 402 ||
    includesAny(text, [
      'quota',
      'insufficient_balance',
      'insufficient balance',
      'insufficient_credit',
      'insufficient credit',
      'credit balance',
      'billing',
      'payment',
      '额度不足',
      '余额不足',
      '剩余额度',
    ])
  ) {
    return { reason: 'quota', signal: resolvedStatusCode === 402 ? 'status_code' : 'keyword' };
  }
  if (resolvedStatusCode === 403 || includesAny(text, ['forbidden', 'access denied'])) {
    return {
      reason: 'permission',
      signal: resolvedStatusCode === 403 ? 'status_code' : 'keyword',
    };
  }
  if (
    (resolvedStatusCode === undefined || resolvedStatusCode === 429 || resolvedStatusCode >= 500) &&
    includesAny(rejection.text.toLowerCase(), [
      'concurrency_limited',
      'concurrency limit',
      'concurrent requests limit',
      'channel capacity exceeded',
      'shared capacity exceeded',
      'channel is busy',
      'service is too busy',
      'too many concurrent requests',
    ])
  ) {
    return { reason: 'provider_unavailable', signal: 'keyword' };
  }
  if (rejection.isRateLimit) {
    return { reason: 'rate_limit', signal: 'rate_limit' };
  }
  if (resolvedStatusCode === 408 || resolvedStatusCode === 504) {
    return { reason: 'timeout', signal: 'status_code' };
  }
  const sizeError = readAiRequestSizeMessage(text, resolvedStatusCode, provider.parameter);
  if (sizeError) return { reason: sizeError, signal: 'request_size' };
  // A window mention can explain the failure without proving that a smaller request will fit.
  if (text.includes('context window')) return { reason: 'context_length', signal: 'keyword' };
  const isServerStatus =
    resolvedStatusCode === 529 || (resolvedStatusCode !== undefined && resolvedStatusCode >= 500);
  if (isServerStatus || includesAny(text, ['overloaded', 'overload'])) {
    return {
      reason: 'provider_unavailable',
      signal: isServerStatus ? 'status_code' : 'keyword',
    };
  }
  if (
    includesAny(text, [
      'mcp server',
      'mcp connection',
      'mcp error',
      'mcp timeout',
      'mcp transport',
      'mcp client',
      '[mcp]',
      'mcp_',
    ]) ||
    text.startsWith('mcp:')
  ) {
    return { reason: 'mcp', signal: 'keyword' };
  }
  if (
    includesAny(text, [
      'econnreset',
      'connection reset',
      'stream interrupted',
      'stream closed',
      'stream aborted',
      'stream ended unexpectedly',
      'premature close',
    ])
  ) {
    return { reason: 'stream_interrupted', signal: 'keyword' };
  }
  if (
    includesAny(text, [
      'proxy',
      'socks',
      'certificate',
      'self-signed',
      'unable_to_verify_leaf_signature',
    ])
  ) {
    return { reason: 'proxy_tls', signal: 'keyword' };
  }
  if (
    includesAny(text, [
      'econnrefused',
      'etimedout',
      'network',
      'fetch failed',
      'failed to fetch',
      'enotfound',
      'connection failed',
      'connection error',
    ])
  ) {
    return { reason: 'network', signal: 'keyword' };
  }
  if (text.includes('timeout') || text.includes('timed out')) {
    return { reason: 'timeout', signal: 'keyword' };
  }
  const isParseErrorName =
    facts.name === 'AI_TypeValidationError' ||
    facts.name === 'AI_JSONParseError' ||
    facts.name === 'AI_NoResponseBodyError';
  if (
    isParseErrorName ||
    includesAny(text, [
      'unexpected token',
      'invalid response',
      'parse error',
      'failed to parse',
      'json parse',
      'invalid json',
      'malformed json',
    ])
  ) {
    return { reason: 'parse', signal: isParseErrorName ? 'error_name' : 'keyword' };
  }
  if (provider.parameter && (resolvedStatusCode === 400 || resolvedStatusCode === 422)) {
    return { reason: 'invalid_input', signal: 'provider_param' };
  }
  const fallbackReason =
    reasonForCode(FALLBACK_CODE_REASONS, code) ??
    (code && code !== 'forbidden' ? reasonForCode(CODE_REASONS, code) : undefined) ??
    providerCodeReason(provider, CODE_REASONS) ??
    providerCodeReason(provider, FALLBACK_CODE_REASONS);
  return fallbackReason
    ? { reason: fallbackReason, signal: 'fallback_code' }
    : { reason: 'unknown', signal: 'unknown' };
}

export function classifyAiFailureReason(
  input: AiFailureFacts,
  target: 'model' | 'catalog' = 'model',
): AiFailureReason {
  return classifyAiFailure(input, target).reason;
}
