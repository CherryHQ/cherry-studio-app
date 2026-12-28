import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import type { Model, UniqueModelId } from '@/shared/data/types/model';

export type ModelPullPreview = {
  added: Model[];
  missing: Model[];
};

export type ModelPullResult =
  | { status: 'up-to-date' }
  | { preview: ModelPullPreview; status: 'changes' };

/** Catalog recovery depends on the failed route as well as the product reason. */
export type ModelPullFailure = {
  reasonCode: AiFailureReason;
  catalogIssue?: 'endpoint' | 'server';
};

export class ModelPullError extends Error {
  constructor(readonly failure: ModelPullFailure) {
    super(`Model list request failed: ${failure.reasonCode}`);
    this.name = 'ModelPullError';
  }
}

export class ModelPullTimeoutError extends ModelPullError {
  constructor(timeoutMs: number) {
    super({ reasonCode: 'timeout' });
    this.message = `Pull models timed out after ${timeoutMs}ms`;
    this.name = 'ModelPullTimeoutError';
  }
}

export type ReconcileModelsInput = {
  toAdd?: readonly Model[];
  toRemove?: readonly UniqueModelId[];
};

export type ReconcileModelsResult = {
  added: Model[];
  removedIds: UniqueModelId[];
};

export type ChatModelCheckResult =
  | { status: 'success'; latency: number }
  | { status: 'failed'; reasonCode: AiFailureReason; issue?: 'empty_response' };

export type ModelHealthResult = { model: Model } & (
  | { status: 'checking' | 'pending' }
  | ChatModelCheckResult
);

export type CheckModelsHealthInput = {
  apiKey?: string;
  modelIds: readonly UniqueModelId[];
  onResult?: (result: ModelHealthResult, index: number) => void;
  providerId: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export interface ModelsModule {
  checkChat(input: { modelId: UniqueModelId; signal?: AbortSignal }): Promise<ChatModelCheckResult>;
  /** Sequential chat-runtime probes, with optional selected credential and incremental results. */
  checkHealth(input: CheckModelsHealthInput): Promise<ModelHealthResult[]>;
  pull(providerId: string, signal?: AbortSignal): Promise<ModelPullResult>;
  reconcile(providerId: string, input: ReconcileModelsInput): Promise<ReconcileModelsResult>;
}
