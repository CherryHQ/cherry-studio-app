import {
  type ImageModelV3,
  type ImageModelV3CallOptions,
  type ImageModelV3File,
  UnsupportedFunctionalityError,
} from '@ai-sdk/provider';
import {
  combineHeaders,
  convertBase64ToUint8Array,
  convertToFormData,
  createJsonErrorResponseHandler,
  createJsonResponseHandler,
  downloadBlob,
  postFormDataToApi,
  postJsonToApi,
} from '@ai-sdk/provider-utils';
import { z } from 'zod';

import { DEFAULT_IMAGE_REQUEST_TIMEOUT_MS } from '../../../constants';
import { createTimeoutSignal } from '../transportUtils';
import type { MinimaxImageModelConfig } from './MinimaxImageModel';

export function isMinimaxH3ImageModel(modelId: string): boolean {
  return modelId === 'MiniMax-H3-Image' || modelId === 'MiniMax-H3-Image-Highspeed';
}

const imageResponse = createJsonResponseHandler(
  z.object({
    data: z
      .array(
        z.union([
          z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
          z.object({ url: z.url() }),
          z.object({ b64_json: z.string().min(1) }),
        ]),
      )
      .min(1),
    usage: z
      .object({ input_tokens: z.number(), output_tokens: z.number(), total_tokens: z.number() })
      .optional(),
  }),
);
const errorResponse = createJsonErrorResponseHandler({
  errorSchema: z.object({ error: z.object({ message: z.string() }) }),
  errorToMessage: (value) => value.error.message,
  isRetryable: () => false,
});

async function fileToBlob(file: ImageModelV3File, abortSignal?: AbortSignal): Promise<Blob> {
  if (file.type === 'url') {
    return downloadBlob(file.url, { abortSignal });
  }
  const bytes =
    file.data instanceof Uint8Array
      ? new Uint8Array(file.data)
      : convertBase64ToUint8Array(file.data.replace(/^data:[^;]+;base64,/, ''));
  return new Blob([bytes], { type: file.mediaType });
}

function resolveMinimaxH3Endpoint(
  config: MinimaxImageModelConfig,
  modelId: string,
  path: '/images/generations' | '/images/edits',
): URL {
  const endpoint = new URL(config.url({ modelId, path }));
  // The bundled China preset still uses the legacy API origin.
  if (endpoint.origin === 'https://api.minimaxi.com') endpoint.hostname = 'api.minimax.cn';
  return endpoint;
}

export async function generateMinimaxH3Image(
  modelId: string,
  config: MinimaxImageModelConfig,
  options: ImageModelV3CallOptions,
): Promise<Awaited<ReturnType<ImageModelV3['doGenerate']>>> {
  const hasFiles = Boolean(options.files?.length);
  if (!hasFiles && options.mask) {
    throw new UnsupportedFunctionalityError({
      functionality: 'MiniMax H3 mask without input images',
    });
  }
  const endpoint = resolveMinimaxH3Endpoint(
    config,
    modelId,
    hasFiles ? '/images/edits' : '/images/generations',
  );
  const url = endpoint.toString();
  const bag = options.providerOptions.minimax ?? {};
  const sharedFields = {
    model: modelId,
    prompt: options.prompt,
    n: options.n,
    size: options.size,
    aspect_ratio: options.size ? undefined : options.aspectRatio,
    area: options.size ? undefined : bag.area,
    output_format: bag.output_format,
    output_compression: bag.output_compression,
    response_format: bag.response_format,
    disable_prompt_enhanced: bag.disable_prompt_enhanced,
    aigc_watermark: endpoint.hostname === 'api.minimax.cn' ? bag.aigc_watermark : undefined,
  };
  const timeout = createTimeoutSignal(
    options.abortSignal,
    DEFAULT_IMAGE_REQUEST_TIMEOUT_MS,
    'MiniMax H3 image generation timed out',
  );
  try {
    const { value, responseHeaders } = options.files?.length
      ? await postFormDataToApi({
          url,
          headers: combineHeaders(config.headers(), options.headers),
          formData: convertToFormData({
            ...sharedFields,
            image: await Promise.all(options.files.map((file) => fileToBlob(file, timeout.signal))),
            mask: options.mask != null ? await fileToBlob(options.mask, timeout.signal) : undefined,
          }),
          successfulResponseHandler: imageResponse,
          failedResponseHandler: errorResponse,
          abortSignal: timeout.signal,
          fetch: config.fetch,
        })
      : await postJsonToApi({
          url,
          headers: combineHeaders(config.headers(), options.headers),
          body: sharedFields,
          successfulResponseHandler: imageResponse,
          failedResponseHandler: errorResponse,
          abortSignal: timeout.signal,
          fetch: config.fetch,
        });
    const images: string[] = [];
    const errors: string[] = [];
    for (const item of value.data) {
      if ('error' in item) errors.push(item.error.message);
      else images.push('url' in item ? item.url : item.b64_json);
    }
    if (!images.length) throw new Error(errors.join('; '));
    return {
      images,
      warnings: errors.map((message) => ({ type: 'other', message })),
      usage: value.usage && {
        inputTokens: value.usage.input_tokens,
        outputTokens: value.usage.output_tokens,
        totalTokens: value.usage.total_tokens,
      },
      response: {
        timestamp: config._internal?.currentDate?.() ?? new Date(),
        modelId,
        headers: responseHeaders,
      },
    };
  } finally {
    timeout.cleanup();
  }
}
