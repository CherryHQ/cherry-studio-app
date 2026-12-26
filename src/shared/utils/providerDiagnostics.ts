import { diagnosticErrorCode, MAX_DIAGNOSTIC_NUMERIC_CODE } from './diagnosticIdentifier';

// Only public protocol parameters may leave the device. Nested/custom keys can be user data.
const REQUEST_PARAMETERS = new Set([
  'model',
  'messages',
  'input',
  'contents',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
  'max_tokens',
  'max_completion_tokens',
  'max_output_tokens',
  'maxOutputTokens',
  'temperature',
  'top_p',
  'top_k',
  'stop',
  'stream',
  'stream_options',
  'store',
  'response_format',
  'reasoning_effort',
  'reasoning',
  'include',
  'text',
  'truncation',
  'service_tier',
  'thinking',
  'strict',
  'frequency_penalty',
  'presence_penalty',
  'seed',
]);

const RESPONSES_REQUEST_PREFIX = 'gen_ai.request.';
const RESPONSES_REQUEST_ENUMS = new Map<string, readonly string[]>([
  ['reasoning.effort', ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']],
  ['reasoning.summary', ['auto', 'concise', 'detailed']],
  ['text.verbosity', ['low', 'medium', 'high']],
  ['text.format.type', ['text', 'json_object', 'json_schema']],
  ['truncation', ['auto', 'disabled']],
  ['service_tier', ['auto', 'default', 'flex', 'scale', 'priority']],
]);
const RESPONSES_INCLUDES = [
  'reasoning.encrypted_content',
  'file_search_call.results',
  'web_search_call.results',
  'web_search_call.action.sources',
  'message.input_image.image_url',
  'message.output_text.logprobs',
  'computer_call_output.output.image_url',
  'code_interpreter_call.outputs',
];

export const RESPONSES_REQUEST_OPTION_ATTRIBUTES = new Set(
  ['include', ...RESPONSES_REQUEST_ENUMS.keys()].map((field) => RESPONSES_REQUEST_PREFIX + field),
);

const MESSAGE_ROLES = new Set([
  'system',
  'developer',
  'user',
  'assistant',
  'tool',
  'model',
  'function',
]);

/** Keep at most the first and last four roles, as in Desktop's request shape. */
export function summarizeMessageRoles(messages: unknown): string | undefined {
  if (!Array.isArray(messages) || !messages.length) return undefined;
  const role = (message: unknown) => {
    const value = record(message)?.role;
    return typeof value === 'string' && MESSAGE_ROLES.has(value) ? value : 'other';
  };
  const roles =
    messages.length <= 8
      ? messages.map(role)
      : [...messages.slice(0, 4).map(role), 'omitted', ...messages.slice(-4).map(role)];
  return roles.join('|');
}

export function diagnosticMessageRoles(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 90) return undefined;
  const roles = value.split('|');
  return roles.length <= 9 &&
    roles.every((role) => MESSAGE_ROLES.has(role) || role === 'other' || role === 'omitted')
    ? value
    : undefined;
}

export function diagnosticProviderCode(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && Math.abs(value) <= MAX_DIAGNOSTIC_NUMERIC_CODE
      ? String(value)
      : undefined;
  }
  if (typeof value !== 'string' || !/^[\w.-]{1,80}$/.test(value)) return undefined;
  if (/^-?\d+$/.test(value)) {
    return /^(?:0|-?[1-9]\d{0,7})$/.test(value) ? value : undefined;
  }
  return diagnosticErrorCode(value);
}

export function diagnosticRequestParameter(value: unknown): string | undefined {
  return typeof value === 'string' && REQUEST_PARAMETERS.has(value) ? value : undefined;
}

function summarizeResponsesIncludes(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const requested = new Set(value);
  // Keep the encrypted reasoning flag first and fit within the trace identifier limit.
  return (
    RESPONSES_INCLUDES.filter((item) => requested.has(item))
      .slice(0, 4)
      .join('|') || undefined
  );
}

export function diagnosticResponsesRequestOption(key: string, value: unknown): string | undefined {
  if (typeof value !== 'string' || !RESPONSES_REQUEST_OPTION_ATTRIBUTES.has(key)) return undefined;
  const field = key.slice(RESPONSES_REQUEST_PREFIX.length);
  if (field === 'include') return summarizeResponsesIncludes(value.split('|'));
  return RESPONSES_REQUEST_ENUMS.get(field)?.includes(value) ? value : undefined;
}

/** Project the final request without copying user-authored values from any payload object. */
export function summarizeResponsesRequestParameters(payload: unknown) {
  const body = record(payload);
  const maxTokens = body?.max_output_tokens;
  const attributes: Record<string, string | number | undefined> = {
    'gen_ai.request.include': summarizeResponsesIncludes(body?.include),
    'gen_ai.request.max_tokens':
      typeof maxTokens === 'number' && Number.isSafeInteger(maxTokens) && maxTokens >= 0
        ? maxTokens
        : undefined,
  };
  for (const field of RESPONSES_REQUEST_ENUMS.keys()) {
    const key = RESPONSES_REQUEST_PREFIX + field;
    const value = field
      .split('.')
      .reduce<unknown>((parent, segment) => record(parent)?.[segment], body);
    attributes[key] = diagnosticResponsesRequestOption(key, value);
  }
  return attributes;
}

