import type { CacheService } from '@/backend/data/cache';
import type { PreferenceService } from '@/backend/data/preference';
import { agentService } from '@/backend/services/agents/agentData';

/**
 * Names the data-service singletons for the routing table.
 *
 * Entity services resolve `DbService` through `application` per call; SSH profiles
 * use their own durable MMKV store. This only names the module singletons for
 * route registrations. `cache` and `preference` are the two
 * lifecycle-owned services the routes also expose; the host constructs those.
 */
export function createDataServices({
  cache,
  preference,
}: {
  cache: CacheService;
  preference: PreferenceService;
}) {
  return {
    // `agent` names the MobileAgentHost in the merged services object; the
    // CRUD data service gets the suffixed key.
    agentData: agentService,
    get agentGlobalSkill() {
      const service: typeof import('@/backend/data/services/agentGlobalSkill') = require('@/backend/data/services/agentGlobalSkill');
      return service.agentGlobalSkillService;
    },
    get agentToolBinding() {
      const service: typeof import('@/backend/data/services/agentToolBinding') = require('@/backend/data/services/agentToolBinding');
      return service.agentToolBindingService;
    },
    get agentSession() {
      const service: typeof import('@/backend/data/services/agentSession') = require('@/backend/data/services/agentSession');
      return service.agentSessionService;
    },
    get agentSessionMessage() {
      const service: typeof import('@/backend/data/services/agentSessionMessage') = require('@/backend/data/services/agentSessionMessage');
      return service.agentSessionMessageService;
    },
    get aiUsageRecord() {
      const service: typeof import('@/backend/data/services/aiUsageRecord') = require('@/backend/data/services/aiUsageRecord');
      return service.aiUsageRecordService;
    },
    cache,
    get contentSearch() {
      const service: typeof import('@/backend/data/services/contentSearch') = require('@/backend/data/services/contentSearch');
      return service.contentSearchService;
    },
    get desktopConnection() {
      const service: typeof import('@/backend/data/services/desktopConnection') = require('@/backend/data/services/desktopConnection');
      return service.desktopConnectionService;
    },
    get sshProfile() {
      const service: typeof import('@/backend/data/services/sshProfile') = require('@/backend/data/services/sshProfile');
      return service.sshProfileService;
    },
    get entitySearch() {
      const service: typeof import('@/backend/data/services/entitySearch') = require('@/backend/data/services/entitySearch');
      return service.entitySearchService;
    },
    get fileEntry() {
      const service: typeof import('@/backend/data/services/fileEntry') = require('@/backend/data/services/fileEntry');
      return service.fileEntryService;
    },
    get job() {
      const service: typeof import('@/backend/data/services/job') = require('@/backend/data/services/job');
      return service.jobService;
    },
    get mcpServer() {
      const service: typeof import('@/backend/data/services/mcpServer') = require('@/backend/data/services/mcpServer');
      return service.mcpServerService;
    },
    get model() {
      const service: typeof import('@/backend/services/providers/modelData') = require('@/backend/services/providers/modelData');
      return service.modelService;
    },
    get creation() {
      const service: typeof import('@/backend/data/services/creation') = require('@/backend/data/services/creation');
      return service.creationService;
    },
    get painting() {
      const service: typeof import('@/backend/data/services/painting') = require('@/backend/data/services/painting');
      return service.paintingService;
    },
    get pluginAuthorization() {
      const service: typeof import('@/backend/data/services/pluginAuthorization') = require('@/backend/data/services/pluginAuthorization');
      return service.pluginAuthorizationService;
    },
    preference,
    get provider() {
      const service: typeof import('@/backend/services/providers/providerData') = require('@/backend/services/providers/providerData');
      return service.providerService;
    },
  };
}
