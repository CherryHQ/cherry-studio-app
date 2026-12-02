import { isStaticDownloadedSvg, SVG_MEDIA_TYPE } from '@/backend/services/file/svgDownloadFormat';
import { createHttpClient, type HttpHeaders, isPublicWebUrl } from '@/backend/services/http';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';

const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface GeneratedImageDownloadSettings {
  baseURL?: string;
  headers?: HttpHeaders;
}

function tryParseUrl(value: string, base?: URL): URL | undefined {
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

export async function downloadGeneratedImage(
  input: URL,
  serving: GeneratedImageDownloadSettings,
  signal?: AbortSignal,
) {
  const providerOrigin = serving.baseURL ? tryParseUrl(serving.baseURL)?.origin : undefined;
  let url = input;
  let headers = url.origin === providerOrigin ? serving.headers : undefined;
  for (let redirects = 0; ; redirects++) {
    signal?.throwIfAborted();
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      (url.origin !== providerOrigin && !isPublicWebUrl(url))
    )
      return null;

    const response = await createHttpClient({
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
    if (!REDIRECT_STATUSES.has(response.status)) {
      if (response.status < 200 || response.status >= 300) return null;
      const data = new Uint8Array(response.data);
      const contentType = response.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
      const mediaType =
        imageMediaTypeFromHeader(data) ??
        (contentType === SVG_MEDIA_TYPE && isStaticDownloadedSvg(data)
          ? SVG_MEDIA_TYPE
          : undefined);
      return mediaType ? { data, mediaType } : null;
    }
    if (redirects >= MAX_REDIRECTS || !response.headers.location) return null;
    const next = tryParseUrl(response.headers.location, url);
    if (!next) return null;
    if (next.origin !== url.origin) headers = undefined;
    url = next;
  }
}
