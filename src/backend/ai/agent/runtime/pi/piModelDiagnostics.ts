import type { Api, AssistantMessage, TranscriptContext } from '@earendil-works/pi-ai';
import { estimateContextTokens } from '@earendil-works/pi-ai/utils/estimate';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import { getCurrentTools } from '@earendil-works/pi-ai/utils/transcript';

import type { PiCompactionDecision } from '@/backend/utils/diagnosticTrace';
import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import { classifyAiFailureReason } from '@/shared/utils/aiFailure';
import { diagnosticModelIdentifier } from '@/shared/utils/diagnosticIdentifier';
import {
  diagnosticResponsesRequestOption,
  summarizeMessageRoles,
  summarizeResponsesRequestParameters,
} from '@/shared/utils/providerDiagnostics';

import { traceErrorAttributes, type TraceAttributes } from '../../../observability';
import type { PiOverflowCompactionPlan } from './piCompaction';
import { readPiTerminalError } from './piModelError';
import type { PiModelResolution, PiOutputPolicy } from './piModelTypes';

export type PiModelFailureStage = 'configuration' | 'model_resolution' | 'stream';

/** Classify the original failure before projecting only safe fields into diagnostics. */
export function piModelErrorAttributes(
  error: unknown,
  stage: PiModelFailureStage,
): TraceAttributes {
  return {
    ...traceErrorAttributes(error),
    'error.stage': stage,
    'error.category': classifyAiFailureReason(normalizeAiError(error)),
  };
}

export function piModelTerminalErrorAttributes(message: AssistantMessage): TraceAttributes {
  const error = readPiTerminalError(message);
  if (!error) return {};
  return {
    ...traceErrorAttributes({
      name: error.name,
      code: error.code,
      context: error.context,
      message: error.message,
      // Use Pi's existing classifier, including its quota and cancellation rules.
      retryable: isRetryableAssistantError(message),
      origin: 'provider',
    }),
    'error.stage': 'stream',
    'error.category': classifyAiFailureReason(error),
    'error.retry_scope': 'automatic',
  };
}

export function piCompactionDecisionAttributes(plan: PiOverflowCompactionPlan): TraceAttributes {
  const keepRecentBytes = typeof plan === 'object' ? plan.keepRecentBytes : undefined;
  let decision: PiCompactionDecision = 'delegate';
  if (plan === false) decision = 'attachment_too_large';
  else if (plan === 'no-overflow') decision = 'no_overflow';
  else if (typeof plan === 'object')
    decision = keepRecentBytes === undefined ? 'context_length' : 'payload_too_large';
  return {
    'pi.compaction.decision': decision,
    'pi.compaction.keep_recent_bytes': keepRecentBytes,
  };
}

