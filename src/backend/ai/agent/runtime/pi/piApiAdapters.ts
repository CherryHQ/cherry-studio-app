import { formatApiHost, withoutTrailingApiVersion } from '@cherrystudio/ai-runtime/provider';
import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import type {
  AssistantMessageEvent,
  CacheRetention,
  FetchFunction,
  Model as PiModel,
  ProviderHeaders,
} from '@earendil-works/pi-ai';
import { lazyStream } from '@earendil-works/pi-ai/api/lazy';
import type {
  OpenAIResponsesOptions,
  stream as streamOpenAIResponses,
} from '@earendil-works/pi-ai/api/openai-responses';
import { buildBaseOptions } from '@earendil-works/pi-ai/api/simple-options';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import type { TraceSpan } from '@/backend/utils/diagnosticTrace';
import {
  diagnosticGatewayRequestId,
  readGatewayRequestId,
} from '@/shared/utils/providerDiagnostics';

import {
  applyPiContextCompatibility,
  applyPiRequestCompatibility,
  isPiGeminiChat,
} from './piContextCompatibility';
import { redactResponsesFileEcho } from './piDurableStream';
import { fitPiRequestImagesToPayloadBudget, hasPiRequestImages } from './piImagePayloadBudget';
import { piModelPayloadAttributes } from './piModelDiagnostics';
import type { PiStreamFn } from './piModelTypes';
import {
  assertPiNonStreamingSupported,
  createPiNonStreamingFetch,
  PiNonStreamingUnsupportedError,
} from './piNonStreamingFetch';
import {
  applyPiRequestParameters,
  applyPiServiceTier,
  type PiRequestParameters,
} from './piRequestParameters';
import { preparePiResponsesFiles, type ReadPiResponsesPdf } from './piResponsesFiles';
import { errorRecord, providerErrorEvent } from './piStreamEvents';
import { sanitizePiToolSchemas } from './piToolSchema';
import type { VertexAnthropicOptions } from './piVertexAnthropic';

export type SupportedPiApi =
  | 'anthropic-messages'
  | 'google-generative-ai'
  | 'google-vertex'
  | 'openai-completions'
  | 'openai-responses'
  | 'openai-codex-responses'
  | 'azure-openai-responses';

type PiApiAdapter = {
  api: SupportedPiApi;
  /** Configured headers that override or compete with the selected API key. */
  authHeaderNames: readonly string[];
  formatBaseUrl(baseUrl: string, appendApiVersion?: boolean): string;
  loadStreamSimple(): Promise<PiStreamFn>;
  loadResponsesStream?(): Promise<typeof streamOpenAIResponses>;
  supportsCustomFetch: boolean;
};

const AZURE_RESPONSES_ADAPTER: PiApiAdapter = {
  api: 'azure-openai-responses',
  authHeaderNames: ['authorization', 'api-key'],
  formatBaseUrl: (baseUrl) => formatApiHost(baseUrl, false),
  loadStreamSimple: async () =>
    (await import('@earendil-works/pi-ai/api/azure-openai-responses'))
      .streamSimple as unknown as PiStreamFn,
  supportsCustomFetch: true,
};

const PI_API_ADAPTERS = {
  [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
    api: 'anthropic-messages',
    authHeaderNames: ['authorization', 'x-api-key'],
    formatBaseUrl: (baseUrl) => withoutTrailingApiVersion(formatApiHost(baseUrl, false)),
    loadStreamSimple: async () =>
      (await import('@earendil-works/pi-ai/api/anthropic-messages'))
        .streamSimple as unknown as PiStreamFn,
    supportsCustomFetch: true,
  },
  [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
    api: 'google-generative-ai',
    authHeaderNames: ['authorization', 'x-goog-api-key'],
    formatBaseUrl: (baseUrl) => formatApiHost(baseUrl, true, 'v1beta'),
    loadStreamSimple: async () =>
      (await import('@earendil-works/pi-ai/api/google-generative-ai'))
        .streamSimple as unknown as PiStreamFn,
    supportsCustomFetch: true,
  },
  [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
    api: 'openai-completions',
    authHeaderNames: ['authorization'],
    formatBaseUrl: (baseUrl, appendApiVersion = true) => formatApiHost(baseUrl, appendApiVersion),
    loadStreamSimple: async () =>
      (await import('@earendil-works/pi-ai/api/openai-completions'))
        .streamSimple as unknown as PiStreamFn,
    supportsCustomFetch: true,
  },
  [ENDPOINT_TYPE.OPENAI_RESPONSES]: {
    api: 'openai-responses',
    authHeaderNames: ['authorization'],
    formatBaseUrl: (baseUrl, appendApiVersion = true) => formatApiHost(baseUrl, appendApiVersion),
    loadStreamSimple: async () =>
      (await import('@earendil-works/pi-ai/api/openai-responses'))
        .streamSimple as unknown as PiStreamFn,
    loadResponsesStream: async () =>
      (await import('@earendil-works/pi-ai/api/openai-responses')).stream,
    supportsCustomFetch: true,
  },
} satisfies Record<string, PiApiAdapter>;

