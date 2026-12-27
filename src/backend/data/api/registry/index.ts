import type { ApiImplementation } from '@/shared/data/api/types';

import type { AgentService } from '../../services/agent';
import type { AgentGlobalSkillService } from '../../services/agentGlobalSkill';
import type { AgentSessionService } from '../../services/agentSession';
import type { AgentSessionMessageService } from '../../services/agentSessionMessage';
import type { AgentToolBindingService } from '../../services/agentToolBinding';
import type { AiUsageRecordService } from '../../services/aiUsageRecord';
import type { ContentSearchService } from '../../services/contentSearch';
import type { CreationService } from '../../services/creation';
import type { DesktopConnectionService } from '../../services/desktopConnection';
import type { EntitySearchService } from '../../services/entitySearch';
import type { FileEntryService } from '../../services/fileEntry';
import type { JobService } from '../../services/job';
import type { McpServerMutations, McpServerService } from '../../services/mcpServer';
import type { NotificationRecordService } from '../../services/notificationRecord';
import type { PaintingService } from '../../services/painting';
import type { PluginAuthorizationService } from '../../services/pluginAuthorization';
import type { ProviderService } from '../../services/provider';
import type { SshProfileService } from '../../services/sshProfile';
import type { TrashService } from '../../services/trash';
import type { AgentAvatars } from '../handlers/agents';
import type { AgentSessionMutations } from '../handlers/agentSessions';
import type { SystemModelSupportFilter } from '../handlers/models';
import type { PluginCatalogReader } from '../handlers/pluginCatalog';
import type { ProviderAccountCleanup } from '../handlers/providers';
import type { SkillAvailabilityReader, SkillInstructionReader } from '../handlers/skills';
import type { TrashMutations } from '../handlers/trash';
import type { DataApiLazyRouteSource } from '../types';

export type DataApiDependencies = {
  sshProfiles: Pick<SshProfileService, 'list'>;
  trash: TrashService;
  trashMutations: TrashMutations;
  agentAvatars: AgentAvatars;
  agents: AgentService;
  agentGlobalSkills: AgentGlobalSkillService;
  skillAvailability: SkillAvailabilityReader;
  skillInstructions: SkillInstructionReader;
  agentToolBindings: AgentToolBindingService;
  agentSessionMessages: AgentSessionMessageService;
  agentSessionMutations: AgentSessionMutations;
  agentSessions: AgentSessionService;
  aiUsageRecords: AiUsageRecordService;
  contentSearch: ContentSearchService;
  desktopConnections: DesktopConnectionService;
  desktopConnectionEndpointsChanged: (id: string) => Promise<void>;
  desktopConnectionNameChanged: (id: string) => Promise<void>;
  entitySearch: EntitySearchService;
  files: FileEntryService;
  jobs: JobService;
  mcpServerMutations: McpServerMutations;
  mcpServers: McpServerService;
  models: import('../../services/model').ModelService;
  notifications: NotificationRecordService;
  systemModelSupport: SystemModelSupportFilter;
  creations: CreationService;
  paintings: PaintingService;
  pluginCatalog: PluginCatalogReader;
  pluginConnections: Pick<PluginAuthorizationService, 'listConnections'>;
  providers: ProviderService;
  providerAccounts: ProviderAccountCleanup;
};

type UnionToIntersection<T> = (T extends unknown ? (value: T) => void : never) extends (
  value: infer Intersection,
) => void
  ? Intersection
  : never;

