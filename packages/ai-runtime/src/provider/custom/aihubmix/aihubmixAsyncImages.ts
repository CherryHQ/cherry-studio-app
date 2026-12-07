import { APICallError, type ImageModelV3CallOptions } from '@ai-sdk/provider';
import { combineHeaders, type FetchFunction, removeUndefinedEntries } from '@ai-sdk/provider-utils';
import { IMAGE_PARAM_CATALOG_KEYS, wireName } from '@cherrystudio/provider-registry';
import type { CanonicalParamKey } from '@cherrystudio/universal/data/types/model';

import {
  createAbortError,
  fileToDataUrl,
  isTerminalHttpStatus,
  waitWithSignal,
} from '../transportUtils';

export const AIHUBMIX_ASYNC_IMAGES_PROTOCOL = 'aihubmix-async-images' as const;

const POLL_INTERVAL_MS = 2_000;
const MAX_WAIT_MS = 5 * 60_000;
const MAX_TRANSIENT_POLL_RETRIES = 10;

const CANONICAL_KEYS = new Set<string>(IMAGE_PARAM_CATALOG_KEYS);
const INTERNAL_BAG_KEYS = new Set(['mode', 'modelDescriptor', 'imageFiles', 'requestTimeoutMs']);
const IN_PROGRESS_STATUSES = new Set([
  'pending',
  'in_progress',
  'processing',
  'queued',
  'running',
  'submitted',
]);
const COMPLETED_STATUSES = new Set(['completed', 'succeeded', 'succeed', 'ready']);
const FAILED_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'error']);

export interface AihubmixUnifiedImageRequestOptions {
  apiRoot: string;
  modelId: string;
  options: ImageModelV3CallOptions;
  headers: () => Record<string, string | undefined>;
  fetch: FetchFunction;
}

type ProtocolAnnotatedError = Error & {
  protocol?: string;
  url?: string;
  statusCode?: number;
  responseBody?: string;
};