function bindTieredResponsesStream(
  stream: typeof streamOpenAIResponses,
  serviceTier: string,
): PiStreamFn {
  return (model, context, options) => {
    const responsesModel = model as PiModel<'openai-responses'>;
    // Pi 1.8's streamSimple drops serviceTier before stream can use it for pricing.
    const effort = options?.reasoning
      ? clampThinkingLevel(responsesModel, options.reasoning)
      : 'off';
    return stream(responsesModel, context, {
      ...buildBaseOptions(responsesModel, context, options, options?.apiKey),
      reasoningEffort: effort === 'off' ? undefined : effort,
      serviceTier: serviceTier as OpenAIResponsesOptions['serviceTier'],
      toolChoice: options?.toolChoice as OpenAIResponsesOptions['toolChoice'],
    });
  };
}

export type PiLanguageEndpointType = keyof typeof PI_API_ADAPTERS;

export function isPiLanguageEndpointType(
  endpointType: string | undefined,
): endpointType is PiLanguageEndpointType {
  return endpointType !== undefined && Object.hasOwn(PI_API_ADAPTERS, endpointType);
}

export function resolvePiApiAdapter(
  endpointType: PiLanguageEndpointType,
  adapterFamily?: string,
): PiApiAdapter {
  if (
    endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES &&
    adapterFamily === 'google-vertex-anthropic'
  ) {
    return {
      api: 'anthropic-messages',
      authHeaderNames: ['authorization', 'x-goog-api-key', 'x-api-key', 'api-key'],
      formatBaseUrl: (baseUrl) => baseUrl,
      loadStreamSimple: async () =>
        (await import('./piVertexAnthropic')).streamVertexAnthropic as PiStreamFn,
      supportsCustomFetch: true,
    };
  }
  if (endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT && adapterFamily === 'google-vertex') {
    return {
      api: 'google-vertex',
      authHeaderNames: ['authorization', 'x-goog-api-key', 'x-api-key', 'api-key'],
      formatBaseUrl: (baseUrl) => baseUrl,
      loadStreamSimple: async () =>
        (await import('@earendil-works/pi-ai/api/google-vertex'))
          .streamSimple as unknown as PiStreamFn,
      supportsCustomFetch: true,
    };
  }
  if (endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES && adapterFamily === 'openai-codex') {
    return {
      api: 'openai-codex-responses',
      authHeaderNames: ['authorization'],
      formatBaseUrl: (baseUrl) => baseUrl.replace(/\/$/, ''),
      loadStreamSimple: async () =>
        (await import('@earendil-works/pi-ai/api/openai-codex-responses'))
          .streamSimple as unknown as PiStreamFn,
      supportsCustomFetch: true,
    };
  }
  if (endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES && adapterFamily === 'azure-responses') {
    return AZURE_RESPONSES_ADAPTER;
  }
  return PI_API_ADAPTERS[endpointType];
}

type PiStreamBinding = {
  shouldStream: boolean;
  isCloudGateway?: boolean;
  accessToken?: string;
  vertex?: VertexAnthropicOptions['vertex'];
  apiKey?: string;
  fetch: FetchFunction;
  headers: Record<string, string>;
  maxRetries: number;
  maxTokens: number;
  requestParameters?: PiRequestParameters;
  readResponsesPdf?: ReadPiResponsesPdf;
  providerId?: string;
  serviceTier?: string;
  serviceTierKey?: string;
  temperature?: number;
  azureApiVersion?: string;
  cacheRetention?: CacheRetention;
  sessionId?: string;
};

