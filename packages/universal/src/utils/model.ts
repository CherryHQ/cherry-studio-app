import { VENDOR_PATTERNS } from '@cherrystudio/provider-registry';
import {
  ENDPOINT_TYPE,
  type EndpointType,
  type Model,
  MODEL_CAPABILITY,
  parseUniqueModelId,
} from '@shared/data/types/model';
import type { Provider } from '@shared/data/types/provider';

const VERTEX_IMAGE_ADAPTER_FAMILIES = new Set(['google', 'vertex', 'vertexai', 'google-vertex']);
const VERTEX_GOOGLE_ENDPOINT = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;

/** Accept bare IDs and Google publisher resources from saved or discovered models. */
export function resolveVertexImageModel(id: string) {
  const modelId = id
    .trim()
    .replace(
      /^(?:(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/google\/models\/|models\/|google\/)/,
      '',
    )
    .replace(/^(gemini|imagen)-(\d+)-(\d+)-/, '$1-$2.$3-')
    .replace(/^gemini-nano-banana-2-1$/, 'gemini-nano-banana-2.1');
  if (/^gemini-(?:(?:\d[\w.-]*-image)(?:-[\w.-]+)?|nano-banana-[\w.-]+)$/.test(modelId))
    return { modelId, family: 'gemini' as const };
  if (/^imagen-\d+(?:\.\d+)?(?:-(?:fast|ultra))?-generate-[\w.-]+$/.test(modelId))
    return { modelId, family: 'imagen' as const };
  return undefined;
}

export function supportsVertexImageEndpoint(
  provider: Pick<Provider, 'defaultChatEndpoint' | 'endpointConfigs'>,
  endpointType?: EndpointType,
): boolean {
  const configured = provider.endpointConfigs?.[VERTEX_GOOGLE_ENDPOINT];
  return (
    (endpointType === undefined || endpointType === VERTEX_GOOGLE_ENDPOINT) &&
    (endpointType === VERTEX_GOOGLE_ENDPOINT ||
      configured != null ||
      !provider.defaultChatEndpoint ||
      provider.defaultChatEndpoint === VERTEX_GOOGLE_ENDPOINT) &&
    (!configured?.adapterFamily || VERTEX_IMAGE_ADAPTER_FAMILIES.has(configured.adapterFamily))
  );
}

export function isRealtimeModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.REALTIME);
}

export const isReasoningModel = (model: Model): boolean =>
  model.capabilities.includes(MODEL_CAPABILITY.REASONING) || model.reasoning != null;

export const getBaseModelName = (id: string, delimiter = '/'): string => {
  const parts = id.split(delimiter);
  return parts[parts.length - 1] ?? id;
};

export const getLowerBaseModelName = (id: string, delimiter = '/'): string => {
  const normalizedId = id.toLowerCase().startsWith('accounts/fireworks/models/')
    ? id.replace(/(\d)p(?=\d)/g, '$1.')
    : id;

  let baseModelName = getBaseModelName(normalizedId, delimiter).toLowerCase();
  if (baseModelName.endsWith(':free')) baseModelName = baseModelName.replace(':free', '');
  if (baseModelName.endsWith('(free)')) baseModelName = baseModelName.replace('(free)', '');
  if (baseModelName.endsWith(':cloud')) baseModelName = baseModelName.replace(':cloud', '');
  return baseModelName;
};

/**
 * Derive the model-list group from an API model ID.
 *
 * Provider-prefixed IDs use the provider segment (`openai/gpt-4o` → `openai`);
 * flat IDs use their family prefix (`deepseek-v4-pro` → `deepseek`).
 */
export function deriveModelGroupName(modelId: string): string | undefined {
  const normalizedId = modelId.trim();
  const pathParts = normalizedId.split('/');
  if (pathParts.length > 1) {
    return pathParts[0]?.trim() || undefined;
  }

  const familyName = normalizedId.split('-')[0]?.trim();
  return familyName && familyName !== normalizedId ? familyName : undefined;
}

function getRawModelId(model: Model): string {
  return model.modelId || (model.id ? parseUniqueModelId(model.id).modelId : '');
}

function getSamplingModelId(model: Model): string {
  return getLowerBaseModelName(model.apiModelId || getRawModelId(model));
}

export const isDeepSeekModel = (model?: Model): boolean => {
  if (!model) return false;
  if (VENDOR_PATTERNS.deepseek.test(getLowerBaseModelName(getRawModelId(model), '/'))) return true;
  if (model.providerId === 'deepseek') return true;
  return model.name ? VENDOR_PATTERNS.deepseek.test(model.name.toLowerCase()) : false;
};

export const isClaude47SeriesModel = (model: Model): boolean => {
  const id = getLowerBaseModelName(getRawModelId(model), '/');
  return /(?:anthropic\.)?claude-opus-4[.-]7(?:[@\-:][\w\-:]+)?$/i.test(id);
};

/** Drop the trailing Claude context marker before matching the model family. */
export function stripClaudeContextMarker(apiModelId: string): string {
  return apiModelId.trimEnd().replace(/\s*\[[^\]]+\]$/, '');
}

export const isClaudeFixedSamplingModel = (model: Model): boolean => {
  const rawId = model.apiModelId || getRawModelId(model);
  const id = getLowerBaseModelName(stripClaudeContextMarker(rawId).trimStart());
  return /(?:^|\.)(?:anthropic\.)?claude-(?:opus-4[.-](?:[7-9]|1\d)|(?:opus|sonnet|haiku|fable|mythos)-[5-9](?:[.-]\d+)?|(?:fable|mythos)-(?:latest|preview))(?:[@:-][\w:-]+)?$/.test(
    id,
  );
};

export const isMaxTemperatureOneModel = (model: Model): boolean => {
  const max =
    model.parameters?.temperature?.range?.max ??
    model.parameters?.temperature?.max ??
    model.parameterSupport?.temperature?.range?.max ??
    model.parameterSupport?.temperature?.max;
  if (max !== undefined) return max <= 1;
  const id = getSamplingModelId(model);
  return (
    id.startsWith('claude') || id.includes('glm') || id.includes('kimi') || id.includes('moonshot')
  );
};

export const isGeminiModel = (model: Model): boolean =>
  VENDOR_PATTERNS.gemini.test(getSamplingModelId(model));

export const isGemini3Model = (model: Model): boolean => {
  const id = getSamplingModelId(model);
  return id.includes('gemini-3') || id === 'gemini-flash-latest' || id === 'gemini-pro-latest';
};

export const isGemini4Model = (model: Model): boolean =>
  /^gemini-4(?:[.-]|$)/.test(getSamplingModelId(model));

export const isQwenModel = (model: Model): boolean =>
  VENDOR_PATTERNS.qwen.test(getSamplingModelId(model));

export const isSupportTemperatureModel = (model: Model): boolean =>
  !isGemini4Model(model) &&
  model.parameters?.temperature?.supported !== false &&
  model.parameterSupport?.temperature?.supported !== false;

export const isSupportTopPModel = (model: Model): boolean =>
  !isGemini4Model(model) &&
  model.parameters?.topP?.supported !== false &&
  model.parameterSupport?.topP?.supported !== false;