interface AsyncTaskEnvelope {
  status: string;
  taskId?: string;
  idSource?: 'id' | 'task_id';
  object?: string;
  pollUrl?: string;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Models known to require AiHubMix's unified `/ai/v1/images/generations` protocol
 * instead of the legacy OpenAI `/v1/images/generations` route.
 * Legacy models (`gpt-image-1`, `gpt-image-2`, `FLUX.1-Kontext-pro`,
 * `doubao-seedream-5.0-lite`, Ideogram, Google) stay on their existing paths.
 */
export function isAihubmixUnifiedImageModel(modelId: string): boolean {
  const normalized = modelId.toLowerCase();
  return (
    normalized.startsWith('gpt-image-2.6') ||
    normalized.startsWith('gpt-image-2.5') ||
    normalized === 'doubao-seedream-5.0-pro' ||
    normalized === 'doubao-seedream-5-0-pro' ||
    normalized.startsWith('doubao-seedream-5.5') ||
    normalized.startsWith('doubao-seedream-5-5')
  );
}

/**
 * Detects an HTTP 400 rejection stating the model no longer supports the legacy
 * `/v1/images/generations` protocol and must use `POST /ai/v1/images/generations`.
 * Safe to route to the unified endpoint because the gateway rejected before execution.
 */
export function isAihubmixLegacyProtocolError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const status = record.statusCode ?? record.status;
  if (status !== undefined && status !== 400) return false;
  const text = [
    typeof record.message === 'string' ? record.message : '',
    typeof record.responseBody === 'string' ? record.responseBody : '',
  ]
    .join('\n')
    .toLowerCase();
  return (
    text.includes('does not support the legacy protocol') ||
    /use\s+post\s+\/ai\/v1\/images\/generations/i.test(text)
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readHeadersRecord(response: Response): Record<string, string> {
  const result: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

function createProtocolApiError(input: {
  message: string;
  url: string;
  protocol: string;
  statusCode?: number;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  requestBodyValues?: unknown;
  cause?: unknown;
  isRetryable?: boolean;
}): APICallError {
  const error = new APICallError({
    message: input.message,
    url: input.url,
    requestBodyValues: input.requestBodyValues ?? {},
    statusCode: input.statusCode,
    responseHeaders: input.responseHeaders,
    responseBody: input.responseBody,
    cause: input.cause,
    isRetryable: input.isRetryable ?? false,
  }) as APICallError & ProtocolAnnotatedError;
  error.protocol = input.protocol;
  return error;
}

function extractErrorMessageFromBody(responseBody: string, fallback: string): string {
  if (!responseBody.trim()) return fallback;
  try {
    const parsed = JSON.parse(responseBody) as {
      error?: { code?: string; message?: string } | string;
      message?: string;
      detail?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
    if (parsed.error && typeof parsed.error === 'object') {
      const msg = nonEmptyString(parsed.error.message);
      const code = nonEmptyString(parsed.error.code);
      if (msg && code && !msg.includes(code)) return `${msg} (${code})`;
      if (msg) return msg;
      if (code) return code;
    }
    return nonEmptyString(parsed.message) ?? nonEmptyString(parsed.detail) ?? fallback;
  } catch {
    return responseBody.trim().slice(0, 300) || fallback;
  }
}

function extractImageFromEntry(entry: unknown): string | undefined {
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const obj = asRecord(entry);
  if (!obj) return undefined;
  const direct =
    nonEmptyString(obj.content_url) ??
    nonEmptyString(obj.url) ??
    nonEmptyString(obj.image_url) ??
    nonEmptyString(obj.b64_json) ??
    nonEmptyString(obj.base64_json);
  if (direct) return direct;
  return nonEmptyString(obj.bytesBase64);
}

/**
 * Extracts usable image URLs or raw base64 payloads from AiHubMix unified task
 * responses (`output[]`), OpenAI-compatible payloads (`data[]`), and async task
 * wrappers (`task`, `result`, `results[]`, `images[]`).
 */
export function extractImagesFromAihubmixPayload(payload: unknown): string[] {
  const root = asRecord(payload);
  if (!root) return [];

  const collected: string[] = [];
  const pushFromArray = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      const value = extractImageFromEntry(item);
      if (value) collected.push(value);
    }
  };

  pushFromArray(root.output);
  pushFromArray(root.data);
  pushFromArray(root.results);
  pushFromArray(root.images);

  const outputObj = asRecord(root.output);
  if (outputObj) {
    pushFromArray(outputObj.b64_json);
    pushFromArray(outputObj.images);
    pushFromArray(outputObj.results);
  }

  const resultObj = asRecord(root.result);
  if (resultObj) {
    const sample = nonEmptyString(resultObj.sample) ?? nonEmptyString(resultObj.url);
    if (sample) collected.push(sample);
    pushFromArray(resultObj.samples);
    pushFromArray(resultObj.urls);
    pushFromArray(resultObj.images);
    pushFromArray(resultObj.output);
    pushFromArray(resultObj.data);
  }

  for (const nestedKey of ['task', 'data'] as const) {
    const nested = asRecord(root[nestedKey]);
    if (nested) {
      for (const value of extractImagesFromAihubmixPayload(nested)) {
        collected.push(value);
      }
    }
  }

  return [...new Set(collected)];
}

export function extractAihubmixAsyncEnvelope(payload: unknown): AsyncTaskEnvelope | undefined {
  const root = asRecord(payload);
  if (!root) return undefined;

  const candidates = [root, asRecord(root.task), asRecord(root.data)].filter(
    (entry): entry is Record<string, unknown> => entry !== undefined,
  );

  for (const candidate of candidates) {
    const rawStatus = nonEmptyString(candidate.status);
    if (!rawStatus) continue;
    const status = rawStatus.toLowerCase();
    if (
      !IN_PROGRESS_STATUSES.has(status) &&
      !COMPLETED_STATUSES.has(status) &&
      !FAILED_STATUSES.has(status)
    ) {
      continue;
    }

    const explicitId = nonEmptyString(candidate.id);
    const taskIdField = nonEmptyString(candidate.task_id) ?? nonEmptyString(candidate.taskId);
    const taskId = explicitId ?? taskIdField;
    const idSource = explicitId ? 'id' : taskIdField ? 'task_id' : undefined;
    const errorObj = asRecord(candidate.error);
    const errorCode = nonEmptyString(errorObj?.code);
    const errorMessage =
      nonEmptyString(errorObj?.message) ??
      nonEmptyString(candidate.error) ??
      nonEmptyString(candidate.detail) ??
      nonEmptyString(candidate.message);

    return {
      status,
      taskId,
      idSource,
      object: nonEmptyString(candidate.object),
      pollUrl: nonEmptyString(candidate.polling_url) ?? nonEmptyString(candidate.poll_url),
      errorCode,
      errorMessage,
    };
  }

  return undefined;
}

function sameOriginUrl(candidate: string, apiRoot: string): string | undefined {
  try {
    const rootOrigin = new URL(apiRoot).origin;
    const parsed = new URL(candidate, apiRoot);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.origin === rootOrigin &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid poll URLs and fall back to documented paths.
  }
  return undefined;
}

function resolveTaskPollUrl(
  apiRoot: string,
  taskId: string,
  envelope: AsyncTaskEnvelope,
  defaultRoute: 'images' | 'legacy-async',
): string {
  if (envelope.pollUrl) {
    const verified = sameOriginUrl(envelope.pollUrl, apiRoot);
    if (verified) return verified;
  }
  if (envelope.object === 'image') {
    return `${apiRoot}/ai/v1/images/${encodeURIComponent(taskId)}`;
  }
  if (envelope.idSource === 'task_id' || defaultRoute === 'legacy-async') {
    return `${apiRoot}/api/async/tasks/${encodeURIComponent(taskId)}`;
  }
  return `${apiRoot}/ai/v1/images/${encodeURIComponent(taskId)}`;
}

function normalizeAspectRatio(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .replace(/^ASPECT_/i, '')
    .replace('_', ':')
    .trim();
  return /^\d+:\d+$/.test(normalized) ? normalized : undefined;
}

/**
 * Builds the request JSON for `POST ${apiRoot}/ai/v1/images/generations`.
 * Standard protocol fields sit at the top level; vendor-specific fields go under
 * `extra` so strict schemas (`additionalProperties: false`) accept the payload.
 */
export function buildAihubmixUnifiedImageBody(
  modelId: string,
  options: ImageModelV3CallOptions,
): Record<string, unknown> {
  const rawBag = (options.providerOptions?.aihubmix ?? {}) as Record<string, unknown>;
  const bag: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawBag)) {
    if (value === undefined || INTERNAL_BAG_KEYS.has(key)) continue;
    const wireKey = CANONICAL_KEYS.has(key) ? wireName(key as CanonicalParamKey) : key;
    bag[wireKey] = value;
  }

