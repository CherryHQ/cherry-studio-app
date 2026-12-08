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

import { stripRebuiltNestedCodemodeCalls } from './modelMessages';

const ANTHROPIC_THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const ANTHROPIC_THINKING_BINDING_MODEL =
  /^claude-(?:(?:opus|sonnet|haiku)-5-5|(?:fable|mythos)-5-[12])(?:-\d{8})?$/;
// These Pi Responses providers support replaying both the call ID and the item ID.
const OPENAI_TOOL_CALL_PROVIDERS = new Set(['openai', 'openai-codex', 'opencode']);
const AZURE_TOOL_CALL_PROVIDERS = new Set([...OPENAI_TOOL_CALL_PROVIDERS, 'azure']);

type CompatibilityModel = Pick<PiModel<Api>, 'api' | 'baseUrl' | 'id' | 'provider'>;

export function applyPiContextCompatibility(
  context: TranscriptContext,
  model: CompatibilityModel,
  catalogModel?: Model,
  providerId?: string,
): TranscriptContext {
  const strippedMessages = stripRebuiltNestedCodemodeCalls(context.messages);
  const stripped =
    strippedMessages === context.messages
      ? context
      : { ...context, messages: [...strippedMessages] };
  if (model.api === 'azure-openai-responses') {
    return AZURE_TOOL_CALL_PROVIDERS.has(model.provider)
      ? stripped
      : normalizeRebuiltResponsesToolIds(stripped);
  }
  if (model.api !== 'openai-responses') return stripped;

  const compatible = OPENAI_TOOL_CALL_PROVIDERS.has(model.provider)
    ? stripped
    : normalizeRebuiltResponsesToolIds(stripped);
  const stripThinking = isHuggingFace(model, providerId);
  const reorderTools =
    isDeepSeekModel(catalogModel) ||
    VENDOR_PATTERNS.deepseek.test(getLowerBaseModelName(model.id ?? ''));
  if (!stripThinking && !reorderTools) return compatible;

  const messages = compatible.messages.map((message, index, history) => {
    if (message.role !== 'assistant') return message;
    let content =
      stripThinking && message.content.some((part) => part.type === 'thinking')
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
  return messages.every((message, index) => message === compatible.messages[index])
    ? compatible
    : { ...compatible, messages };
}

/** Match Pi's Responses renderer when comparing IDs that will be sent to the provider. */
function normalizeResponsesIdPart(part: string): string {
  const sanitized = part.replace(/[^a-zA-Z0-9_-]/g, '_');
  const normalized = sanitized.length > 64 ? sanitized.slice(0, 64) : sanitized;
  return normalized.replace(/_+$/, '');
}

function normalizeRebuiltResponsesToolIds(context: TranscriptContext): TranscriptContext {
  // Pi sanitizes the whole composite ID for custom Responses providers. Recover the original
  // call prefix when doing so leaves it unique after Pi's sanitization.
  const liveToolCallIds = new Set<string>();
  const originalsByWireId = new Map<string, string | null>();
  const rewrites = new Map<string, string>();

  function reserve(part: string, id: string) {
    const wireId = normalizeResponsesIdPart(part);
    if (!wireId) return;
    const original = originalsByWireId.get(wireId);
    originalsByWireId.set(wireId, original === undefined || original === id ? id : null);
  }

  for (const message of context.messages) {
    if (message.role !== 'assistant') continue;
    for (const part of message.content) {
      if (part.type !== 'toolCall') continue;
      const { id } = part;
      const separator = id.indexOf('|');
      const prefix = separator < 0 ? id : id.slice(0, separator);
      reserve(prefix, id);
      if (message.api !== 'cherry') {
        liveToolCallIds.add(id);
        if (separator > 0) reserve(id, id);
      } else if (separator > 0) {
        rewrites.set(id, prefix);
      }
    }
  }
  if (rewrites.size === 0) return context;

  for (const message of context.messages) {
    if (message.role !== 'toolResult') continue;
    const id = message.toolCallId;
    // A paired rebuilt result moves with its call. Orphan and live results keep their IDs.
    if (rewrites.has(id) && !liveToolCallIds.has(id)) continue;
    reserve(id, id);
    const separator = id.indexOf('|');
    if (separator > 0) reserve(id.slice(0, separator), id);
  }
  for (const [id, prefix] of rewrites) {
    const wireId = normalizeResponsesIdPart(prefix);
    if (!wireId || liveToolCallIds.has(id) || originalsByWireId.get(wireId) !== id) {
      rewrites.delete(id);
    }
  }
  if (rewrites.size === 0) return context;

  const messages = context.messages.map((message) => {
    if (message.role === 'toolResult') {
      const callId = rewrites.get(message.toolCallId);
      return callId === undefined ? message : { ...message, toolCallId: callId };
    }
    if (message.role !== 'assistant' || message.api !== 'cherry') return message;
    let changed = false;
    const content = message.content.map((part) => {
      if (part.type !== 'toolCall') return part;
      const callId = rewrites.get(part.id);
      if (callId === undefined) return part;
      changed = true;
      return { ...part, id: callId };
    });
    return changed ? { ...message, content } : message;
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
