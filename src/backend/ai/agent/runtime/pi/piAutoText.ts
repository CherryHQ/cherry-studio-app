import type { Api, AssistantMessageEvent, Model, SimpleStreamOptions } from '@earendil-works/pi-ai';

import { raceAbort } from '@/backend/utils/raceAbort';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudAutoPolicyPort,
} from '@/shared/contracts/cloud';
import {
  buildAutoModelTurnPlan,
  cloudModelUseForAutoAction,
  estimateAutoTextTokens,
  mapReasoningEffortToAutoPreference,
} from '@/shared/contracts/cloudAutoRouter';

import type { RuntimeModel, RuntimeTextGenerator, RuntimeUsageReport } from '../types';
import { createAutoModelFallbackStream } from './piAutoModelFallback';
import { protectPiDurableStream } from './piDurableStream';
import type { PiModelResolution, PiRuntimeDependencies } from './piModelTypes';
import { positiveTokenCount } from './piOutputReservation';

export async function createPiAutoTextStream({
  dependencies,
  cloud,
  request,
  requestId,
  signal,
  buildContext,
  resolveReasoningLevel,
  onSecrets,
  onModelChange,
  onLocked,
  onUsage,
}: {
  dependencies: PiRuntimeDependencies;
  cloud: CloudAutoPolicyPort | undefined;
  request: Parameters<RuntimeTextGenerator['generateText']>[0];
  requestId: string;
  signal: AbortSignal;
  buildContext: (model: Model<Api>) => Parameters<PiModelResolution['streamFn']>[1];
  resolveReasoningLevel: (resolved: PiModelResolution) => SimpleStreamOptions['reasoning'];
  onSecrets: (values: readonly string[]) => void;
  onModelChange: (model: RuntimeModel) => void;
  onLocked: (model: RuntimeModel, resolved: PiModelResolution) => void;
  onUsage?: (report: RuntimeUsageReport) => Promise<void> | void;
}): Promise<AsyncIterable<AssistantMessageEvent>> {
  if (!cloud) {
    throw new Error('Cherry Cloud auto model policy is unavailable.');
  }
  if (cloud.refreshAutoPolicy) {
    await raceAbort(cloud.refreshAutoPolicy('if-stale'), signal);
  }
  const cloudState = cloud.getState();
  if (!cloudState.autoPolicy?.enabled) {
    throw new Error('Cherry Cloud auto model is currently unavailable.');
  }
  const actionKind = request.autoModelAction ?? 'quick_action';
  const cloudUse = cloudModelUseForAutoAction(actionKind);
  const sendsImages = Boolean(
    request.messages?.some((m) => m.role === 'user' && Boolean(m.images?.length)),
  );
  const estimatedInputTokens = request.messages?.length
    ? request.messages.reduce(
        (sum, m) =>
          sum +
          estimateAutoTextTokens(m.content) +
          (m.role === 'user' ? (m.images?.length ?? 0) * 512 : 0),
        0,
      )
    : estimateAutoTextTokens(request.instructions) + estimateAutoTextTokens(request.text);
  const plan = buildAutoModelTurnPlan({
    policy: cloudState.autoPolicy,
    cloudState,
    identityKey: cloud.getAutoIdentityKey?.() ?? 'guest',
    requirements: {
      actionKind,
      estimatedInputTokens,
      ...(request.options.maxOutputTokens !== undefined
        ? { maxOutputTokens: request.options.maxOutputTokens }
        : {}),
      sendsImages,
      sendsFiles: false,
      hasTools: false,
      reasoningPreference: mapReasoningEffortToAutoPreference(request.options.reasoningEffort),
    },
  });
  if (plan.attempts.length === 0) {
    throw new Error('No Cherry Cloud auto model candidate satisfies the requirements.');
  }
  const firstAttempt = plan.attempts[0]!;
  const placeholderModel = {
    api: 'openai-completions',
    id: CLOUD_AUTO_MODEL_ID,
    name: plan.autoDisplayName,
    provider: CLOUD_PROVIDER_ID,
    baseUrl: '',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: firstAttempt.contextWindow,
    maxTokens: firstAttempt.maxOutputTokens,
  } satisfies Model<Api>;

  const requestedMaxTokens = positiveTokenCount(request.options.maxOutputTokens);
  return createAutoModelFallbackStream({
    plan,
    placeholderModel,
    signal,
    account: cloudState.account,
    startAttempt: async (attempt, attemptSignal) => {
      const candidateModel: RuntimeModel = {
        providerId: CLOUD_PROVIDER_ID,
        modelId: attempt.modelId,
      };
      const resolved = await raceAbort(
        dependencies.resolveModel(
          candidateModel,
          request.options,
          requestId,
          undefined,
          attemptSignal,
          cloudUse,
        ),
        attemptSignal,
      );
      onSecrets(resolved.redactionValues);
      onModelChange(candidateModel);
      const startedAt = Date.now();
      const stream = await raceAbort(
        resolved.streamFn(resolved.model, buildContext(resolved.model), {
          signal: attemptSignal,
          sessionId: requestId,
          reasoning: resolveReasoningLevel(resolved),
          ...(requestedMaxTokens !== undefined ? { maxTokens: requestedMaxTokens } : {}),
          temperature: request.options.temperature,
        }),
        attemptSignal,
      );
      return {
        resolution: resolved,
        startedAt,
        stream: protectPiDurableStream(
          stream,
          resolved.model,
          resolved.redactionValues,
          attemptSignal,
        ),
      };
    },
    callbacks: {
      onModelUnavailable: () => {
        void cloud.refreshAutoPolicy?.('manual').catch(() => {});
      },
      onLocked: (attempt, resolved) => {
        onLocked({ providerId: CLOUD_PROVIDER_ID, modelId: attempt.modelId }, resolved);
      },
      onUsage: async (_attempt, resolved, usage, metrics) => {
        await onUsage?.({
          requestId,
          context: resolved.usageContext,
          usage,
          completedAt: Date.now(),
          metrics,
        });
      },
    },
  });
}