  const normalizedModel = modelId.toLowerCase();
  const isGptImage26 = normalizedModel.startsWith('gpt-image-2.6');
  const isGptImage25 = normalizedModel.startsWith('gpt-image-2.5');
  const isGptImage2x = isGptImage26 || isGptImage25;

  const body: Record<string, unknown> = {
    model: modelId,
    prompt: options.prompt ?? '',
  };

  if (typeof options.n === 'number') {
    body.n = options.n;
  }

  const size =
    typeof options.size === 'string' && options.size.trim()
      ? options.size.trim()
      : (nonEmptyString(bag.size) ?? nonEmptyString(bag.image_resolution));
  if (size && size !== 'auto') {
    body.size = size;
  }

  const aspectRatio =
    normalizeAspectRatio(options.aspectRatio) ?? normalizeAspectRatio(bag.aspect_ratio);
  if (aspectRatio && !body.size && !isGptImage2x) {
    body.aspect_ratio = aspectRatio;
  }

  if (typeof options.seed === 'number') {
    body.seed = options.seed;
  } else if (typeof bag.seed === 'number') {
    body.seed = bag.seed;
  } else if (typeof bag.seed === 'string' && /^-?\d+$/.test(bag.seed.trim())) {
    body.seed = Number(bag.seed.trim());
  }