export function createLazyDataApiRoutes(dependencies: DataApiDependencies): DataApiLazyRouteSource {
  const routes = {
    lazyGroups: [
      {
        prefixes: ['notifications'],
        load: () => {
          const {
            createNotificationHandlers,
          }: typeof import('../handlers/notifications') = require('../handlers/notifications');
          return createNotificationHandlers(dependencies.notifications);
        },
      },
      {
        prefixes: ['ssh-profiles'],
        load: () => {
          const {
            createSshProfileHandlers,
          }: typeof import('../handlers/sshProfiles') = require('../handlers/sshProfiles');
          return createSshProfileHandlers(dependencies.sshProfiles);
        },
      },
      {
        prefixes: ['trash'],
        load: () => {
          const {
            createTrashHandlers,
          }: typeof import('../handlers/trash') = require('../handlers/trash');
          return createTrashHandlers(
            dependencies.trash,
            dependencies.trashMutations,
            dependencies.agentAvatars,
          );
        },
      },
      {
        prefixes: ['agents'],
        load: () => {
          const {
            createAgentHandlers,
          }: typeof import('../handlers/agents') = require('../handlers/agents');
          return createAgentHandlers(
            dependencies.agents,
            dependencies.agentAvatars,
            dependencies.trashMutations,
          );
        },
      },
      {
        prefixes: ['agents'],
        load: () => {
          const {
            createAgentToolBindingHandlers,
          }: typeof import('../handlers/agentToolBindings') = require('../handlers/agentToolBindings');
          return createAgentToolBindingHandlers(dependencies.agentToolBindings);
        },
      },
      {
        prefixes: ['agent-sessions'],
        load: () => {
          const {
            createAgentSessionHandlers,
          }: typeof import('../handlers/agentSessions') = require('../handlers/agentSessions');
          return createAgentSessionHandlers(
            dependencies.agentSessions,
            dependencies.agentSessionMutations,
          );
        },
      },
      {
        prefixes: ['agent-sessions'],
        load: () => {
          const {
            createAgentSessionMessageHandlers,
          }: typeof import('../handlers/agentSessionMessages') = require('../handlers/agentSessionMessages');
          return createAgentSessionMessageHandlers(
            dependencies.agentSessionMessages,
            dependencies.agentAvatars,
          );
        },
      },
      {
        prefixes: ['ai-usage-records'],
        load: () => {
          const {
            createAiUsageRecordHandlers,
          }: typeof import('../handlers/aiUsageRecords') = require('../handlers/aiUsageRecords');
          return createAiUsageRecordHandlers(dependencies.aiUsageRecords);
        },
      },
      {
        prefixes: ['desktop-connections'],
        load: () => {
          const {
            createDesktopConnectionHandlers,
          }: typeof import('../handlers/desktopConnections') = require('../handlers/desktopConnections');
          return createDesktopConnectionHandlers(
            dependencies.desktopConnections,
            dependencies.desktopConnectionEndpointsChanged,
            dependencies.desktopConnectionNameChanged,
          );
        },
      },
      {
        prefixes: ['files'],
        load: () => {
          const {
            createFileHandlers,
          }: typeof import('../handlers/files') = require('../handlers/files');
          return createFileHandlers(dependencies.files, dependencies.trashMutations);
        },
      },
      {
        prefixes: ['jobs'],
        load: () => {
          const {
            createJobHandlers,
          }: typeof import('../handlers/jobs') = require('../handlers/jobs');
          return createJobHandlers(dependencies.jobs);
        },
      },
      {
        prefixes: ['mcp-servers'],
        load: () => {
          const {
            createMcpServerHandlers,
          }: typeof import('../handlers/mcpServers') = require('../handlers/mcpServers');
          return createMcpServerHandlers(dependencies.mcpServers, dependencies.mcpServerMutations);
        },
      },
      {
        prefixes: ['models', 'model-orders', 'providers'],
        load: () => {
          const {
            createModelHandlers,
          }: typeof import('../handlers/models') = require('../handlers/models');
          return createModelHandlers(dependencies.models, dependencies.systemModelSupport);
        },
      },
      {
        prefixes: ['creations'],
        load: () => {
          const {
            createCreationHandlers,
          }: typeof import('../handlers/creations') = require('../handlers/creations');
          return createCreationHandlers(dependencies.creations);
        },
      },
      {
        prefixes: ['paintings', 'painting-boards'],
        load: () => {
          const {
            createPaintingHandlers,
          }: typeof import('../handlers/paintings') = require('../handlers/paintings');
          return createPaintingHandlers(dependencies.paintings);
        },
      },
      {
        prefixes: ['plugin-catalog'],
        load: () => {
          const {
            createPluginCatalogHandlers,
          }: typeof import('../handlers/pluginCatalog') = require('../handlers/pluginCatalog');
          return createPluginCatalogHandlers(dependencies.pluginCatalog);
        },
      },
      {
        prefixes: ['plugin-connections'],
        load: () => {
          const {
            createPluginConnectionHandlers,
          }: typeof import('../handlers/pluginConnections') = require('../handlers/pluginConnections');
          return createPluginConnectionHandlers(dependencies.pluginConnections);
        },
      },
      {
        prefixes: ['providers'],
        load: () => {
          const {
            createProviderHandlers,
          }: typeof import('../handlers/providers') = require('../handlers/providers');
          return createProviderHandlers(dependencies.providers, dependencies.providerAccounts);
        },
      },
      {
        prefixes: ['search'],
        load: () => {
          const {
            createSearchHandlers,
          }: typeof import('../handlers/search') = require('../handlers/search');
          return createSearchHandlers(dependencies.contentSearch, dependencies.entitySearch);
        },
      },
      {
        prefixes: ['skills', 'agents'],
        load: () => {
          const {
            createSkillHandlers,
          }: typeof import('../handlers/skills') = require('../handlers/skills');
          return createSkillHandlers(
            dependencies.agentGlobalSkills,
            dependencies.skillAvailability,
            dependencies.skillInstructions,
          );
        },
      },
    ],
  } satisfies DataApiLazyRouteSource;

  type HandlerMaps = ReturnType<(typeof routes.lazyGroups)[number]['load']>;
  return routes satisfies UnionToIntersection<HandlerMaps> extends ApiImplementation
    ? DataApiLazyRouteSource
    : never;
}
