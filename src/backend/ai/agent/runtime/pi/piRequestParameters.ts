import { resolveReasoningInvocation } from '@cherrystudio/ai-runtime/utils';
import {
  REASONING_FORMAT_PROFILES,
  REASONING_WIRE_TARGETS,
  type ReasoningWireProfile,
} from '@cherrystudio/provider-registry';
import {
  getLowerBaseModelName,
  isClaudeFixedSamplingModel,
  isGemini3Model,
  isGemini4Model,
  isMaxTemperatureOneModel,
  isQwenModel,
  isSupportTemperatureModel,
  isSupportTopPModel,
} from '@cherrystudio/universal/utils/model';

import type { Model } from '@/shared/data/types/model';

import type { RuntimeOptions } from '../types';
import type { SupportedPiApi } from './piApiAdapters';

const BUILTIN_GEMINI_PROVIDER_IDS = new Set(['gemini', 'google']);

export const GEMINI_DEFAULT_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
] as const;

export type PiRequestParameters = {
  model: Model;
  providerId?: string;
  profile: ReasoningWireProfile;
  selection: RuntimeOptions['reasoningEffort'];
  summary?: string;
  serviceTier?: string;
  serviceTierKey?: string;
};

/** Translate the registry's reasoning vocabulary at Pi's final provider-payload boundary. */
export function applyPiRequestParameters(
  payload: unknown,
  api: SupportedPiApi,
  parameters: PiRequestParameters,
  maxTokens: number | undefined,
  temperature: number | undefined,
): Record<string, unknown> {
  if (!isRecord(payload)) throw new Error('Pi produced an invalid provider request.');
  const result = {
    ...applyPiServiceTier(payload, api, parameters.serviceTier, parameters.serviceTierKey),
  };
  const blockBinding = isRecord(result.thinking) ? result.thinking.block_binding : undefined;

  // Pi infers these from model names and URLs. The selected registry profile owns them here.
  for (const key of ['reasoning', 'thinking', 'thinking_token_budget']) delete result[key];
  for (const target of REASONING_WIRE_TARGETS) {
    const path = toPiReasoningPath(api, target);
    if (path) removePath(result, path.split('.'));
  }
  removePath(result, ['config', 'thinkingConfig']);

  // Pi may add a thinking budget or over-clamp Anthropic's output cap; honor the resolved budget.
  if (
    api === 'anthropic-messages' &&
    typeof result.max_tokens === 'number' &&
    maxTokens !== undefined
  ) {
    result.max_tokens = maxTokens;
  }
  const reasoning = resolveReasoningInvocation({
    selection: parameters.selection === 'off' ? 'none' : parameters.selection,
    model: parameters.model,
    profile: parameters.profile,
    maxTokens,
    assistantSummary: parameters.summary,
  });
  for (const { target, value } of reasoning.emissions) {
    const path = toPiReasoningPath(api, target);
    if (!path) continue;
    setPath(
      result,
      path.split('.'),
      target === 'thinkingConfig.thinkingLevel' && typeof value === 'string'
        ? value.toUpperCase()
        : value,
    );
  }
  if (
    api === 'anthropic-messages' &&
    isRecord(result.thinking) &&
    result.thinking.type === 'adaptive' &&
    blockBinding !== undefined
  ) {
    result.thinking = { ...result.thinking, block_binding: blockBinding };
  }

  // An omitted reasoning field can delegate to the provider's default.
  if (
    isStandardResponsesApi(api) &&
    (!parameters.model.reasoning ||
      reasoning.kind === 'off' ||
      parameters.selection === 'none' ||
      parameters.selection === 'off')
  ) {
    removeDanglingReasoningInclude(result);
  }

  const modelId = getLowerBaseModelName(
    parameters.model.apiModelId ??
      parameters.model.modelId ??
      parameters.model.id?.split('::').at(-1) ??
      '',
  );
  const providerId = parameters.providerId ?? parameters.model.providerId;
  if (
    providerId === 'dashscope' &&
    ((api === 'openai-completions' &&
      result.enable_search === true &&
      isRecord(result.search_options) &&
      result.search_options.search_strategy === 'agent_max') ||
      (api === 'openai-responses' &&
        Array.isArray(result.tools) &&
        result.tools.some((tool) => isRecord(tool) && tool.type === 'web_extractor')))
  ) {
    // DashScope's native extractor requires thinking even when the reasoning profile delegates defaults.
    result.enable_thinking ??= true;
  }
  if (
    api === 'openai-completions' &&
    ['lmstudio', 'gpustack'].includes(providerId) &&
    /^qwen3(?:-\d|:|$)/.test(modelId) &&
    reasoning.kind !== 'omit' &&
    parameters.profile === REASONING_FORMAT_PROFILES['openai-chat'].wire &&
    Array.isArray(result.messages)
  ) {
    const suffix = reasoning.kind === 'off' ? ' /no_think' : ' /think';
    const append = (text: string) => (/\/(?:no_)?think\s*$/.test(text) ? text : text + suffix);
    result.messages = result.messages.map((message) => {
      if (!isRecord(message) || message.role !== 'user') return message;
      if (typeof message.content === 'string') {
        return { ...message, content: append(message.content) };
      }
      if (!Array.isArray(message.content)) return message;
      const content = [...message.content];
      for (let index = content.length - 1; index >= 0; index--) {
        const part = content[index];
        if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
          content[index] = { ...part, text: append(part.text) };
          break;
        }
      }
      return { ...message, content };
    });
  }

  const resolvedTemperature = resolveTemperature(parameters.model, providerId, temperature);
  const usesGoogleConfig = api === 'google-generative-ai' || api === 'google-vertex';
  const temperaturePath = usesGoogleConfig ? ['config', 'temperature'] : ['temperature'];
  const thinkingType = isRecord(result.thinking) ? result.thinking.type : undefined;
  if (
    resolvedTemperature === undefined ||
    (api === 'anthropic-messages' &&
      (thinkingType === 'enabled' ||
        thinkingType === 'adaptive' ||
        thinkingType === 'between_tools'))
  ) {
    removePath(result, temperaturePath);
  } else {
    setPath(result, temperaturePath, resolvedTemperature);
  }

  stripUnsupportedSampling(result, parameters.model, providerId);
  if (usesGoogleConfig) {
    const config = isRecord(result.config) ? { ...result.config } : {};
    stripUnsupportedSampling(config, parameters.model, providerId);
    if (
      api === 'google-generative-ai' &&
      BUILTIN_GEMINI_PROVIDER_IDS.has(providerId) &&
      config.safetySettings === undefined
    ) {
      config.safetySettings = GEMINI_DEFAULT_SAFETY_SETTINGS.map((setting) => ({ ...setting }));
    }
    if (Object.keys(config).length === 0) delete result.config;
    else result.config = config;
  }
  return result;
}