  const topLevelKeys = new Set<string>([
    'async',
    'negative_prompt',
    'output_format',
    'webhook_url',
    'webhook_events_filter',
    ...(!isGptImage2x ? ['response_format'] : []),
    ...(isGptImage26
      ? ['complexity', 'frame_count', 'frame_duration_ms', 'markup', 'quality', 'svg']
      : []),
  ]);

  const consumedKeys = new Set<string>([
    'aspect_ratio',
    'extra',
    'image_resolution',
    'max_images',
    'seed',
    'size',
    'watermark',
    'add_watermark',
    'sequential_image_generation',
    'sequential_image_generation_options',
  ]);

  for (const key of topLevelKeys) {
    if (bag[key] !== undefined) {
      body[key] = bag[key];
      consumedKeys.add(key);
    }
  }

  const extra: Record<string, unknown> = {
    ...asRecord(bag.extra),
  };

  if (bag.watermark !== undefined) extra.watermark = bag.watermark;
  else if (bag.add_watermark !== undefined) extra.watermark = bag.add_watermark;

  if (bag.sequential_image_generation !== undefined) {
    extra.sequential_image_generation = bag.sequential_image_generation;
    if (bag.max_images !== undefined) {
      extra.sequential_image_generation_options = { max_images: bag.max_images };
    }
  }
  if (bag.sequential_image_generation_options !== undefined) {
    extra.sequential_image_generation_options = bag.sequential_image_generation_options;
  }

  for (const [key, value] of Object.entries(bag)) {
    if (consumedKeys.has(key) || value === undefined) continue;
    extra[key] = value;
  }

  if (Object.keys(extra).length > 0) {
    body.extra = extra;
  }

  const images = (options.files ?? []).map(fileToDataUrl);
  if (images.length === 1) {
    body.image = images[0];
  } else if (images.length > 1) {
    body.images = images;
  }

  if (options.mask) {
    body.mask = fileToDataUrl(options.mask);
  }

  return body;
}

function throwTaskFailure(
  envelope: AsyncTaskEnvelope,
  url: string,
  responseHeaders: Record<string, string>,
  responseBody: string,
): never {
  const details = [envelope.errorCode, envelope.errorMessage].filter(Boolean).join(': ');
  const message = details
    ? `Image generation task ${envelope.status} (${details})`
    : `Image generation task ${envelope.status}`;
  const error = createProtocolApiError({
    message,
    url,
    protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
    statusCode: 200,
    responseHeaders,
    responseBody,
    isRetryable: false,
  }) as APICallError & { code?: string };
  if (envelope.errorCode) {
    error.code = envelope.errorCode;
  }
  throw error;
}

