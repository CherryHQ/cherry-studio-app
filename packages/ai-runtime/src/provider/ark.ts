import type { ByteDanceProviderSettings } from '@ai-sdk/bytedance';
import {
  APICallError,
  type ImageModelV3,
  type ImageModelV3Usage,
  type ProviderV3,
  type SharedV3Warning,
} from '@ai-sdk/provider';
import type { Provider } from '@cherrystudio/universal/data/types/provider';

/**
 * `include` entries the OpenAI Responses adapter adds unconditionally but Ark
 * rejects with 400 `unknown type`. The adapter appends
 * `web_search_call.action.sources` whenever the `openai.web_search` provider
 * tool is present, so doubao's built-in search cannot ship without this strip.
 */
const ARK_UNSUPPORTED_INCLUDES = new Set(['web_search_call.action.sources']);
const ARK_IMAGE_COMPATIBLE_SDK_IDS = new Set([
  'openai-compatible',
  'openai',
  'openai-chat',
  'openai-responses',
]);

const RETRYABLE_RATE_LIMIT_ERROR =
  /rate.?limit|concurrent.*limit|too.?many.?requests|burst.?too.?fast|server.?overloaded|throttl/i;
const RETRYABLE_UNAVAILABLE_ERROR =
  /service.?unavailable|connection.?refused|no.?available.?service/i;
const RETRYABLE_SERVER_ERROR = /internal.?service|model.?loading|timeout|server.?error/i;
const EMPTY_ARK_DATA_RESPONSE = new TextEncoder().encode('{"data":[]}');

interface CapturedArkHttpExchange {
  url: string;
  rawRequestBody: BodyInit | null | undefined;
  response: Response;
  responseHeaders: Record<string, string>;
  rawText: string;
  textReadError?: unknown;
}

export function stripArkUnsupportedIncludes(
  body: BodyInit | null | undefined,
): BodyInit | null | undefined {
  if (typeof body !== 'string') return body;
  try {
    const json = JSON.parse(body);
    if (!Array.isArray(json.include)) return body;
    const include = json.include.filter(
      (entry: unknown) => !ARK_UNSUPPORTED_INCLUDES.has(entry as string),
    );
    if (include.length === json.include.length) return body;
    return JSON.stringify({ ...json, include: include.length > 0 ? include : undefined });
  } catch {
    return body;
  }
}

export function isVolcengineArkBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    if (/\/api\/compatible(?:\/|$)/i.test(url.pathname)) {
      return false;
    }
    return /^ark(?:\.[a-z0-9-]+)*\.(?:volces\.com|bytepluses\.com)$/.test(
      url.hostname.toLowerCase(),
    );
  } catch {
    return false;
  }
}

/**
 * Whether an image request should route through Volcengine Ark's
 * `/images/generations` protocol (`@ai-sdk/bytedance`), shared by both model
 * admission (`systemModelSupport`) and runtime SDK selection (`providerConfig`).
 */
export function usesArkImageProtocol({
  provider,
  aiSdkProviderId,
  baseUrl,
}: {
  provider: Pick<Provider, 'id' | 'presetProviderId'>;
  aiSdkProviderId: string;
  baseUrl: string;
}): boolean {
  if (!ARK_IMAGE_COMPATIBLE_SDK_IDS.has(aiSdkProviderId)) {
    return false;
  }
  return (
    provider.id === 'doubao' ||
    provider.presetProviderId === 'doubao' ||
    isVolcengineArkBaseUrl(baseUrl)
  );
}

function readNonNegativeSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function parseArkImageUsage(rawUsage: unknown): ImageModelV3Usage | undefined {
  if (!rawUsage || typeof rawUsage !== 'object' || Array.isArray(rawUsage)) {
    return undefined;
  }
  const usage = rawUsage as Record<string, unknown>;
  const inputTokens = readNonNegativeSafeInt(usage.input_tokens);
  const outputTokens = readNonNegativeSafeInt(usage.output_tokens);
  const totalTokens = readNonNegativeSafeInt(usage.total_tokens);
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined;
  }
  return { inputTokens, outputTokens, totalTokens };
}

