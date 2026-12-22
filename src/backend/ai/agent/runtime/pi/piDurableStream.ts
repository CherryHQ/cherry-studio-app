import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  JsonObject,
  JsonValue,
  Model,
} from '@earendil-works/pi-ai';
import type { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';

import { normalizeAiError } from '@/backend/ai/normalizeAiError';

import { emptyAssistantMessage, errorRecord, providerErrorEvent } from './piStreamEvents';

const CREDENTIAL_FIELD =
  /^(?:api[-_]?key|authorization|proxy-authorization|cookie|set-cookie|password|secret|token|access[-_]?token|refresh[-_]?token)$/i;

export function redactResponsesFileEcho(text: string): string {
  return text
    .replace(/data:[^,\s"'<>\\]*;base64,[a-z0-9+/_=%-]+/gi, '[REDACTED]')
    .replace(
      /(\bfile_data(?:\\?["'])?\s*[:=]\s*)(?:(\\?["'])(?:(?!\2)[^\r\n])*(?:\2|$)|\[REDACTED\]|[^\s"',}\]]+)/gi,
      '$1$2[REDACTED]$2',
    );
}

/** Sanitize provider diagnostics before Pi commits progress or terminal messages to its history. */
export async function* protectPiDurableStream(
  source: AssistantMessageEventStream,
  model: Model<Api>,
  secrets: readonly string[],
  signal?: AbortSignal,
): AsyncIterable<AssistantMessageEvent> {
  let partial = emptyAssistantMessage(model);
  try {
    for await (const event of source) {
      if (event.type === 'done')
        yield { ...event, message: protectedMessage(event.message, secrets) };
      else if (event.type === 'error')
        yield { ...event, error: protectedMessage(event.error, secrets) };
      else {
        partial = protectedMessage(event.partial, secrets);
        yield { ...event, partial };
      }
    }
  } catch (error) {
    yield protectedError(partial, error, secrets, signal?.aborted ?? false);
  }
}

/** Setup errors have no provider stream, but receive the same bounded, redacted diagnostic shape. */
export async function* piDurableSetupError(
  model: Model<Api>,
  error: unknown,
  secrets: readonly string[],
  aborted = false,
): AsyncIterable<AssistantMessageEvent> {
  yield protectedError(emptyAssistantMessage(model), error, secrets, aborted);
}

function protectedError(
  partial: AssistantMessage,
  error: unknown,
  secrets: readonly string[],
  aborted: boolean,
) {
  const failure = normalizeProtectedError(error, secrets);
  return providerErrorEvent(
    partial,
    {
      ...failure,
      statusCode: failure.context?.statusCode,
      body: failure.context?.responseBody,
    },
    aborted,
  );
}

function normalizeProtectedError(error: unknown, secrets: readonly string[]) {
  if (typeof error === 'string') return normalizeAiError(redactResponsesFileEcho(error), secrets);
  const record = errorRecord(error);
  if (!record) return normalizeAiError(error, secrets);
  const { name, message, responseBody } = record;
  return normalizeAiError(
    {
      ...record,
      name,
      message: typeof message === 'string' ? redactResponsesFileEcho(message) : message,
      responseBody:
        typeof responseBody === 'string' ? redactResponsesFileEcho(responseBody) : responseBody,
    },
    secrets,
  );
}

function protectedMessage(message: AssistantMessage, secrets: readonly string[]): AssistantMessage {
  if (message.errorMessage === undefined && !message.diagnostics?.length) return message;
  return {
    ...message,
    ...(message.errorMessage !== undefined
      ? { errorMessage: normalizeProtectedError(message.errorMessage, secrets).message }
      : {}),
    ...(message.diagnostics
      ? {
          diagnostics: message.diagnostics.map((diagnostic) => {
            const failure = diagnostic.error
              ? normalizeProtectedError(diagnostic.error, secrets)
              : undefined;
            return {
              type: diagnostic.type,
              timestamp: diagnostic.timestamp,
              ...(failure
                ? {
                    error: {
                      message: failure.message,
                      code: failure.code,
                      ...(failure.name ? { name: failure.name } : {}),
                    },
                  }
                : {}),
              ...(diagnostic.details
                ? { details: protectJson(diagnostic.details, secrets) as JsonObject }
                : {}),
            };
          }),
        }
      : {}),
  };
}

const MAX_PROTECT_JSON_DEPTH = 32;

function protectJson(value: JsonValue, secrets: readonly string[], depth = 0): JsonValue {
  if (typeof value === 'string')
    return value.trim() ? normalizeProtectedError(value, secrets).message : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_PROTECT_JSON_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map((child) => protectJson(child, secrets, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      CREDENTIAL_FIELD.test(key) || key.toLowerCase() === 'file_data'
        ? '[REDACTED]'
        : protectJson(child, secrets, depth + 1),
    ]),
  );
}