export function diagnosticGatewayRequestId(value: unknown): string | undefined {
  // Cloud generates 16 random bytes and writes their lowercase hex encoding to X-Request-ID.
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

export function readGatewayRequestId(headers: Headers): string | undefined {
  // A proxied response can append the upstream's header after the gateway's own ID.
  return diagnosticGatewayRequestId(headers.get('x-request-id')?.split(',', 1)[0]?.trim());
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function rejectedParameter(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined;
  const match =
    /^(?:[\w.-]{1,64}(?:\s+[\w.-]{1,32}){0,3}\s+API error\s*\((?:400|422)\):\s+)?(?:(?:400|422):?\s+)?(?:unsupported|unrecognized|unknown|invalid) (?:parameter|argument):?\s+['"`]([a-z_]+)['"`]/i.exec(
      message.trimStart(),
    );
  return diagnosticRequestParameter(match?.[1]);
}

function envelopeRecord(value: unknown): Record<string, unknown> | undefined {
  return Array.isArray(value) && value.length === 1 ? record(value[0]) : record(value);
}

function parseJsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string') return envelopeRecord(value);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 16_384) return undefined;
  let json = trimmed;
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    const wrapped = /^(?:got status:\s*[\w .-]{1,64}\.|400|422|429:?)\s+([[{][\s\S]*)$/i.exec(
      trimmed,
    );
    if (!wrapped?.[1]) return undefined;
    json = wrapped[1];
  }
  try {
    return envelopeRecord(JSON.parse(json));
  } catch {
    return undefined;
  }
}

function providerErrorEnvelope(
  responseBody: unknown,
  message?: unknown,
): {
  root?: Record<string, unknown>;
  nestedError?: Record<string, unknown>;
  error?: Record<string, unknown>;
} {
  const root = parseJsonRecord(responseBody) ?? parseJsonRecord(message);
  const detail = record(root?.detail);
  const nestedError = record(root?.error) ?? record(detail?.error);
  const error = nestedError ?? detail ?? root;
  return { root, nestedError, error };
}

/** In-memory provider message extraction for runtime fallback decisions; never export as telemetry. */
export function readProviderErrorMessage(
  responseBody: unknown,
  message?: unknown,
): string | undefined {
  const { error } = providerErrorEnvelope(responseBody, message);
  if (typeof error?.message === 'string') return error.message;
  if (typeof message === 'string') return message;
  return typeof responseBody === 'string' ? responseBody : undefined;
}

// SDKs may prefix a serialized error with a status. Keep that status even if the JSON was truncated.
const JSON_STATUS_PREFIX =
  /^(?:(?:[\w.-]+\s+){1,4}API error\s*\([1-5]\d{2}\)|(?:HTTP\s+)?[1-5]\d{2}):?\s*(?=[[{])/i;

function rejectionField(value = '') {
  const trimmed = value.trimStart();
  const prefix = JSON_STATUS_PREFIX.exec(trimmed)?.[0] ?? '';
  const { root, error } = providerErrorEnvelope(trimmed.slice(prefix.length));
  if (root) {
    const reason = [error?.message, root.error, root.detail, root.message].find(
      (field) => typeof field === 'string',
    );
    return { root, text: [prefix.trim(), reason].filter(Boolean).join('\n') };
  }
  // Ignore serialized request echoes but keep plain [REDACTED] text.
  const serialized = value.includes('{') || (value.includes('[') && value.includes('"'));
  return { root, text: serialized ? prefix.trim() : value };
}

/** The failure message and response can each carry provider evidence. Never export rejection text as telemetry. */
export function readProviderRejection(
  message: string,
  responseBody?: string,
  providerError?: unknown,
) {
  const primary = rejectionField(message);
  const body = rejectionField(responseBody);
  const text = [...new Set([primary.text, body.text].filter(Boolean))].join('\n');
  const provider = readProviderErrorDiagnostics(
    body.root ?? body.text,
    primary.root ?? primary.text,
    providerError,
  );
  return { text, provider };
}

/** Both the saved failure and the live request expose the SDK's bounded provider response. */
export function readProviderErrorDiagnostics(
  responseBody: unknown,
  message?: unknown,
  providerError?: unknown,
): {
  providerCode?: string;
  providerType?: string;
  parameter?: string;
} {
  const { root, nestedError, error } = providerErrorEnvelope(responseBody, message);
  const supplemental = record(providerError);
  const providerCode =
    diagnosticProviderCode(supplemental?.code) ??
    diagnosticProviderCode(error?.code) ??
    diagnosticProviderCode(error?.err_code) ??
    diagnosticProviderCode(root?.err_code);
  const providerType =
    diagnosticProviderCode(supplemental?.type) ??
    diagnosticProviderCode(
      error?.type ??
        (nestedError && typeof nestedError.status === 'string' ? nestedError.status : undefined),
    );
  // Report the public root of a path such as messages[3].content, never its arbitrary suffix.
  const parameter =
    diagnosticRequestParameter(supplemental?.param) ??
    (typeof error?.param === 'string'
      ? diagnosticRequestParameter(error.param.match(/^\w+(?=\.|\[|$)/)?.[0])
      : undefined) ??
    rejectedParameter(error?.message) ??
    rejectedParameter(message) ??
    rejectedParameter(responseBody);
  return {
    ...(providerCode && { providerCode }),
    ...(providerType && { providerType }),
    ...(parameter && { parameter }),
  };
}
