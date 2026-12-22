import type { Provider } from '@cherrystudio/universal/data/types/provider';
import { getBaseUrl } from '@cherrystudio/universal/utils/url';

export type { ProviderBaseUrlIssue } from '@cherrystudio/universal/utils/url';
export {
  formatApiHost,
  formatOllamaApiHost,
  getBaseUrl,
  getProviderBaseUrlIssue,
  isWithTrailingSharp,
  routeToEndpoint,
  shouldAppendProviderApiVersion,
  withoutTrailingApiVersion,
} from '@cherrystudio/universal/utils/url';

function isPerplexityApiHost(baseUrl?: string): boolean {
  if (!baseUrl) {
    return false;
  }
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.perplexity.ai';
  } catch {
    return false;
  }
}

export function getExtraHeaders(provider: Provider, baseUrl?: string): Record<string, string> {
  const headers = { ...provider.settings?.extraHeaders };
  const effectiveBaseUrl = baseUrl !== undefined ? baseUrl : getBaseUrl(provider);

  if (
    isPerplexityApiHost(effectiveBaseUrl) &&
    !Object.keys(headers).some((name) => name.toLowerCase() === 'x-pplx-integration')
  ) {
    headers['X-Pplx-Integration'] = 'cherry-studio-app';
  }

  if (provider.id !== 'radeon-cloud' && provider.presetProviderId !== 'radeon-cloud') {
    return headers;
  }

  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === 'x-source') {
      delete headers[name];
    }
  }
  return { ...headers, 'X-Source': 'cherry-studio' };
}

export function defaultHeaders(
  provider: Provider,
  apiKey = '',
  appHeaders: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    ...appHeaders,
    ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'X-Api-Key': apiKey } : {}),
    ...getExtraHeaders(provider),
  };
}
