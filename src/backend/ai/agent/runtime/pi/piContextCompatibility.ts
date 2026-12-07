import { VENDOR_PATTERNS } from '@cherrystudio/provider-registry';
import {
  getLowerBaseModelName,
  isDeepSeekModel,
  isGeminiModel,
} from '@cherrystudio/universal/utils/model';
import type {
  Api,
  AssistantMessage,
  Model as PiModel,
  TranscriptContext,
} from '@earendil-works/pi-ai';

import type { Model } from '@/shared/data/types/model';

const ANTHROPIC_THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const ANTHROPIC_THINKING_BINDING_MODEL =
  /^claude-(?:(?:opus|sonnet|haiku)-5-5|(?:fable|mythos)-5-[12])(?:-\d{8})?$/;

type CompatibilityModel = Pick<PiModel<Api>, 'api' | 'baseUrl' | 'id' | 'provider'>;

export function applyPiContextCompatibility(
  context: TranscriptContext,
  model: CompatibilityModel,
  catalogModel?: Model,
  providerId?: string,
): TranscriptContext {
  if (model.api !== 'openai-responses') return context;

  const stripThinking = isHuggingFace(model, providerId);
  const reorderTools =
    isDeepSeekModel(catalogModel) ||
    VENDOR_PATTERNS.deepseek.test(getLowerBaseModelName(model.id ?? ''));
  if (!stripThinking && !reorderTools) return context;

  const messages = context.messages.map((message, index, history) => {
    if (message.role !== 'assistant') return message;
    let content = stripThinking
      ? message.content.filter((part) => part.type !== 'thinking')
      : message.content;
    if (reorderTools && history[index + 1]?.role === 'toolResult') {
      const resultIds = new Set<string>();
      for (let next = index + 1; next < history.length; next++) {
        const result = history[next];
        if (result.role !== 'toolResult') break;
        resultIds.add(result.toolCallId);
      }
      content = orderDeepSeekToolCalls(content, resultIds);
    }
    return content === message.content ? message : { ...message, content };
  });
  return { ...context, messages };
}

function orderDeepSeekToolCalls(
  content: AssistantMessage['content'],
  resultIds: ReadonlySet<string>,
): AssistantMessage['content'] {
  const lastText = content.findLastIndex((part) => part.type === 'text' && part.text.length > 0);
  if (lastText <= 0) return content;

  // Pi's toolCall blocks represent local calls. Server tool events use separate records.
  const beforeText = content.slice(0, lastText);
  const calls = new Set(
    beforeText.filter((part) => part.type === 'toolCall' && resultIds.has(part.id)),
  );
  if (calls.size === 0) return content;
  return [
    ...beforeText.filter((part) => !calls.has(part)),
    content[lastText],
    ...calls,
    ...content.slice(lastText + 1),
  ];
}

export function applyPiRequestCompatibility(
  payload: unknown,
  model: CompatibilityModel,
  catalogModel?: Model,
  providerId?: string,
): unknown {
  if (!isRecord(payload)) return payload;

  if (isPiGeminiChat(model, catalogModel) && Array.isArray(payload.messages)) {
    return { ...payload, messages: payload.messages.map(replayGeminiToolSignatures) };
  }

  if (model.api === 'anthropic-messages') return bindAnthropicThinking(payload, model);

  if (
    model.api === 'openai-responses' &&
    isHuggingFace(model, providerId) &&
    Array.isArray(payload.input)
  ) {
    const input = payload.input.filter((item) => !isRecord(item) || item.type !== 'reasoning');
    if (input.length !== payload.input.length) return { ...payload, input };
  }
  return payload;
}

export function isPiGeminiChat(
  model: Pick<CompatibilityModel, 'api' | 'id'>,
  catalogModel?: Model,
): boolean {
  return (
    model.api === 'openai-completions' &&
    (catalogModel
      ? isGeminiModel(catalogModel)
      : VENDOR_PATTERNS.gemini.test(getLowerBaseModelName(model.id ?? '')))
  );
}

function replayGeminiToolSignatures(message: unknown): unknown {
  if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.tool_calls)) {
    return message;
  }
  let hasSignedCall = false;
  const toolCalls = message.tool_calls.map((call) => {
    if (!isRecord(call) || call.type !== 'function') return call;
    const extra = isRecord(call.extra_content) ? call.extra_content : {};
    const google = isRecord(extra.google) ? extra.google : {};
    if (isNonEmptyString(google.thought_signature)) {
      hasSignedCall = true;
      return call;
    }
    if (hasSignedCall) return call;
    // A replay placeholder on the first unsigned call also covers later parallel siblings.
    hasSignedCall = true;
    return {
      ...call,
      extra_content: {
        ...extra,
        google: { ...google, thought_signature: 'skip_thought_signature_validator' },
      },
    };
  });
  return { ...message, tool_calls: toolCalls };
}

function bindAnthropicThinking(
  payload: Record<string, unknown>,
  model: CompatibilityModel,
): Record<string, unknown> {
  const { thinking, messages } = payload;
  if (
    isRecord(thinking) &&
    (thinking.type === 'disabled' || thinking.type === 'between_tools') &&
    Object.hasOwn(thinking, 'block_binding')
  ) {
    const cleanThinking = { ...thinking };
    delete cleanThinking.block_binding;
    return { ...payload, thinking: cleanThinking };
  }

  const wireModelId = typeof payload.model === 'string' ? payload.model : model.id;
  if (
    model.provider !== 'anthropic' ||
    !ANTHROPIC_THINKING_BINDING_MODEL.test(wireModelId) ||
    !isAnthropicOrigin(model.baseUrl) ||
    (thinking !== undefined &&
      (!isRecord(thinking) ||
        thinking.type !== 'adaptive' ||
        thinking.block_binding !== undefined)) ||
    !Array.isArray(messages) ||
    !messages.some(hasAnthropicThinkingCredential)
  ) {
    return payload;
  }

  const betas: unknown[] = Array.isArray(payload.betas) ? payload.betas : [];
  return {
    ...payload,
    thinking: {
      ...(isRecord(thinking) ? thinking : {}),
      type: 'adaptive',
      block_binding: { prefix_mismatch_behavior: 'drop_block' },
    },
    betas: [...new Set([...betas, ANTHROPIC_THINKING_BINDING_BETA])],
  };
}

function isAnthropicOrigin(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin === 'https://api.anthropic.com';
  } catch {
    return false;
  }
}

function hasAnthropicThinkingCredential(message: unknown): boolean {
  return (
    isRecord(message) &&
    message.role === 'assistant' &&
    Array.isArray(message.content) &&
    message.content.some(
      (block) =>
        isRecord(block) &&
        ((block.type === 'thinking' && isNonEmptyString(block.signature)) ||
          (block.type === 'redacted_thinking' && isNonEmptyString(block.data))),
    )
  );
}

function isHuggingFace(model: CompatibilityModel, providerId?: string): boolean {
  return model.provider === 'huggingface' || providerId === 'huggingface';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
