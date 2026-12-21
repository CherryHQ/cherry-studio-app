import { application } from '@/backend/core/application/Application';
import type { DbService } from '@/backend/data/db/DbService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { AgentService } from '@/backend/data/services/AgentService';
import { modelService } from '@/backend/services/providers/modelData';
import {
  CLOUD_PROVIDER_ID,
  type CloudState,
  isCloudModelDefinitelyUnavailable,
} from '@/shared/contracts/cloud';

/** Only a confirmed loss of Cloud access disqualifies a saved default. */
export function createAgentData(
  database?: DbService,
  preferences?: PreferenceService,
  cloudState: () => CloudState = () => application.get('CloudRuntime').getState(),
) {
  return new AgentService(
    modelService,
    (providerId, modelId) =>
      providerId !== CLOUD_PROVIDER_ID ||
      !isCloudModelDefinitelyUnavailable(cloudState(), modelId, 'agent'),
    database,
    preferences,
  );
}

export const agentService = createAgentData();
