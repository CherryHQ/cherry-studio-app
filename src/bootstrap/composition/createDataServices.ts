import type { CacheService } from '@/backend/data/CacheService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { agentService } from '@/backend/data/services/AgentService';

export type DataServices = ReturnType<typeof createDataServices>;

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
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/AgentGlobalSkillService') = require('@/backend/data/services/AgentGlobalSkillService');
      return service.agentGlobalSkillService;
    },
    get agentToolBinding() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/AgentToolBindingService') = require('@/backend/data/services/AgentToolBindingService');
      return service.agentToolBindingService;
    },
    get agentSession() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/AgentSessionService') = require('@/backend/data/services/AgentSessionService');
      return service.agentSessionService;
    },
    get agentSessionMessage() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/AgentSessionMessageService') = require('@/backend/data/services/AgentSessionMessageService');
      return service.agentSessionMessageService;
    },
    get aiUsageRecord() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/AiUsageRecordService') = require('@/backend/data/services/AiUsageRecordService');
      return service.aiUsageRecordService;
    },
    cache,
    get contentSearch() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/ContentSearchService') = require('@/backend/data/services/ContentSearchService');
      return service.contentSearchService;
    },
    get desktopConnection() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/DesktopConnectionService') = require('@/backend/data/services/DesktopConnectionService');
      return service.desktopConnectionService;
    },
    get sshProfile() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/SshProfileService') = require('@/backend/data/services/SshProfileService');
      return service.sshProfileService;
    },
    get entitySearch() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/EntitySearchService') = require('@/backend/data/services/EntitySearchService');
      return service.entitySearchService;
    },
    get fileEntry() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/FileEntryService') = require('@/backend/data/services/FileEntryService');
      return service.fileEntryService;
    },
    get job() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/JobService') = require('@/backend/data/services/JobService');
      return service.jobService;
    },
    get mcpServer() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/McpServerService') = require('@/backend/data/services/McpServerService');
      return service.mcpServerService;
    },
    get model() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/ModelService') = require('@/backend/data/services/ModelService');
      return service.modelService;
    },
    get painting() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/PaintingService') = require('@/backend/data/services/PaintingService');
      return service.paintingService;
    },
    get pluginAuthorization() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/PluginAuthorizationService') = require('@/backend/data/services/PluginAuthorizationService');
      return service.pluginAuthorizationService;
    },
    preference,
    get provider() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this data service with its first consumer
      const service: typeof import('@/backend/data/services/ProviderService') = require('@/backend/data/services/ProviderService');
      return service.providerService;
    },
  };
}