/** Pi's Responses adapters also read the stream option for usage pricing. */
export function applyPiServiceTier<T>(
  payload: T,
  api: SupportedPiApi,
  serviceTier: string | undefined,
  wireKey = 'service_tier',
): T {
  if (serviceTier === undefined || !isRecord(payload)) return payload;
  const result = { ...payload, [wireKey]: serviceTier };
  if (
    wireKey !== 'service_tier' &&
    (api === 'openai-responses' || api === 'openai-codex-responses')
  ) {
    delete result.service_tier;
  }
  return result;
}

function isStandardResponsesApi(api: SupportedPiApi): boolean {
  return api === 'openai-responses' || api === 'azure-openai-responses';
}

function removeDanglingReasoningInclude(payload: Record<string, unknown>): void {
  const { reasoning, include } = payload;
  if (reasoning !== undefined || !Array.isArray(include)) return;
  const remaining = include.filter((item) => item !== 'reasoning.encrypted_content');
  if (remaining.length === include.length) return;
  if (remaining.length === 0) delete payload.include;
  else payload.include = remaining;
}

function toPiReasoningPath(api: SupportedPiApi, target: string): string | undefined {
  if (target === 'sendReasoning') return undefined;
  if (target === 'reasoningEffort') {
    return isStandardResponsesApi(api) ? 'reasoning.effort' : 'reasoning_effort';
  }
  if (target === 'reasoningSummary') return 'reasoning.summary';
  if (api === 'anthropic-messages') {
    if (target === 'effort') return 'output_config.effort';
    if (target === 'thinking.budgetTokens') return 'thinking.budget_tokens';
  }
  if (
    (api === 'google-generative-ai' || api === 'google-vertex') &&
    target.startsWith('thinkingConfig.')
  ) {
    return `config.${target}`;
  }
  return target;
}