/** Native transport failures carry no code or status; an aborted request is not one. */
function withTransportCode(error: unknown, init: RequestInit | undefined, code: string): unknown {
  if (error instanceof Error && !init?.signal?.aborted && !('code' in error))
    Object.assign(error, { code });
  return error;
}

/**
 * A body that fails after its headers arrived is a dropped connection. The native message is
 * OS-localized and carries no status, so Pi's retry policy cannot classify it by text; mark it
 * here. An aborted request stays terminal through its stop reason. Report fetch rejections before
 * the SDK wraps them, and tag errors without a code so Pi can identify a missing response.
 */
function withRetryableBodyFailure(
  fetch: FetchFunction,
  reportFetchFailure: ((error: unknown) => void) | undefined,
  trace?: TraceSpan,
  maxPayloadBytes?: number,
  isCloudGateway?: boolean,
  onRequestPayloadBytes?: (bytes: number) => void,
): FetchFunction {
  const gatewayTrace = isCloudGateway ? trace : undefined;
  return async (input, init) => {
    reportFetchFailure?.(undefined);
    let response: Response;
    try {
      if (maxPayloadBytes !== undefined && maxPayloadBytes > 0) {
        const body = init?.body;
        const bytes =
          typeof body === 'string'
            ? new TextEncoder().encode(body).byteLength
            : body instanceof ArrayBuffer || ArrayBuffer.isView(body)
              ? body.byteLength
              : body instanceof Blob
                ? body.size
                : body == null && input instanceof Request && input.body
                  ? (await input.clone().arrayBuffer()).byteLength
                  : 0;
        trace?.setAttributes({ 'gen_ai.request.payload_bytes': bytes });
        onRequestPayloadBytes?.(bytes);
        if (bytes > maxPayloadBytes) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'payload_too_large',
                message: `Request payload too large (${bytes} bytes exceeds ${maxPayloadBytes} bytes).`,
              },
            }),
            { status: 413, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }
      response = await fetch(input, init);
    } catch (error) {
      gatewayTrace?.setAttributes({
        'cherry.gateway.request_id': diagnosticGatewayRequestId(
          error instanceof Error && 'gatewayRequestId' in error
            ? error.gatewayRequestId
            : undefined,
        ),
      });
      reportFetchFailure?.(error);
      throw withTransportCode(error, init, 'no_response');
    }
    gatewayTrace?.setAttributes({
      'cherry.gateway.request_id': readGatewayRequestId(response.headers),
    });
    const source = response.ok ? response.body : null;
    if (!source) return response;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          reader ??= source.getReader();
          try {
            const { done, value } = await reader.read();
            if (done) controller.close();
            else controller.enqueue(value);
          } catch (error) {
            withTransportCode(error, init, 'stream_disconnected');
            controller.error(
              error instanceof Error ? Object.assign(error, { retryable: true }) : error,
            );
          }
        },
        cancel: (reason) => (reader ? reader.cancel(reason) : source.cancel(reason)),
      },
      // Stay lazy: the source is locked only once the body is actually read.
      { highWaterMark: 0 },
    );
    Object.defineProperty(response, 'body', { value: body });
    return response;
  };
}

function hasPdfRejectionText(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /\b(?:file[ -]inputs?|file_data|input_file|pdfs?)\b/i.test(redactResponsesFileEcho(value))
  );
}

function hasPdfRejection(body: unknown, ...messages: (string | undefined)[]): boolean {
  let parsedBody = body;
  if (typeof body === 'string') {
    try {
      parsedBody = JSON.parse(body) as unknown;
      // Pi can embed the response body verbatim in its error messages.
      messages = messages.map((message) => message?.replace(body, ''));
    } catch {
      return [body, ...messages].some(hasPdfRejectionText);
    }
  }
  const root = errorRecord(parsedBody);
  const error = errorRecord(root?.error);
  const detail = root?.detail ?? error?.detail;
  return (
    [...messages, root?.message, root?.param, error?.message, error?.param].some(
      hasPdfRejectionText,
    ) ||
    (Array.isArray(detail) ? detail : [detail]).some((value) => {
      const issue = errorRecord(value);
      return (
        hasPdfRejectionText(value) ||
        hasPdfRejectionText(issue?.msg) ||
        (Array.isArray(issue?.loc) && issue.loc.some(hasPdfRejectionText))
      );
    })
  );
}