export async function pollAihubmixAsyncTask(input: {
  apiRoot: string;
  taskId: string;
  envelope: AsyncTaskEnvelope;
  defaultRoute: 'images' | 'legacy-async';
  headers: Record<string, string>;
  fetch: FetchFunction;
  signal?: AbortSignal;
}): Promise<string[]> {
  const pollUrl = resolveTaskPollUrl(
    input.apiRoot,
    input.taskId,
    input.envelope,
    input.defaultRoute,
  );
  const startedAt = Date.now();
  let transientRetries = 0;

  while (true) {
    if (input.signal?.aborted) throw createAbortError('AiHubMix image task polling aborted');
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      throw createProtocolApiError({
        message: `Image generation task timed out while polling (${input.taskId})`,
        url: pollUrl,
        protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
        isRetryable: false,
      });
    }
    await waitWithSignal(POLL_INTERVAL_MS, input.signal);

    let responseHeaders: Record<string, string> = {};
    let responseBody = '';
    let parsed: unknown;
    try {
      const response = await input.fetch(pollUrl, {
        method: 'GET',
        headers: input.headers,
        signal: input.signal,
      });
      responseHeaders = readHeadersRecord(response);
      responseBody = await response.text();

      if (!response.ok) {
        const message = extractErrorMessageFromBody(
          responseBody,
          `Image task poll failed with HTTP ${response.status}`,
        );
        const error = createProtocolApiError({
          message,
          url: pollUrl,
          protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
          statusCode: response.status,
          responseHeaders,
          responseBody,
          isRetryable: !isTerminalHttpStatus(response.status) || response.status === 409,
        });
        // HTTP 409 `result_not_ready` means the task is still running; other 4xx are terminal.
        if (isTerminalHttpStatus(response.status) && response.status !== 409) {
          throw error;
        }
        throw error;
      }

      try {
        parsed = JSON.parse(responseBody);
      } catch (cause) {
        throw createProtocolApiError({
          message: 'Image task poll response parse failed: response body is not valid JSON',
          url: pollUrl,
          protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
          statusCode: response.status,
          responseHeaders,
          responseBody,
          cause,
          isRetryable: false,
        });
      }
    } catch (error) {
      if (input.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw createAbortError('AiHubMix image task polling aborted');
      }
      if (error instanceof APICallError && !error.isRetryable) {
        throw error;
      }
      if (++transientRetries > MAX_TRANSIENT_POLL_RETRIES) {
        throw error instanceof APICallError
          ? error
          : createProtocolApiError({
              message:
                error instanceof Error
                  ? `Image task polling failed: ${error.message}`
                  : 'Image task polling failed',
              url: pollUrl,
              protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
              cause: error,
              isRetryable: false,
            });
      }
      continue;
    }

    transientRetries = 0;
    const envelope = extractAihubmixAsyncEnvelope(parsed);
    if (envelope) {
      if (FAILED_STATUSES.has(envelope.status)) {
        throwTaskFailure(envelope, pollUrl, responseHeaders, responseBody);
      }
      if (COMPLETED_STATUSES.has(envelope.status)) {
        const images = extractImagesFromAihubmixPayload(parsed);
        if (images.length > 0) return images;
        throw createProtocolApiError({
          message:
            'Image task completed without usable image fields (expected output[].content_url, output[].b64_json, data[], or images[])',
          url: pollUrl,
          protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
          statusCode: 200,
          responseHeaders,
          responseBody,
          isRetryable: false,
        });
      }
      continue;
    }

    const images = extractImagesFromAihubmixPayload(parsed);
    if (images.length > 0) return images;
  }
}

export async function resolveAihubmixParsedResponse(input: {
  apiRoot: string;
  url: string;
  parsed: unknown;
  responseHeaders: Record<string, string>;
  responseBody: string;
  pollHeaders: Record<string, string>;
  defaultRoute: 'images' | 'legacy-async';
  fetch: FetchFunction;
  signal?: AbortSignal;
}): Promise<string[]> {
  const envelope = extractAihubmixAsyncEnvelope(input.parsed);
  if (envelope) {
    if (FAILED_STATUSES.has(envelope.status)) {
      throwTaskFailure(envelope, input.url, input.responseHeaders, input.responseBody);
    }
    if (COMPLETED_STATUSES.has(envelope.status)) {
      const images = extractImagesFromAihubmixPayload(input.parsed);
      if (images.length > 0) return images;
      throw createProtocolApiError({
        message:
          'Image task completed without usable image fields (expected output[].content_url, output[].b64_json, data[], or images[])',
        url: input.url,
        protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
        statusCode: 200,
        responseHeaders: input.responseHeaders,
        responseBody: input.responseBody,
        isRetryable: false,
      });
    }
    if (!envelope.taskId) {
      throw createProtocolApiError({
        message: 'Async image task response missing task id',
        url: input.url,
        protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
        statusCode: 200,
        responseHeaders: input.responseHeaders,
        responseBody: input.responseBody,
        isRetryable: false,
      });
    }
    return pollAihubmixAsyncTask({
      apiRoot: input.apiRoot,
      taskId: envelope.taskId,
      envelope,
      defaultRoute: input.defaultRoute,
      headers: input.pollHeaders,
      fetch: input.fetch,
      signal: input.signal,
    });
  }

  const images = extractImagesFromAihubmixPayload(input.parsed);
  if (images.length > 0) return images;

  throw createProtocolApiError({
    message:
      'Image response missing expected image fields (expected output[].content_url, output[].b64_json, data[].url, b64_json, or base64_json)',
    url: input.url,
    protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
    statusCode: 200,
    responseHeaders: input.responseHeaders,
    responseBody: input.responseBody,
    isRetryable: false,
  });
}

