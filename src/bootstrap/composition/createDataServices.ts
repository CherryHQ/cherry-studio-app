import type { CacheService } from '@/backend/data/CacheService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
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
      const service: typeof import('@/backend/data/services/AgentGlobalSkillService') = require('@/backend/data/services/AgentGlobalSkillService');
      return service.agentGlobalSkillService;
    },
    get agentToolBinding() {
      const service: typeof import('@/backend/data/services/AgentToolBindingService') = require('@/backend/data/services/AgentToolBindingService');
      return service.agentToolBindingService;
    },
    get agentSession() {
      const service: typeof import('@/backend/data/services/AgentSessionService') = require('@/backend/data/services/AgentSessionService');
      return service.agentSessionService;
    },
    get agentSessionMessage() {
      const service: typeof import('@/backend/data/services/AgentSessionMessageService') = require('@/backend/data/services/AgentSessionMessageService');
      return service.agentSessionMessageService;
    },
    get aiUsageRecord() {
      const service: typeof import('@/backend/data/services/AiUsageRecordService') = require('@/backend/data/services/AiUsageRecordService');
      return service.aiUsageRecordService;
    },
    cache,
    get contentSearch() {
      const service: typeof import('@/backend/data/services/ContentSearchService') = require('@/backend/data/services/ContentSearchService');
      return service.contentSearchService;
    },
    get desktopConnection() {
      const service: typeof import('@/backend/data/services/DesktopConnectionService') = require('@/backend/data/services/DesktopConnectionService');
      return service.desktopConnectionService;
    },
    get sshProfile() {
      const service: typeof import('@/backend/data/services/SshProfileService') = require('@/backend/data/services/SshProfileService');
      return service.sshProfileService;
    },
    get entitySearch() {
      const service: typeof import('@/backend/data/services/EntitySearchService') = require('@/backend/data/services/EntitySearchService');
      return service.entitySearchService;
    },
    get fileEntry() {
      const service: typeof import('@/backend/data/services/FileEntryService') = require('@/backend/data/services/FileEntryService');
      return service.fileEntryService;
    },
    get job() {
      const service: typeof import('@/backend/data/services/JobService') = require('@/backend/data/services/JobService');
      return service.jobService;
    },
    get mcpServer() {
      const service: typeof import('@/backend/data/services/McpServerService') = require('@/backend/data/services/McpServerService');
      return service.mcpServerService;
    },
    get model() {
      const service: typeof import('@/backend/services/providers/modelData') = require('@/backend/services/providers/modelData');
      return service.modelService;
    },
    get painting() {
      const service: typeof import('@/backend/data/services/PaintingService') = require('@/backend/data/services/PaintingService');
      return service.paintingService;
    },
    get pluginAuthorization() {
      const service: typeof import('@/backend/data/services/PluginAuthorizationService') = require('@/backend/data/services/PluginAuthorizationService');
      return service.pluginAuthorizationService;
    },
    preference,
    get provider() {
      const service: typeof import('@/backend/services/providers/providerData') = require('@/backend/services/providers/providerData');
      return service.providerService;
    },
  };
}