function resolveTemperature(
  model: Model,
  providerId: string,
  temperature: number | undefined,
): number | undefined {
  if (
    temperature === undefined ||
    isGemini3Model(model) ||
    isGemini4Model(model) ||
    isClaudeFixedSamplingModel(model)
  ) {
    return undefined;
  }
  const support = model.parameters?.temperature ?? model.parameterSupport?.temperature;
  if (support?.supported === false) return undefined;
  return clampTemperature(model, providerId, temperature);
}

function clampTemperature(model: Model, providerId: string, temperature: number): number {
  const range =
    model.parameters?.temperature?.range ??
    model.parameters?.temperature ??
    model.parameterSupport?.temperature?.range ??
    model.parameterSupport?.temperature;
  const minimum = range?.min ?? 0;
  const maximum = range?.max ?? (isMaxTemperatureOneModel(model) ? 1 : 2);
  const clamped = Math.max(minimum, Math.min(temperature, maximum));
  return providerId === 'dashscope' && isQwenModel(model) && clamped >= 2 ? 1.9 : clamped;
}

function stripUnsupportedSampling(
  payload: Record<string, unknown>,
  model: Model,
  providerId: string,
): void {
  const isGemini4 = isGemini4Model(model);
  const isGeminiFixedSampling = isGemini4 || isGemini3Model(model);
  const isFixedSampling = isGeminiFixedSampling || isClaudeFixedSamplingModel(model);
  const support = model.parameterSupport;

  if (isFixedSampling || !isSupportTemperatureModel(model)) {
    delete payload.temperature;
  } else if (typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)) {
    payload.temperature = clampTemperature(model, providerId, payload.temperature);
  }

  if (isFixedSampling || !isSupportTopPModel(model)) {
    delete payload.topP;
    delete payload.top_p;
  } else {
    const storedTopP = model.parameters?.topP;
    const catalogTopP = support?.topP;
    const minimum =
      storedTopP?.range?.min ?? storedTopP?.min ?? catalogTopP?.range?.min ?? catalogTopP?.min;
    const maximum =
      storedTopP?.range?.max ?? storedTopP?.max ?? catalogTopP?.range?.max ?? catalogTopP?.max;
    for (const key of ['topP', 'top_p']) {
      const value = payload[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        payload[key] = Math.min(maximum ?? Infinity, Math.max(minimum ?? -Infinity, value));
      }
    }
  }

  if (isFixedSampling || support?.topK?.supported === false) {
    delete payload.topK;
    delete payload.top_k;
  }
  if (support?.stopSequences === false) {
    delete payload.stop;
    delete payload.stop_sequences;
    delete payload.stopSequences;
  }
  if (isGeminiFixedSampling || support?.frequencyPenalty === false) {
    delete payload.frequencyPenalty;
    delete payload.frequency_penalty;
  }
  if (isGeminiFixedSampling || support?.presencePenalty === false) {
    delete payload.presencePenalty;
    delete payload.presence_penalty;
  }
  if (isGemini4) {
    delete payload.cachedContent;
    delete payload.cached_content;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function setPath(record: Record<string, unknown>, [key, ...rest]: string[], value: unknown): void {
  if (rest.length === 0) {
    record[key] = value;
    return;
  }
  const child = isRecord(record[key]) ? { ...record[key] } : {};
  setPath(child, rest, value);
  record[key] = child;
}

function removePath(record: Record<string, unknown>, [key, ...rest]: string[]): void {
  if (rest.length === 0) {
    delete record[key];
    return;
  }
  if (!isRecord(record[key])) return;
  const child = { ...record[key] };
  removePath(child, rest);
  if (Object.keys(child).length === 0) delete record[key];
  else record[key] = child;
}