export async function runAihubmixUnifiedImageGeneration(
  input: AihubmixUnifiedImageRequestOptions,
): Promise<Awaited<ReturnType<import('@ai-sdk/provider').ImageModelV3['doGenerate']>>> {
  const url = `${input.apiRoot}/ai/v1/images/generations`;
  const body = buildAihubmixUnifiedImageBody(input.modelId, input.options);
  const pollHeaders = removeUndefinedEntries(
    combineHeaders(input.headers(), input.options.headers),
  );
  const requestHeaders = { ...pollHeaders, 'Content-Type': 'application/json' };
  const currentDate = new Date();

  const response = await input.fetch(url, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(body),
    signal: input.options.abortSignal,
  });
  const responseHeaders = readHeadersRecord(response);
  const responseBody = await response.text();

  if (!response.ok) {
    throw createProtocolApiError({
      message: extractErrorMessageFromBody(
        responseBody,
        response.statusText || `HTTP ${response.status}`,
      ),
      url,
      protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
      statusCode: response.status,
      responseHeaders,
      responseBody,
      requestBodyValues: body,
      isRetryable: false,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch (cause) {
    throw createProtocolApiError({
      message: 'Image response parse failed: response body is not valid JSON',
      url,
      protocol: AIHUBMIX_ASYNC_IMAGES_PROTOCOL,
      statusCode: response.status,
      responseHeaders,
      responseBody,
      requestBodyValues: body,
      cause,
      isRetryable: false,
    });
  }

  const images = await resolveAihubmixParsedResponse({
    apiRoot: input.apiRoot,
    url,
    parsed,
    responseHeaders,
    responseBody,
    pollHeaders,
    defaultRoute: 'images',
    fetch: input.fetch,
    signal: input.options.abortSignal,
  });

  return {
    images,
    warnings: [],
    response: {
      timestamp: currentDate,
      modelId: input.modelId,
      headers: responseHeaders,
    },
  };
}

/**
 * Recovers an HTTP 200 response that failed `OpenAICompatibleImageModel`'s strict
 * `{ data: [...] }` schema check because the gateway returned an async task
 * envelope or an alternate image payload (`output[]`, `images[]`, `base64_json`).
 * Never re-POSTs the generation request.
 */
export async function tryRecoverAihubmixCompatParseError(input: {
  error: unknown;
  apiRoot: string;
  url: string;
  modelId: string;
  headers: () => Record<string, string | undefined>;
  requestHeaders?: Record<string, string | undefined>;
  fetch: FetchFunction;
  signal?: AbortSignal;
}): Promise<
  Awaited<ReturnType<import('@ai-sdk/provider').ImageModelV3['doGenerate']>> | undefined
> {
  const record = asRecord(input.error);
  if (!record) return undefined;

  let parsed: unknown;
  let responseBody = '';
  if ('value' in record && record.value !== undefined) {
    parsed = record.value;
    try {
      responseBody = JSON.stringify(parsed);
    } catch {
      responseBody = '';
    }
  } else if (typeof record.responseBody === 'string' && record.responseBody.trim()) {
    responseBody = record.responseBody;
    try {
      parsed = JSON.parse(responseBody);
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }

  const envelope = extractAihubmixAsyncEnvelope(parsed);
  const directImages = extractImagesFromAihubmixPayload(parsed);
  if (!envelope && directImages.length === 0) {
    return undefined;
  }

  const pollHeaders = removeUndefinedEntries(combineHeaders(input.headers(), input.requestHeaders));
  const images = await resolveAihubmixParsedResponse({
    apiRoot: input.apiRoot,
    url: nonEmptyString(record.url) ?? input.url,
    parsed,
    responseHeaders: (asRecord(record.responseHeaders) as Record<string, string> | undefined) ?? {},
    responseBody,
    pollHeaders,
    defaultRoute: 'legacy-async',
    fetch: input.fetch,
    signal: input.signal,
  });

  return {
    images,
    warnings: [],
    response: {
      timestamp: new Date(),
      modelId: input.modelId,
      headers: {},
    },
  };
}
