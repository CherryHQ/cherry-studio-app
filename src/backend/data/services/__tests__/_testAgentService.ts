import type { DbService } from '@/backend/data/db/DbService';

import { AgentService } from '../agent';
import { ModelService } from '../model';

/** Database fixtures have no account or entitlement workflow. */
export function createTestAgentService(database?: DbService) {
  return new AgentService(new ModelService(), () => true, database);
}

export const agentService = createTestAgentService();
