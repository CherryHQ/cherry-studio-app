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

const ARK_ANTHROPIC_PATH = /\/api\/compatible(?:[/?#]|$)/i;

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
    if (ARK_ANTHROPIC_PATH.test(url.pathname)) {
      return false;
    }
    return /^ark(?:[.-][a-z0-9-]+)*\.(?:volces\.com|bytepluses\.com)$/.test(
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
  if ((provider.presetProviderId ?? provider.id) === 'doubao') {
    return !ARK_ANTHROPIC_PATH.test(baseUrl);
  }
  return provider.presetProviderId == null && isVolcengineArkBaseUrl(baseUrl);
}
