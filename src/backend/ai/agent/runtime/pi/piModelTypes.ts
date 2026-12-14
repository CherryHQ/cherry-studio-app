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

/** Provider transport shared by the durable engine and the temporary model probe. */
export type PiStreamFn = (
  model: Model<Api>,
  context: TranscriptContext,
  options?: SimpleStreamOptions & {
    trace?: TraceSpan;
    maxPayloadBytes?: number;
    payloadBudget?: PiStreamPayloadBudget;
    reportFetchFailure?: (error: unknown) => void;
  },
) => AssistantMessageEventStream | Promise<AssistantMessageEventStream>;

export type PiModelResolution = {
  defaultThinkingLevel: ModelThinkingLevel;
  maxInputTokens?: number;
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
