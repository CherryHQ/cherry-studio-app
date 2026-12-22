import type {
  Api,
  Model,
  ModelThinkingLevel,
  SimpleStreamOptions,
  TranscriptContext,
} from '@earendil-works/pi-ai';
import type { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';

import type { CloudModelUse } from '@/shared/contracts/cloud';

import type { TraceSpan } from '../../../observability';
import type { RuntimeImageProcessor } from '../durableTypes';
import type {
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimeOptions,
  RuntimeUsageContext,
} from '../types';
import type { PiNativeWebTools } from './piWebTools';

export type PiStreamPayloadBudget = {
  readonly processor?: RuntimeImageProcessor;
  readonly targetPayloadBytes?: number;
  readonly lastRejectedBytes?: number;
  readonly hasCompactableHistory?: boolean;
  readonly onRequestPayloadBytes?: (bytes: number) => void;
};

export type PiReasoningEffortFallbackAction = 'omit' | 'none';

/** Provider transport shared by the durable engine and the temporary model probe. */
export type PiStreamFn = (
  model: Model<Api>,
  context: TranscriptContext,
  options?: SimpleStreamOptions & {
    reasoningEffortFallback?: PiReasoningEffortFallbackAction;
    resolveReasoningEffortFallback?: (
      wireModel: string,
      effort: string | undefined,
      hasTools: boolean,
      supportsNoneFallback?: boolean,
    ) => PiReasoningEffortFallbackAction | undefined;
    trace?: TraceSpan;
    maxPayloadBytes?: number;
    payloadBudget?: PiStreamPayloadBudget;
    outputPolicy?: PiOutputPolicy;
    reportFetchFailure?: (error: unknown) => void;
  },
) => AssistantMessageEventStream | Promise<AssistantMessageEventStream>;

export type PiModelLimitSource = 'configured' | 'catalog' | 'unknown';

export type PiOutputBudgetSource =
  | 'request'
  | 'configured'
  | 'catalog'
  | 'reservation'
  | 'anthropic-fallback'
  | 'omitted';

export type PiOutputPolicy =
  | { mode: 'omit' }
  | {
      mode: 'limit';
      maxTokens: number;
      source: Exclude<PiOutputBudgetSource, 'omitted'>;
    };

export type PiOutputLimits = {
  readonly configuredContextWindow?: number;
  readonly contextWindowSource: PiModelLimitSource;
  readonly configuredMaxOutputTokens?: number;
  readonly maxOutputTokensSource: PiModelLimitSource;
  readonly isOpenRouter?: boolean;
  readonly defaultRequestedMaxTokens?: number;
};

export type PiModelResolution = {
  defaultThinkingLevel: ModelThinkingLevel;
  maxInputTokens?: number;
  configuredContextWindow?: number;
  contextWindowSource?: PiModelLimitSource;
  configuredMaxOutputTokens?: number;
  maxOutputTokensSource?: PiModelLimitSource;
  isOpenRouter?: boolean;
  model: Model<Api>;
  redactionValues: readonly string[];
  shouldStream?: boolean;
  streamFn: PiStreamFn;
  supportsTools: boolean;
  nativeWebTools?: PiNativeWebTools;
  deepseekSafetyCheck?: boolean;
  usageContext: RuntimeUsageContext;
};

export interface PiRuntimeDependencies {
  preflightModel(model: RuntimeModel): RuntimeModelPreflight | Promise<RuntimeModelPreflight>;
  /** Native web support of the model as it would be requested now, without selecting a key. */
  nativeWebTools?(model: RuntimeModel, options: RuntimeOptions): Promise<PiNativeWebTools>;
  resolveModel(
    model: RuntimeModel,
    options: RuntimeOptions,
    sessionId: string,
    apiKeyOverride?: string,
    signal?: AbortSignal,
    cloudUse?: CloudModelUse,
  ): PiModelResolution | Promise<PiModelResolution>;
}
