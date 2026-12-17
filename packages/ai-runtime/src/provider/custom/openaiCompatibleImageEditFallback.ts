import {
  createOpenAICompatible,
  type OpenAICompatibleProviderSettings,
} from '@ai-sdk/openai-compatible';
import type { ImageModelV3, ImageModelV3CallOptions } from '@ai-sdk/provider';
import type { FetchFunction } from '@ai-sdk/provider-utils';

export interface OpenAICompatibleImageEditModelOptions {
  modelId: string;
  settings: OpenAICompatibleProviderSettings;
  inputImages: readonly string[];
}

export function createOpenAICompatibleImageEditModel({
  modelId,
  settings,
  inputImages,
}: OpenAICompatibleImageEditModelOptions): ImageModelV3 {
  return {
    specificationVersion: 'v3',
    modelId,
    provider: `${settings.name}.image`,
    maxImagesPerCall: 10,
    doGenerate(callOptions: ImageModelV3CallOptions) {
      if (!callOptions.files?.length || !inputImages.length) {
        return createOpenAICompatible(settings).imageModel(modelId).doGenerate(callOptions);
      }

      // The SDK can submit multiple batches concurrently, each with its own image count.
      const { providerOptions, prompt, n, size, abortSignal } = callOptions;
      const providerOptionsKey = settings.name.trim();
      const camelKey = providerOptionsKey.replace(/[_-]([a-z])/g, (_, ch: string) =>
        ch.toUpperCase(),
      );
      const jsonBody = {
        ...providerOptions?.[providerOptionsKey],
        ...providerOptions?.[camelKey],
        model: modelId,
        ...(prompt !== undefined && { prompt }),
        image_url: inputImages.length === 1 ? inputImages[0] : [...inputImages],
        ...(n !== undefined && { n }),
        ...(size !== undefined && { size }),
      };
      const baseFetch = settings.fetch ?? globalThis.fetch;
      const fallbackFetch: FetchFunction = async (input, init) => {
        const response = await baseFetch(input, init);
        if (
          response.ok ||
          !(init?.body instanceof FormData) ||
          ![400, 415, 422].includes(response.status) ||
          !new URL(input instanceof Request ? input.url : input).pathname.endsWith('/images/edits')
        ) {
          return response;
        }
        const bodyText =
          response.status === 415
            ? ''
            : await response
                .clone()
                .text()
                .catch(() => '');
        if (!isMultipartEditRejection(response.status, bodyText)) return response;

        if (init.signal?.aborted) init.signal.throwIfAborted();
        if (abortSignal?.aborted) abortSignal.throwIfAborted();
        const headers = new Headers(init.headers);
        headers.delete('content-type');
        headers.delete('content-length');
        headers.set('content-type', 'application/json');
        return baseFetch(input, { ...init, headers, body: JSON.stringify(jsonBody) });
      };
      return createOpenAICompatible({ ...settings, fetch: fallbackFetch })
        .imageModel(modelId)
        .doGenerate(callOptions);
    },
  };
}

export function isMultipartEditRejection(status: number, bodyText: string): boolean {
  if (status === 415) return true;
  if (status !== 400 && status !== 422) return false;

  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return matchesDirectionalJsonRejection(bodyText);
  }
  // FastAPI can echo the user's prompt or the entire upload in detail[].input.
  if (Array.isArray(parsed?.detail)) {
    return parsed.detail.some((entry: { loc?: unknown; type?: string; msg?: unknown } | null) => {
      const { loc, type, msg } = entry ?? {};
      if (Array.isArray(loc) && loc[0] === 'body') {
        if (
          loc.length === 1 &&
          ['model_attributes_type', 'model_type', 'dict_type', 'type_error.dict'].includes(
            type ?? '',
          )
        )
          return true;
        if (
          (loc.length === 1 || (loc.length === 2 && typeof loc[1] === 'number')) &&
          (type === 'json_invalid' || type === 'value_error.jsondecode')
        )
          return true;
      }
      return typeof msg === 'string' && matchesDirectionalJsonRejection(msg);
    });
  }
  return [parsed?.error?.message, parsed?.detail, parsed?.message].some(
    (message) => typeof message === 'string' && matchesDirectionalJsonRejection(message),
  );
}

function matchesDirectionalJsonRejection(text: string): boolean {
  return (
    /(?:content-type\s+(?:must|should)\s+be|expect(?:ed|s|ing)?|only\s+accept(?:s|ed)?|require(?:s|d)?)\s+[^.\n]*application\/json/i.test(
      text,
    ) ||
    /multipart\/form-data\s+(?:is\s+)?(?:not\s+supported|unsupported|not\s+allowed|not\s+accepted)/i.test(
      text,
    ) ||
    /unsupported\s+media\s+type[^.\n]*multipart/i.test(text) ||
    /invalid character ['"]?-['"]? looking for beginning of value/i.test(text) ||
    /\b(?:failed to|cannot|could not|unable to)\s+(?:parse|decode)\s+(?:request\s+)?(?:body\s+as\s+)?json\b/i.test(
      text,
    ) ||
    /\brequest\s+body\s+(?:must|should)\s+be\s+(?:valid\s+)?json\b/i.test(text)
  );
}
