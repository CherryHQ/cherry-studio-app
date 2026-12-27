import { agentQueryKeys } from './agents';
import { agentSessionQueryKeys } from './agentSessions';
import { aiUsageRecordQueryKeys } from './aiUsageRecords';
import { appUpdateQueryKeys } from './appUpdate';
import { creationQueryKeys } from './creations';
import { fileQueryKeys } from './files';
import { jobQueryKeys } from './jobs';
import { mcpServerQueryKeys } from './mcpServers';
import { miniAppQueryKeys } from './miniApps';
import { modelQueryKeys } from './models';
import { paintingQueryKeys } from './paintings';
import { pluginConnectionQueryKeys } from './pluginConnections';
import { providerQueryKeys } from './providers';
import { uuRemoteQueryKeys } from './uuRemote';
import { voiceQueryKeys } from './voice';

export const queryKeys = {
  agentSessions: agentSessionQueryKeys,
  agents: agentQueryKeys,
  appUpdate: appUpdateQueryKeys,
  aiUsageRecords: aiUsageRecordQueryKeys,
  creations: creationQueryKeys,
  files: fileQueryKeys,
  jobs: jobQueryKeys,
  mcpServers: mcpServerQueryKeys,
  miniApps: miniAppQueryKeys,
  models: modelQueryKeys,
  paintings: paintingQueryKeys,
  pluginConnections: pluginConnectionQueryKeys,
  providers: providerQueryKeys,
  uuRemote: uuRemoteQueryKeys,
  voice: voiceQueryKeys,
};