function readArkError(rawError: unknown): { code?: string; message?: string } | undefined {
  if (!rawError || typeof rawError !== 'object' || Array.isArray(rawError)) {
    return undefined;
  }
  const entry = rawError as Record<string, unknown>;
  const code = typeof entry.code === 'string' && entry.code.trim() ? entry.code.trim() : undefined;
  const message =
    typeof entry.message === 'string' && entry.message.trim() ? entry.message.trim() : undefined;
  return code || message
    ? { ...(code ? { code } : {}), ...(message ? { message } : {}) }
    : undefined;
}

function isRetryableArkErrorCode(code?: string): boolean {
  if (!code) return false;
  return (
    RETRYABLE_RATE_LIMIT_ERROR.test(code) ||
    RETRYABLE_UNAVAILABLE_ERROR.test(code) ||
    RETRYABLE_SERVER_ERROR.test(code)
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function readImagePayloadValue(entry: Record<string, unknown>): string | undefined {
  for (const key of ['b64_json', 'base64_json'] as const) {
    const candidate = entry[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  const urlCandidate = entry.url;
  if (typeof urlCandidate === 'string') {
    const trimmed = urlCandidate.trim();
    if (trimmed && isHttpUrl(trimmed)) {
      return trimmed;
    }
  }
  return undefined;
}

function parseOptionalJson(body: BodyInit | null | undefined): unknown {
  if (typeof body !== 'string') return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function toHeaderRecord(headers: Headers | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  headers?.forEach?.((value, key) => {
    out[key] = value;
  });
  return out;
}

/**
 * Feeds `@ai-sdk/provider-utils` a readable dummy payload so `@ai-sdk/bytedance`
 * keeps owning request serialization and warnings while response parsing reads
 * `response.text()` directly without depending on `Response.body` streams.
 */
function createEmptySdkStubResponse(headers: Headers): Response {
  const stream = {
    getReader() {
      let consumed = false;
      return {
        read: async () => {
          if (consumed) return { done: true as const, value: undefined };
          consumed = true;
          return { done: false as const, value: EMPTY_ARK_DATA_RESPONSE };
        },
        cancel: async () => {},
        releaseLock: () => {},
      };
    },
  };
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers,
    body: stream,
  } as unknown as Response;
}

function extractHttpErrorDetails(
  rawText: string,
  fallbackStatusText: string,
): { message: string; data: unknown } {
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { message?: string; code?: string };
        message?: string;
      };
      const err = readArkError(parsed?.error);
      const message =
        err?.message ??
        (typeof parsed?.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : undefined) ??
        err?.code ??
        fallbackStatusText;
      return { message: message || 'Unknown error', data: parsed };
    } catch {
      return { message: fallbackStatusText || rawText.slice(0, 300), data: undefined };
    }
  }
  return { message: fallbackStatusText || 'Unknown error', data: undefined };
}

/**
 * Wraps `@ai-sdk/bytedance` for Volcengine Ark's image endpoint so:
 * 1. Mixed success + per-item `error` arrays from group generation preserve
 *    the succeeded images instead of failing Zod validation on the whole batch.
 * 2. Proxy responses returning `base64_json` or `url` (even with non-JSON
 *    `Content-Type`) preserve valid images without depending on `Response.body`.
 * 3. HTTP errors and HTTP 200 bodies carrying top-level or all-failed
 *    `data[].error` codes keep Ark's message and retry classification.
 * 4. Top-level `usage` tokens (`output_tokens` / `total_tokens`) are forwarded
 *    to `ImageModelV3CallResult.usage` as nonnegative safe integers.
 */
export function createDoubaoProvider(settings: ByteDanceProviderSettings = {}): ProviderV3 {
  const sdk: typeof import('@ai-sdk/bytedance') = require('@ai-sdk/bytedance');
  const provider = sdk.createByteDance(settings);
  const baseImageModel = provider.imageModel.bind(provider);

  const createImageModel = (modelId: string): ImageModelV3 => {
    const baseModel = baseImageModel(modelId);
    return {
      specificationVersion: baseModel.specificationVersion,
      provider: baseModel.provider,
      modelId: baseModel.modelId,
      maxImagesPerCall: baseModel.maxImagesPerCall,
      doGenerate: async (options) => {
        let exchange: CapturedArkHttpExchange | undefined;

        const captureFetch: typeof globalThis.fetch = async (input, init) => {
          const response = await (settings.fetch ?? globalThis.fetch)(input, init);
          const responseHeaders = toHeaderRecord(response.headers);
          let rawText = '';
          let textReadError: unknown;
          if (typeof response.text === 'function') {
            try {
              rawText = await response.text();
            } catch (error) {
              if (options.abortSignal?.aborted || isAbortError(error)) {
                throw error;
              }
              textReadError = error;
            }
          }
          exchange = {
            url: String(input),
            rawRequestBody: init?.body,
            response,
            responseHeaders,
            rawText,
            ...(textReadError !== undefined ? { textReadError } : {}),
          };
          return createEmptySdkStubResponse(response.headers);
        };

        const result = await sdk
          .createByteDance({ ...settings, fetch: captureFetch })
          .imageModel(modelId)
          .doGenerate(options);

        if (!exchange) {
          return result;
        }

        const { url, rawRequestBody, response, responseHeaders, rawText, textReadError } = exchange;
        const getRequestBodyValues = () => parseOptionalJson(rawRequestBody);
        if (textReadError !== undefined) {
          throw new APICallError({
            message: response.statusText || 'Failed to read response body',
            cause: textReadError,
            url,
            requestBodyValues: getRequestBodyValues(),
            statusCode: response.status,
            responseHeaders,
          });
        }

        if (!response.ok) {
          const { message, data } = extractHttpErrorDetails(rawText, response.statusText);
          throw new APICallError({
            message,
            url,
            requestBodyValues: getRequestBodyValues(),
            statusCode: response.status,
            responseHeaders,
            responseBody: rawText,
            data,
          });
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch (cause) {
          throw new APICallError({
            message: 'Invalid JSON response',
            cause,
            url,
            requestBodyValues: getRequestBodyValues(),
            statusCode: response.status,
            responseHeaders,
            responseBody: rawText,
          });
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new APICallError({
            message: 'Invalid JSON response',
            url,
            requestBodyValues: getRequestBodyValues(),
            statusCode: response.status,
            responseHeaders,
            responseBody: rawText,
          });
        }

        const record = parsed as Record<string, unknown>;
        const usage = parseArkImageUsage(record.usage);
        const topLevelError = readArkError(record.error);
        const dataItems = Array.isArray(record.data) ? record.data : undefined;

        const images: string[] = [];
        const itemErrors: { code?: string; message?: string }[] = [];
        let droppedPartialFailures = 0;

        if (dataItems) {
          for (const item of dataItems) {
            if (item && typeof item === 'object') {
              const entry = item as Record<string, unknown>;
              const imageValue = readImagePayloadValue(entry);
              if (imageValue !== undefined) {
                images.push(imageValue);
                continue;
              }
              const itemError = readArkError(entry.error);
              if (itemError) {
                itemErrors.push(itemError);
              }
            }
          }
          droppedPartialFailures = dataItems.length - images.length;
        }

        if (images.length === 0) {
          const retryableItemError = itemErrors.find((err) => isRetryableArkErrorCode(err.code));
          const terminalError = topLevelError ?? retryableItemError ?? itemErrors[0];
          if (terminalError) {
            throw new APICallError({
              message: terminalError.message ?? terminalError.code ?? 'Image generation failed',
              url,
              requestBodyValues: getRequestBodyValues(),
              statusCode: response.status,
              responseHeaders,
              responseBody: rawText,
              isRetryable: isRetryableArkErrorCode(terminalError.code),
              data: record.error ? record : { ...record, error: terminalError },
            });
          }
          throw new APICallError({
            message: 'Invalid JSON response',
            url,
            requestBodyValues: getRequestBodyValues(),
            statusCode: response.status,
            responseHeaders,
            responseBody: rawText,
            data: record,
          });
        }

        const warnings: SharedV3Warning[] =
          droppedPartialFailures > 0
            ? [
                ...(result.warnings ?? []),
                {
                  type: 'other',
                  message: `${droppedPartialFailures} generated image(s) failed and were omitted.`,
                },
              ]
            : result.warnings;

        return {
          ...result,
          images,
          warnings,
          ...(usage ? { usage } : {}),
        };
      },
    };
  };

  provider.imageModel = createImageModel;
  provider.image = createImageModel;
  return provider;
}
