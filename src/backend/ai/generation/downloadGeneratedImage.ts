import { isStaticDownloadedSvg, SVG_MEDIA_TYPE } from '@/backend/services/file/svgDownloadFormat';
import { createHttpClient, type HttpHeaders, isPublicWebUrl } from '@/backend/services/http';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';

const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface GeneratedImageDownloadSettings {
  baseURL?: string;
  headers?: HttpHeaders;
  /** When set, same-origin `headers` are only sent when `url.pathname` starts with this prefix. */
  authPathPrefix?: string;
}

export interface GeneratedImageDownloadFailure {
  message: string;
  url: string;
  code: 'invalid_response' | 'image_download_failed' | 'image_artifact_expired';
  statusCode?: number;
}

function tryParseUrl(value: string, base?: URL): URL | undefined {
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

function shouldAttachAuthHeaders(
  url: URL,
  providerOrigin: string | undefined,
  authPathPrefix: string | undefined,
): boolean {
  if (!providerOrigin || url.origin !== providerOrigin) return false;
  if (!authPathPrefix) return true;
  return url.pathname.startsWith(authPathPrefix);
}

export async function downloadGeneratedImage(
  input: URL,
  serving: GeneratedImageDownloadSettings,
  signal?: AbortSignal,
  onFailure?: (failure: GeneratedImageDownloadFailure) => void,
) {
  const providerOrigin = serving.baseURL ? tryParseUrl(serving.baseURL)?.origin : undefined;
  let url = input;
  const fail = (
    code: GeneratedImageDownloadFailure['code'],
    message: string,
    statusCode?: number,
  ) => {
    onFailure?.({ code, message, statusCode, url: url.origin + url.pathname });
    return null;
  };
  let headers = shouldAttachAuthHeaders(url, providerOrigin, serving.authPathPrefix)
    ? serving.headers
    : undefined;
  for (let redirects = 0; ; redirects++) {
    signal?.throwIfAborted();
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      (url.origin !== providerOrigin && !isPublicWebUrl(url))
    ) {
      return fail(
        'invalid_response',
        'Image download failed: image URL was rejected by URL safety policy',
      );
    }

    let response;
    try {
      response = await createHttpClient({
        baseUrl: url.origin,
        statusPolicy: 'all',
      }).request<ArrayBuffer>({
        method: 'GET',
        path: url.pathname + url.search,
        logPath: '/generated-image',
        headers,
        credentials: 'omit',
        redirect: 'manual',
        responseType: 'arraybuffer',
        maxResponseBytes: MAX_IMAGE_BYTES,
        signal,
      });
    } catch {
      signal?.throwIfAborted();
      return fail('image_download_failed', 'Image download failed: network request failed');
    }
    if (!REDIRECT_STATUSES.has(response.status)) {
      if (response.status < 200 || response.status >= 300) {
        return response.status === 410
          ? fail(
              'image_artifact_expired',
              'Image download failed: the generated image has expired (HTTP 410)',
              response.status,
            )
          : fail(
              'image_download_failed',
              `Image download failed: HTTP ${response.status}`,
              response.status,
            );
      }
      const data = new Uint8Array(response.data);
      const contentType = response.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
      const mediaType =
        imageMediaTypeFromHeader(data) ??
        (contentType === SVG_MEDIA_TYPE && isStaticDownloadedSvg(data)
          ? SVG_MEDIA_TYPE
          : undefined);
      if (!mediaType) {
        return fail(
          'invalid_response',
          'Image download failed: downloaded file is not a supported image',
          response.status,
        );
      }
      return { data, mediaType };
    }
    if (redirects >= MAX_REDIRECTS || !response.headers.location) {
      return fail(
        'invalid_response',
        'Image download failed: redirect was invalid or exceeded redirect limit',
        response.status,
      );
    }
    const next = tryParseUrl(response.headers.location, url);
    if (!next) {
      return fail(
        'invalid_response',
        'Image download failed: redirect location is not a valid URL',
        response.status,
      );
    }
    if (
      next.origin !== url.origin ||
      !shouldAttachAuthHeaders(next, providerOrigin, serving.authPathPrefix)
    ) {
      headers = undefined;
    }
    url = next;
  }
}
