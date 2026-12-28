import type { Model, UniqueModelId } from '@/shared/data/types/model';

import type { ModelPullResult } from '../models';

export type OnboardingModelSelection =
  | { kind: 'catalog'; model: Model }
  | { kind: 'manual'; modelId: string; providerId: string };

export interface ModelSetupModule {
  completeOnboarding(input: {
    selection: OnboardingModelSelection;
    agentName: string;
    signal: AbortSignal;
  }): Promise<{ agentId: string; modelId: UniqueModelId }>;
  provisionProvider(providerId: string, signal: AbortSignal): Promise<ModelPullResult>;
}
