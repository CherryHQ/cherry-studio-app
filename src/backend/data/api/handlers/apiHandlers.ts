import type { ApiImplementation } from '@/shared/data/api/types';

import type { DataApiLazyRouteSource } from '../../DataApiService';
import type { AgentGlobalSkillService } from '../../services/AgentGlobalSkillService';
import type { AgentService } from '../../services/AgentService';
import type { AgentSessionMessageService } from '../../services/AgentSessionMessageService';
import type { AgentSessionService } from '../../services/AgentSessionService';
import type { AgentToolBindingService } from '../../services/AgentToolBindingService';
import type { AiUsageRecordService } from '../../services/AiUsageRecordService';
import type { ContentSearchService } from '../../services/ContentSearchService';
import type { DesktopConnectionService } from '../../services/DesktopConnectionService';
import type { EntitySearchService } from '../../services/EntitySearchService';
import type { FileEntryService } from '../../services/FileEntryService';
import type { JobService } from '../../services/JobService';
import type { McpServerService } from '../../services/McpServerService';
import type { PaintingService } from '../../services/PaintingService';
import type { PluginAuthorizationService } from '../../services/PluginAuthorizationService';
import type { ProviderService } from '../../services/ProviderService';
import type { SshProfileService } from '../../services/SshProfileService';
import type { TrashService } from '../../services/TrashService';
import type { AgentAvatars } from './agents';
import type { AgentSessionMutations } from './agentSessions';
import type { McpServerMutations } from './mcpServers';
import type { SystemModelSupportFilter } from './models';
import type { PluginCatalogReader } from './pluginCatalog';
import type { ProviderAccountCleanup } from './providers';
import type { SkillAvailabilityReader, SkillInstructionReader } from './skills';
import type { TrashMutations } from './trash';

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
  models: import('../../services/ModelService').ModelService;
  systemModelSupport: SystemModelSupportFilter;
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
        prefixes: ['ssh-profiles'],
        load: () => {
          const { createSshProfileHandlers }: typeof import('./sshProfiles') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./sshProfiles');
          return createSshProfileHandlers(dependencies.sshProfiles);
        },
      },
      {
        prefixes: ['trash'],
        load: () => {
          const { createTrashHandlers }: typeof import('./trash') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./trash');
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
          const { createAgentHandlers }: typeof import('./agents') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./agents');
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
          const { createAgentToolBindingHandlers }: typeof import('./agentToolBindings') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./agentToolBindings');
          return createAgentToolBindingHandlers(dependencies.agentToolBindings);
        },
      },
      {
        prefixes: ['agent-sessions'],
        load: () => {
          const { createAgentSessionHandlers }: typeof import('./agentSessions') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./agentSessions');
          return createAgentSessionHandlers(
            dependencies.agentSessions,
            dependencies.agentSessionMutations,
          );
        },
      },
      {
        prefixes: ['agent-sessions'],
        load: () => {
          const { createAgentSessionMessageHandlers }: typeof import('./agentSessionMessages') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./agentSessionMessages');
          return createAgentSessionMessageHandlers(dependencies.agentSessionMessages);
        },
      },
      {
        prefixes: ['ai-usage-records'],
        load: () => {
          const { createAiUsageRecordHandlers }: typeof import('./aiUsageRecords') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./aiUsageRecords');
          return createAiUsageRecordHandlers(dependencies.aiUsageRecords);
        },
      },
      {
        prefixes: ['desktop-connections'],
        load: () => {
          const { createDesktopConnectionHandlers }: typeof import('./desktopConnections') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./desktopConnections');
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
          const { createFileHandlers }: typeof import('./files') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./files');
          return createFileHandlers(dependencies.files, dependencies.trashMutations);
        },
      },
      {
        prefixes: ['jobs'],
        load: () => {
          const { createJobHandlers }: typeof import('./jobs') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./jobs');
          return createJobHandlers(dependencies.jobs);
        },
      },
      {
        prefixes: ['mcp-servers'],
        load: () => {
          const { createMcpServerHandlers }: typeof import('./mcpServers') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./mcpServers');
          return createMcpServerHandlers(dependencies.mcpServers, dependencies.mcpServerMutations);
        },
      },
      {
        prefixes: ['models', 'model-orders', 'providers'],
        load: () => {
          const { createModelHandlers }: typeof import('./models') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./models');
          return createModelHandlers(dependencies.models, dependencies.systemModelSupport);
        },
      },
      {
        prefixes: ['paintings', 'painting-boards'],
        load: () => {
          const { createPaintingHandlers }: typeof import('./paintings') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./paintings');
          return createPaintingHandlers(dependencies.paintings);
        },
      },
      {
        prefixes: ['plugin-catalog'],
        load: () => {
          const { createPluginCatalogHandlers }: typeof import('./pluginCatalog') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./pluginCatalog');
          return createPluginCatalogHandlers(dependencies.pluginCatalog);
        },
      },
      {
        prefixes: ['plugin-connections'],
        load: () => {
          const { createPluginConnectionHandlers }: typeof import('./pluginConnections') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./pluginConnections');
          return createPluginConnectionHandlers(dependencies.pluginConnections);
        },
      },
      {
        prefixes: ['providers'],
        load: () => {
          const { createProviderHandlers }: typeof import('./providers') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./providers');
          return createProviderHandlers(dependencies.providers, dependencies.providerAccounts);
        },
      },
      {
        prefixes: ['search'],
        load: () => {
          const { createSearchHandlers }: typeof import('./search') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./search');
          return createSearchHandlers(dependencies.contentSearch, dependencies.entitySearch);
        },
      },
      {
        prefixes: ['skills', 'agents'],
        load: () => {
          const { createSkillHandlers }: typeof import('./skills') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- load handler groups when their routes are requested
            require('./skills');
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