async function* classifyRequestRejections(
  source: AsyncIterable<AssistantMessageEvent>,
  api: SupportedPiApi,
  shouldStream: boolean,
  hasInlinePdf: boolean,
) {
  for await (const event of source) {
    if (event.type === 'error' && event.reason === 'error') {
      const failureIndex =
        event.error.diagnostics?.findLastIndex(
          (entry) => entry.type === 'provider_response_failure',
        ) ?? -1;
      const failure = event.error.diagnostics?.[failureIndex];
      const status = failure?.details?.statusCode ?? failure?.details?.status;
      const message = failure?.error?.message ?? '';
      if (
        hasInlinePdf &&
        (status === 400 || status === 422) &&
        hasPdfRejection(failure?.details?.body, message, event.error.errorMessage)
      ) {
        const diagnostics = JSON.parse(
          JSON.stringify(event.error.diagnostics ?? [], (key, value: unknown) => {
            if (key.toLowerCase() === 'file_data') return '[REDACTED]';
            return typeof value === 'string' ? redactResponsesFileEcho(value) : value;
          }),
        ) as NonNullable<typeof event.error.diagnostics>;
        yield providerErrorEvent(
          { ...event.error, diagnostics },
          {
            code: 'attachment_model_unsupported',
            message: redactResponsesFileEcho(message || event.error.errorMessage || ''),
            status,
            body: diagnostics[failureIndex]?.details?.body,
            retryable: false,
          },
        );
        return;
      }
      // Only explicit mode rejections qualify. Preserve normal API error handling otherwise.
      if (
        !shouldStream &&
        (status === 400 || status === 422) &&
        (failure?.error?.code === 'streaming_required' ||
          /\bdoes not support (?:non[- ]streaming\b|["']?stream\s*=\s*false\b)/i.test(message) ||
          /\b(?:only supports streaming|(?<!non[- ])streaming is required|(?:model|endpoint|operation) requires streaming|stream["']? must be (?:set to )?true)(?=\s*(?:[.!?"']|$)|\s+for\b)/i.test(
            message,
          ))
      ) {
        const error = Object.assign(new PiNonStreamingUnsupportedError(api), {
          status,
          body: failure?.details?.body,
        });
        yield providerErrorEvent(event.error, error);
        return;
      }
    }
    yield event;
  }
}

export async function bindPiStream(
  adapter: PiApiAdapter,
  binding: PiStreamBinding,
): Promise<PiStreamFn> {
  if (!binding.shouldStream)
    assertPiNonStreamingSupported(adapter.api, adapter.supportsCustomFetch);
  const { serviceTier } = binding;
  const responsesStream =
    serviceTier !== undefined ? await adapter.loadResponsesStream?.() : undefined;
  const streamSimple =
    responsesStream && serviceTier !== undefined
      ? bindTieredResponsesStream(responsesStream, serviceTier)
      : await adapter.loadStreamSimple();

  return (model, context, options) => {
    const { reportFetchFailure, trace, maxPayloadBytes, payloadBudget, ...providerOptions } =
      options ?? {};
    const contextHasImages = hasPiRequestImages(context.messages);
    const strictWireLimit =
      contextHasImages &&
      payloadBudget?.lastRejectedBytes !== undefined &&
      payloadBudget.lastRejectedBytes > 1
        ? maxPayloadBytes !== undefined && maxPayloadBytes > 0
          ? Math.min(maxPayloadBytes, payloadBudget.lastRejectedBytes - 1)
          : payloadBudget.lastRejectedBytes - 1
        : maxPayloadBytes;
    const transportFetch = adapter.supportsCustomFetch
      ? withRetryableBodyFailure(
          binding.fetch,
          reportFetchFailure,
          trace,
          strictWireLimit,
          binding.isCloudGateway,
          payloadBudget?.onRequestPayloadBytes,
        )
      : undefined;
    const fetch =
      transportFetch && !binding.shouldStream
        ? createPiNonStreamingFetch(adapter.api, transportFetch)
        : transportFetch;
    const maxTokens = options?.maxTokens ?? binding.maxTokens;
    const temperature = options?.temperature ?? binding.temperature;
    const catalogModel = binding.requestParameters?.model;
    const providerId = binding.providerId ?? binding.requestParameters?.providerId;
    const headers: ProviderHeaders = { ...options?.headers, ...binding.headers };
    if (binding.apiKey === '') {
      // SDKs require a key even for unauthenticated gateways. Suppress only generated auth.
      for (const name of adapter.authHeaderNames) {
        if (!Object.keys(headers).some((header) => header.toLowerCase() === name)) {
          // Google's SDK flattens null overrides; an empty key header suppresses its default.
          headers[name] =
            adapter.api === 'google-generative-ai' && name === 'x-goog-api-key' ? '' : null;
        }
      }
    }
    const outboundContext = applyPiContextCompatibility(
      sanitizePiToolSchemas(
        normalizeContext(context),
        adapter.api,
        isPiGeminiChat(model, catalogModel),
      ),
      model,
      catalogModel,
      providerId,
    );
    const responseFiles =
      binding.readResponsesPdf &&
      preparePiResponsesFiles(outboundContext, binding.readResponsesPdf, options?.signal);
    const streamOptions = {
      ...providerOptions,
      apiKey: binding.apiKey === '' ? 'unused' : binding.apiKey,
      ...(binding.accessToken ? { accessToken: binding.accessToken } : {}),
      ...(binding.vertex ? { vertex: binding.vertex } : {}),
      cacheRetention: binding.cacheRetention ?? options?.cacheRetention,
      sessionId: binding.sessionId ?? options?.sessionId,
      ...(adapter.api === 'openai-codex-responses' ? { transport: 'sse' } : {}),
      ...(adapter.api === 'azure-openai-responses' && binding.azureApiVersion
        ? { azureApiVersion: binding.azureApiVersion }
        : {}),
      fetch,
      headers,
      maxRetries: binding.maxRetries,
      maxTokens,
      ...(binding.serviceTier !== undefined ? { serviceTier: binding.serviceTier } : {}),
      onPayload: async (payload, requestModel) => {
        const previous = await options?.onPayload?.(payload, requestModel);
        const resolvedPayload = previous === undefined ? payload : previous;
        const parameterizedPayload = binding.requestParameters
          ? applyPiRequestParameters(
              resolvedPayload,
              adapter.api,
              binding.requestParameters,
              maxTokens,
              temperature,
            )
          : applyPiServiceTier(
              resolvedPayload,
              adapter.api,
              binding.serviceTier,
              binding.serviceTierKey,
            );
        let requestPayload = applyPiRequestCompatibility(
          parameterizedPayload,
          requestModel,
          catalogModel,
          providerId,
        );
        if (responseFiles) requestPayload = await responseFiles.apply(requestPayload);
        trace?.setAttributes(piModelPayloadAttributes(requestPayload, adapter.api));
        return requestPayload;
      },
      signal: options?.signal,
      temperature,
    } as Parameters<PiStreamFn>[2];
    const baseContext = responseFiles?.context ?? outboundContext;
    const targetBudget = payloadBudget?.targetPayloadBytes ?? maxPayloadBytes;
    const shouldFitImages =
      payloadBudget?.processor !== undefined &&
      targetBudget !== undefined &&
      targetBudget > 0 &&
      hasPiRequestImages(baseContext.messages);
    if (!shouldFitImages) {
      const stream = streamSimple(model, baseContext, streamOptions);
      if (binding.shouldStream && !responseFiles) return stream;
      return lazyStream(model, async () =>
        classifyRequestRejections(
          await stream,
          adapter.api,
          binding.shouldStream,
          Boolean(responseFiles),
        ),
      );
    }
    return lazyStream(model, async () => {
      const inlinePdfBytes = responseFiles ? await responseFiles.resolveBytes() : 0;
      const fittedMessages = await fitPiRequestImagesToPayloadBudget(baseContext.messages, {
        maxPayloadBytes: targetBudget,
        extraNonImageBytes: inlinePdfBytes,
        hasCompactableHistory: payloadBudget.hasCompactableHistory,
        lastRejectedBytes: payloadBudget.lastRejectedBytes,
        processor: payloadBudget.processor,
        signal: options?.signal,
      });
      const contextToSend = fittedMessages
        ? { ...baseContext, messages: fittedMessages }
        : baseContext;
      return classifyRequestRejections(
        await streamSimple(model, contextToSend, streamOptions),
        adapter.api,
        binding.shouldStream,
        Boolean(responseFiles),
      );
    });
  };
}
