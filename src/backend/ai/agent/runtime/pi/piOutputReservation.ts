import type { Api } from '@earendil-works/pi-ai';

import type { PiModelLimitSource, PiOutputPolicy } from './piModelTypes';

export const DEFAULT_PI_OUTPUT_RESERVATION_TOKENS = 65_536;
/** Protocol-required fallback when Anthropic Messages has no known max output limit. */
export const DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS = 32_000;
export const MIN_PI_CONTEXT_OUTPUT_TOKENS = 1_024;
export const MIN_ANTHROPIC_ANSWER_TOKENS = 1_024;
export const MIN_ANTHROPIC_THINKING_BUDGET = 1_024;
export const OPENAI_RESPONSES_MIN_OUTPUT_TOKENS = 16;

const PI_CONTEXT_SAFETY_TOKENS = 4_096;
const PI_CONTEXT_SAFETY_RATIO = 0.15;
const PI_MIN_OUTPUT_WITH_RATIO_MARGIN = 32_768;

export function positiveTokenCount(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Local compaction headroom only; never used to cap the wire request's output tokens. */
export function resolvePiConversationOutputBudget(ceiling: number, contextWindow: number): number {
  return Math.min(
    ceiling,
    Math.min(DEFAULT_PI_OUTPUT_RESERVATION_TOKENS, Math.max(1, Math.floor(contextWindow / 4))),
  );
}

/** Window-sized capabilities need a bounded default reservation, not a smaller model capability. */
export function resolvePiOutputReservation(
  ceiling: number,
  contextWindow: number | undefined,
  explicitMaxTokens?: number,
): number {
  if (explicitMaxTokens !== undefined) return explicitMaxTokens;
  if (
    Number.isInteger(ceiling) &&
    ceiling > 0 &&
    contextWindow !== undefined &&
    Number.isInteger(contextWindow) &&
    contextWindow > 0 &&
    ceiling >= contextWindow
  ) {
    return Math.min(ceiling, DEFAULT_PI_OUTPUT_RESERVATION_TOKENS);
  }
  return ceiling;
}

export function isPiResponsesApi(api: Api): boolean {
  return (
    api === 'openai-responses' ||
    api === 'azure-openai-responses' ||
    api === 'openai-codex-responses'
  );
}

/** Single decision point for whether and how much output limit to send on the wire. */
export function resolvePiOutputPolicy(input: {
  api: Api;
  configuredMaxOutputTokens?: number;
  maxOutputTokensSource?: PiModelLimitSource;
  configuredContextWindow?: number;
  requestedMaxTokens?: number;
  isOpenRouter?: boolean;
}): PiOutputPolicy {
  const configuredMax = positiveTokenCount(input.configuredMaxOutputTokens);
  const configuredWindow = positiveTokenCount(input.configuredContextWindow);
  const requested = positiveTokenCount(input.requestedMaxTokens);

  if (requested !== undefined) {
    const maxTokens = configuredMax !== undefined ? Math.min(requested, configuredMax) : requested;
    return { mode: 'limit', maxTokens, source: 'request' };
  }

  if (configuredMax !== undefined) {
    const isWindowSized = configuredWindow !== undefined && configuredMax >= configuredWindow;
    if (isWindowSized) {
      if (configuredMax > DEFAULT_PI_OUTPUT_RESERVATION_TOKENS) {
        return {
          mode: 'limit',
          maxTokens: DEFAULT_PI_OUTPUT_RESERVATION_TOKENS,
          source: 'reservation',
        };
      }
      return {
        mode: 'limit',
        maxTokens: configuredMax,
        source: input.maxOutputTokensSource === 'configured' ? 'configured' : 'catalog',
      };
    }

    if (input.maxOutputTokensSource === 'configured') {
      return { mode: 'limit', maxTokens: configuredMax, source: 'configured' };
    }

    if (input.isOpenRouter && configuredMax > DEFAULT_PI_OUTPUT_RESERVATION_TOKENS) {
      return {
        mode: 'limit',
        maxTokens: DEFAULT_PI_OUTPUT_RESERVATION_TOKENS,
        source: 'reservation',
      };
    }

    return { mode: 'limit', maxTokens: configuredMax, source: 'catalog' };
  }

  if (input.api === 'anthropic-messages') {
    return {
      mode: 'limit',
      maxTokens: DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS,
      source: 'anthropic-fallback',
    };
  }

  return { mode: 'omit' };
}

export type PiContextOutputFit =
  | { status: 'ok'; maxTokens: number; clamped: boolean }
  | {
      status: 'insufficient_context';
      available: number;
      minimumRequired: number;
      estimatedInput: number;
      contextWindow: number;
    };

/**
 * Fit a target wire output cap into a confirmed context window without using synthetic defaults
 * or silently sending a tiny cap like 1/16 tokens when input has exhausted the window.
 */
export function fitPiOutputTokensToContext(input: {
  targetMaxTokens: number;
  configuredContextWindow?: number;
  estimatedInputTokens: number;
}): PiContextOutputFit {
  const contextWindow = positiveTokenCount(input.configuredContextWindow);
  if (contextWindow === undefined) {
    return { status: 'ok', maxTokens: input.targetMaxTokens, clamped: false };
  }

  const estimatedInput = Math.max(0, Math.ceil(input.estimatedInputTokens));
  const fixedSafety = Math.min(PI_CONTEXT_SAFETY_TOKENS, Math.floor(contextWindow / 8));
  const ratioMargin = Math.max(fixedSafety, Math.ceil(estimatedInput * PI_CONTEXT_SAFETY_RATIO));
  let room = contextWindow - estimatedInput - ratioMargin;
  if (room < PI_MIN_OUTPUT_WITH_RATIO_MARGIN) {
    room = Math.min(PI_MIN_OUTPUT_WITH_RATIO_MARGIN, contextWindow - estimatedInput - fixedSafety);
  }
  const available = Math.floor(room);
  const minimumRequired = Math.min(input.targetMaxTokens, MIN_PI_CONTEXT_OUTPUT_TOKENS);
  if (available < minimumRequired) {
    return {
      status: 'insufficient_context',
      available: Math.max(0, available),
      minimumRequired,
      estimatedInput,
      contextWindow,
    };
  }
  const maxTokens = Math.min(input.targetMaxTokens, available);
  return { status: 'ok', maxTokens, clamped: maxTokens < input.targetMaxTokens };
}

/** Ensure manual Anthropic thinking budgets always leave MIN_ANTHROPIC_ANSWER_TOKENS for the reply. */
export function clampAnthropicManualThinkingPayload(
  payload: Record<string, unknown>,
  maxTokens: number,
): Record<string, unknown> {
  const thinking = payload.thinking;
  if (
    !thinking ||
    typeof thinking !== 'object' ||
    Array.isArray(thinking) ||
    (thinking as Record<string, unknown>).type !== 'enabled'
  ) {
    return payload;
  }
  const record = thinking as Record<string, unknown>;
  if (typeof record.budget_tokens !== 'number' || !Number.isFinite(record.budget_tokens)) {
    return payload;
  }
  const maximumBudget = maxTokens - MIN_ANTHROPIC_ANSWER_TOKENS;
  if (maximumBudget < MIN_ANTHROPIC_THINKING_BUDGET) {
    const next = { ...payload };
    delete next.thinking;
    return next;
  }
  if (record.budget_tokens <= maximumBudget) return payload;
  return {
    ...payload,
    thinking: { ...record, budget_tokens: Math.floor(maximumBudget) },
  };
}