/** Reuse Pi's context estimate; it is not the provider's measured input token count. */
export function piModelRequestAttributes(
  {
    model,
    maxInputTokens,
    configuredContextWindow,
    contextWindowSource,
    configuredMaxOutputTokens,
    maxOutputTokensSource,
  }: Pick<
    PiModelResolution,
    | 'model'
    | 'maxInputTokens'
    | 'configuredContextWindow'
    | 'contextWindowSource'
    | 'configuredMaxOutputTokens'
    | 'maxOutputTokensSource'
  >,
  context: TranscriptContext,
  outputPolicyOrMaxTokens: PiOutputPolicy | number,
): TraceAttributes {
  try {
    const estimate = estimateContextTokens(context);
    const policy: PiOutputPolicy =
      typeof outputPolicyOrMaxTokens === 'number'
        ? { mode: 'limit', maxTokens: outputPolicyOrMaxTokens, source: 'request' }
        : outputPolicyOrMaxTokens;
    const resolvedContextWindowSource =
      contextWindowSource ?? (configuredContextWindow !== undefined ? 'catalog' : undefined);
    const resolvedMaxOutputSource =
      maxOutputTokensSource ?? (configuredMaxOutputTokens !== undefined ? 'catalog' : undefined);
    const reportedMaxOutputTokens =
      maxOutputTokensSource === 'unknown'
        ? undefined
        : (configuredMaxOutputTokens ?? model.maxTokens);
    const reportedContextWindow =
      contextWindowSource === 'unknown'
        ? undefined
        : (configuredContextWindow ?? model.contextWindow);
    return {
      'gen_ai.model.context_window': reportedContextWindow,
      ...(resolvedContextWindowSource !== undefined
        ? { 'gen_ai.model.context_window_source': resolvedContextWindowSource }
        : {}),
      'gen_ai.model.max_input_tokens': maxInputTokens,
      'gen_ai.model.max_output_tokens': reportedMaxOutputTokens,
      ...(resolvedMaxOutputSource !== undefined
        ? { 'gen_ai.model.max_output_tokens_source': resolvedMaxOutputSource }
        : {}),
      'gen_ai.request.output_budget_tokens': policy.mode === 'limit' ? policy.maxTokens : undefined,
      'gen_ai.request.output_budget_source': policy.mode === 'limit' ? policy.source : 'omitted',
      'gen_ai.request.estimated_input_tokens': estimate.tokens,
      'gen_ai.request.estimate_source':
        estimate.lastUsageIndex === null ? 'pi_estimate' : 'pi_usage_and_estimate',
      'gen_ai.request.message_count': context.messages.length,
      'gen_ai.request.tool_count': getCurrentTools(context.messages).length,
    };
  } catch {
    // Diagnostics cannot turn an otherwise usable request into a failure.
    return {};
  }
}

function summarizeGoogleSafetySettings(
  config: Record<string, unknown> | undefined,
): 'block_none' | 'custom' | 'omitted' {
  const settings = config?.safetySettings;
  if (!Array.isArray(settings) || settings.length === 0) return 'omitted';
  const allBlockNone = settings.every(
    (entry) =>
      entry !== null &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).threshold === 'BLOCK_NONE',
  );
  return allBlockNone ? 'block_none' : 'custom';
}

/** Project bounded protocol facts after application payload transforms. */
export function piModelPayloadAttributes(
  payload: unknown,
  api: Api,
  options?: { outputContextClamped?: boolean },
): TraceAttributes {
  if (!payload || typeof payload !== 'object') return {};
  const body = payload as Record<string, unknown>;
  const isResponses =
    api === 'openai-responses' ||
    api === 'azure-openai-responses' ||
    api === 'openai-codex-responses';
  const config =
    body.config && typeof body.config === 'object'
      ? (body.config as Record<string, unknown>)
      : undefined;
  const field =
    api === 'google-generative-ai' || api === 'google-vertex'
      ? 'config.maxOutputTokens'
      : isResponses
        ? 'max_output_tokens'
        : api === 'openai-completions' && body.max_completion_tokens !== undefined
          ? 'max_completion_tokens'
          : 'max_tokens';
  const limit = field === 'config.maxOutputTokens' ? config?.maxOutputTokens : body[field];
  const model = diagnosticModelIdentifier(body.model);
  return {
    'gen_ai.request.message_roles': summarizeMessageRoles(
      body.messages ?? body.contents ?? body.input,
    ),
    ...(typeof body.model === 'string' && {
      'gen_ai.request.model': model,
      'gen_ai.request.model_omitted': model === undefined ? true : undefined,
    }),
    ...(api === 'openai-completions' && {
      'gen_ai.request.reasoning.effort': diagnosticResponsesRequestOption(
        'gen_ai.request.reasoning.effort',
        body.reasoning_effort,
      ),
    }),
    ...((api === 'google-generative-ai' || api === 'google-vertex') && {
      'gen_ai.request.safety_settings': summarizeGoogleSafetySettings(config),
    }),
    ...(isResponses
      ? summarizeResponsesRequestParameters(body)
      : { 'gen_ai.request.max_tokens': typeof limit === 'number' ? limit : undefined }),
    'gen_ai.request.max_tokens_field': limit === undefined ? 'omitted' : field,
    ...(options?.outputContextClamped !== undefined
      ? { 'gen_ai.request.output_context_clamped': options.outputContextClamped }
      : {}),
  };
}
