/**
 * The Host's built-in tool catalog, resolved once per turn.
 *
 * Snapshot resolution in miniature (agent-tools-and-resources.md): the Host asks
 * for the tools a turn may use, and the source projects only the capabilities
 * that this model can call, this platform implements,
 * this device can still grant, and this app has configured. Everything it
 * returns is executable; a capability that fails any gate is absent rather than
 * present and broken. A permission the OS can still request keeps the tool
 * offered as `ask`; execution prompts after in-app approval. HealthKit read
 * access remains unknown after prompting, so queries can return no data.
 *
 * Resolution is per turn on purpose. Permissions and the drawing-model setting
 * change outside Cherry, so a catalog cached across turns would offer tools the
 * user just revoked.
 */

import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { Platform } from 'react-native';

import type { AiUsageAttributionResolver } from '@/backend/ai/AiService';
import {
  agentGlobalSkillService,
  type AgentGlobalSkillService,
} from '@/backend/data/services/agentGlobalSkill';
import type { ModelService } from '@/backend/data/services/model';
import { agentService } from '@/backend/services/agents/agentData';
import { fileContent } from '@/backend/services/file';
import { createJsSandbox, type JsSandbox } from '@/backend/services/jsSandbox';
import { paintingFileStorage } from '@/backend/services/paintings/paintingFileStorage';
import { devicePermissions } from '@/backend/services/permissions';
import type { ProjectRunner } from '@/backend/services/runtimePlugins';
import type { WebSearchService } from '@/backend/services/webSearch';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import {
  canRequestDevicePermission,
  canUseDevicePermission,
  type PermissionStatuses,
} from '@/shared/contracts/permissions';
import type { VoiceModule } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { isDataApiError } from '@/shared/data/api/errors';
import {
  type BuiltInToolDescriptor,
  BUILT_IN_TOOL_DESCRIPTORS,
} from '@/shared/data/builtInTools/catalog';
import {
  isWebSearchProviderValidForCapability,
  WEB_SEARCH_DEFAULT_PROVIDER_PREFERENCE_KEYS,
} from '@/shared/data/presets/webSearchProviders';
import type { DesktopDispatchSessionRef } from '@/shared/data/types/desktopDispatchTool';
import { FileEntryIdSchema, type FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { WebSearchCapability } from '@/shared/data/types/webSearch';

import { managedFileResolver, type TurnToolResources } from '../../resources/managedFileResolver';
import type { RuntimeModel, RuntimeTool } from '../../runtime';
import type { AgentConfigurationAccess } from '../agent/configuration';
import type { AgentManagementData } from '../agent/management';
import type { ApplicationToolServices } from '../application';
import type { AskUserQuestion } from '../askUserQuestion';
import type { BrowserAccess } from '../browser';
import type { DesktopDispatchAccess } from '../desktopDispatch';
import type { DeviceToolDependencies } from '../device';
import type { FileLibraryTrashAccess } from '../file/manage';
import { createReadFileContentReader } from '../file/read';
import type { McpManagementAccess } from '../mcpManagement';
import {
  type ConfiguredPaintingModel,
  type PaintingToolDependencies,
  resolveConfiguredPaintingModel,
} from '../painting';
import { collectRegisteredBuiltInTools } from '../registry';
import type { SshToolAccess } from '../ssh/terminal';
import { createWebTools, type WebSearchToolDependencies } from '../web';
import type { GithubConnection } from '../workspace/connections';
import {
  type ApprovedOperationRead,
  type OperationScopeMode,
  WorkspaceFileAccess,
} from '../workspaceFileAccess';

const logger = loggerService.withContext('BuiltInToolSource');

/**
 * Core file tools load eagerly when the turn already has a workspace or managed-file context,
 * and stay deferred on plain-chat turns so pure conversations avoid carrying file schemas.
 */
const RESOURCE_GATED_FILE_TOOL_IDS = new Set<string>([
  'read_file',
  'write_file',
  'edit_file',
  'search_file_content',
]);

export type DeviceAccess = Readonly<PermissionStatuses>;

type WebSearchAvailability = Readonly<Record<WebSearchCapability, boolean>>;

/** Everything outside the tool definitions that decides what a turn may use. */
export type BuiltInToolScope = {
  deviceAccess: DeviceAccess;
  paintingModel: ConfiguredPaintingModel | null;
  platform: string;
  webSearchAvailability: WebSearchAvailability;
  serviceIdentities?: WebSearchToolDependencies['serviceIdentities'];
};

export type { TurnFileScope, TurnToolResources } from '../../resources/managedFileResolver';

export type SystemCapabilitySource = {
  supportsWorkspace?(): boolean;
  /** The minimal-mode catalog never discovers or instantiates other tool families. */
  getWebTools?(input: {
    model: RuntimeModel;
    resources: TurnToolResources;
  }): Promise<readonly RuntimeTool[]>;
  /** The tools this turn may use; empty when the model cannot call any. */
  getTools(input: {
    workspaceTargets?: ReadonlyMap<string, RuntimeTool>;
    workspaceFolderId?: string | null;
    sessionId?: string;
    agentId?: string;
    modelSource?: 'turn' | 'session' | 'agent';
    /** Delegated subagents omit main-conversation capabilities without querying their backends. */
    delegated?: boolean;
    /** Read-only turns omit approval-gated built-ins such as `library_authorize_file`. */
    readOnlyTools?: boolean;
    /** Request-local outside-library file grants preserved across approval refreshes. */
    approvedOperationReads?: Map<FileEntryId, ApprovedOperationRead>;
    /** Request-local `library_read_file` edit grants preserved across approval refreshes. */
    approvedLibraryReads?: Set<string>;
    /** The Host's response channel for `ask_user_question`. */
    askUser: AskUserQuestion;
    documentParserMode: DocumentParserMode;
    readContent?: ReturnType<typeof createReadFileContentReader>;
    model: RuntimeModel;
    acceptsImages: boolean;
    resources: TurnToolResources;
    dispatchedDesktopSessions?: readonly DesktopDispatchSessionRef[];
    /** Attribution for provider calls a tool makes; read when the tool runs. */
    resolveUsageAttribution?: AiUsageAttributionResolver;
  }): Promise<readonly RuntimeTool[]>;
};

export type SystemCapabilitySourceDependencies = DeviceToolDependencies & {
  webSearch: SystemCapabilityServices['webSearch'];
  voice?: Pick<VoiceModule, 'getReadyTranscriptionEngine' | 'transcribeAudio'>;
  agents: AgentManagementData;
  skillLibrary: Pick<AgentGlobalSkillService, 'list' | 'countLibrary'>;
  trash: FileLibraryTrashAccess;
  /** Null on clients built without the native sandbox, omitting JS and Office tools. */
  jsSandbox: JsSandbox | null;
  painting: PaintingToolDependencies;
  platform: string;
  preference: PaintingToolDependencies['preference'];
  supportsToolCalling(model: RuntimeModel): Promise<boolean>;
  agentConfiguration?: AgentConfigurationAccess;
  desktopDispatch?: DesktopDispatchAccess;
};

/**
 * The app services this catalog needs, supplied by whoever constructs it. The
 * module owns its own storage and registry access, but a lifecycle-managed
 * service is passed in: the container replaces instances across host
 * generations, so reaching for one here would capture a stale binding.
 */
export type SystemCapabilityServices = {
  application?: ApplicationToolServices;
  projects?: ProjectRunner;
  github?: GithubConnection;
  mcpManagement?: McpManagementAccess;
  voice?: Pick<VoiceModule, 'getReadyTranscriptionEngine' | 'transcribeAudio'>;
  browser?: BrowserAccess;
  ssh?: SshToolAccess;
  desktopDispatch?: DesktopDispatchAccess;
  ai: PaintingToolDependencies['ai'];
  model: Pick<ModelService, 'getById'>;
  preference: PaintingToolDependencies['preference'];
  webSearch: WebSearchToolDependencies['webSearch'] &
    Partial<Pick<WebSearchService, 'resolveServiceIdentity'>>;
  trash: FileLibraryTrashAccess;
  agentConfiguration?: AgentConfigurationAccess;
};

export function createSystemCapabilitySource(
  services: SystemCapabilityServices,
  overrides: Partial<SystemCapabilitySourceDependencies> = {},
): SystemCapabilitySource {
  return {
    supportsWorkspace: () => services.projects?.supported?.() ?? false,
    async getWebTools({ model, resources }) {
      const deps = resolveWebDependencies(services, overrides);
      if (!(await deps.supportsToolCalling(model))) return [];

      const webScope = await resolveWebToolScope(deps);
      const scope = { ...webScope, deviceAccess: {}, paintingModel: null, platform: deps.platform };
      const tools = createWebTools({
        webSearch: deps.webSearch,
        serviceIdentities: scope.serviceIdentities,
      });
      return BUILT_IN_TOOL_DESCRIPTORS.filter(
        (descriptor) => descriptor.requiresWebSearchCapability,
      ).flatMap((descriptor) =>
        bindBuiltInTool(
          descriptor,
          tools.find(
            (tool) =>
              tool.ref.source === 'builtin' && tool.ref.capabilityId === descriptor.capabilityId,
          ),
          scope,
          resources,
        ),
      );
    },
    async getTools({
      workspaceTargets,
      workspaceFolderId,
      sessionId,
      agentId,
      delegated,
      readOnlyTools,
      approvedOperationReads,
      approvedLibraryReads,
      askUser,
      model,
      modelSource,
      acceptsImages,
      resources,
      dispatchedDesktopSessions,
      documentParserMode,
      readContent,
      resolveUsageAttribution,
    }) {
      const deps = resolveDependencies(services, overrides);
      if (!(await deps.supportsToolCalling(model))) {
        // Handing tools to a model that cannot call them fails the whole turn.
        return [];
      }

      const scope = await resolveScope(deps);
      const operationScopeMode: OperationScopeMode = delegated
        ? 'delegated'
        : readOnlyTools
          ? 'readonly'
          : 'interactive';
      const fileAccess = new WorkspaceFileAccess(
        workspaceFolderId ?? null,
        resources,
        undefined,
        undefined,
        undefined,
        approvedOperationReads,
        operationScopeMode,
        approvedLibraryReads,
      );
      const folder = workspaceFolderId ? await fileAccess.library.folder(workspaceFolderId) : null;
      const transcriptionEngine = await deps.voice?.getReadyTranscriptionEngine().catch(() => null);
      const catalog = await collectRegisteredBuiltInTools({
        application:
          services.application && agentId && sessionId && !delegated
            ? {
                services: services.application,
                agentId,
                sessionId,
                model: createUniqueModelId(model.providerId, model.modelId),
                modelSource,
                workspaceFolderId: workspaceFolderId ?? null,
              }
            : undefined,
        workspaceTargets,
        services,
        deps,
        scope,
        resources,
        documentParserMode,
        resolveUsageAttribution,
        agentId,
        askUser,
        fileAccess,
        workspaceFolder: folder?.deletedAt === null ? folder : null,
        acceptsImages,
        transcriptionEngine: transcriptionEngine ?? null,
        readContent:
          readContent ?? createReadFileContentReader(managedFileResolver, documentParserMode),
        deviceDeps: { devicePermissions: deps.devicePermissions },
        sessionId,
        delegated: Boolean(delegated),
        dispatchedDesktopSessions: dispatchedDesktopSessions ?? [],
      });
      const hasFileContext = Boolean(workspaceFolderId) || resources.fileEntryIds.size > 0;
      return BUILT_IN_TOOL_DESCRIPTORS.flatMap((descriptor) => {
        if (delegated && descriptor.delegatable === false) return [];
        const bound = bindBuiltInTool(
          descriptor,
          catalog.get(descriptor.capabilityId),
          scope,
          resources,
        );
        if (!hasFileContext && RESOURCE_GATED_FILE_TOOL_IDS.has(descriptor.capabilityId)) {
          return bound.map((item) => ({ ...item, deferred: true }));
        }
        return bound;
      });
    },
  };
}

export type ResolvedToolPolicy = {
  approval: RuntimeTool['approval'];
  autoApprovalEligible: boolean;
};

/**
 * Application policy is shared by every Agent. `null` means the tool is absent
 * for this turn.
 * A requestable permission keeps the tool present as `ask`, so in-app approval
 * precedes the system prompt and cannot be bypassed by global auto mode.
 */
export function resolveApproval(
  descriptor: BuiltInToolDescriptor,
  scope: BuiltInToolScope,
): ResolvedToolPolicy | null {
  if (!isPlatformSupported(descriptor, scope.platform)) {
    return null;
  }
  if (descriptor.requiresPaintingModel && !scope.paintingModel) {
    return null;
  }
  if (
    descriptor.requiresWebSearchCapability &&
    !scope.webSearchAvailability[descriptor.requiresWebSearchCapability]
  ) {
    return null;
  }

  const available = descriptor.permissionScopes.map(
    (permission) =>
      canUseDevicePermission(permission, scope.deviceAccess[permission]) ||
      canRequestDevicePermission(scope.deviceAccess[permission]),
  );
  if (descriptor.permissionMatch === 'any' ? !available.some(Boolean) : !available.every(Boolean)) {
    return null;
  }
  if (
    descriptor.permissionScopes.some((permission) =>
      canRequestDevicePermission(scope.deviceAccess[permission]),
    )
  ) {
    return { approval: 'ask', autoApprovalEligible: false };
  }
  return {
    approval: descriptor.defaultApproval,
    autoApprovalEligible: descriptor.autoApprovalEligible,
  };
}

function isPlatformSupported(descriptor: BuiltInToolDescriptor, platform: string): boolean {
  return (
    descriptor.platforms === null ||
    descriptor.platforms.some((candidate) => candidate === platform)
  );
}

function bindBuiltInTool(
  descriptor: BuiltInToolDescriptor,
  tool: RuntimeTool | undefined,
  scope: BuiltInToolScope,
  resources: TurnToolResources,
): RuntimeTool[] {
  const policy = resolveApproval(descriptor, scope);
  return policy && tool
    ? [bindTurnResources({ ...tool, ...policy, effect: descriptor.effect ?? 'write' }, resources)]
    : [];
}

/** Grant validated built-in artifacts before Pi can start its next tool step. */
function bindTurnResources(tool: RuntimeTool, resources: TurnToolResources): RuntimeTool {
  return {
    ...tool,
    async execute(call) {
      let output;
      try {
        output = await tool.execute(call);
      } catch (error) {
        if (isDataApiError(error))
          return {
            value: { status: 'error', code: error.code, message: error.message },
            artifacts: [],
          };
        throw error;
      }
      for (const artifact of output.artifacts) {
        const fileEntryId = FileEntryIdSchema.safeParse(artifact.ref.fileEntryId);
        if (!fileEntryId.success) {
          throw new Error('Built-in tool returned an invalid managed file artifact.');
        }
        resources.grantFile(fileEntryId.data);
      }
      return output;
    },
  };
}

async function resolveScope(deps: SystemCapabilitySourceDependencies): Promise<BuiltInToolScope> {
  const [deviceAccess, paintingModel, webScope] = await Promise.all([
    resolveDeviceAccess(deps),
    resolveConfiguredPaintingModel(deps.painting).catch((error: unknown) => {
      logger.warn('Drawing model lookup failed; omitting generate_image', error as Error);
      return null;
    }),
    resolveWebToolScope(deps),
  ]);
  return { deviceAccess, paintingModel, platform: deps.platform, ...webScope };
}

async function resolveWebToolScope(
  deps: Pick<SystemCapabilitySourceDependencies, 'preference' | 'webSearch'>,
) {
  const [webSearchAvailability, searchKeywords, fetchUrls] = await Promise.all([
    resolveWebSearchAvailability(deps),
    deps.webSearch.resolveServiceIdentity?.('searchKeywords') ?? null,
    deps.webSearch.resolveServiceIdentity?.('fetchUrls') ?? null,
  ]);
  return {
    webSearchAvailability,
    serviceIdentities: { searchKeywords, fetchUrls },
  };
}

/**
 * A web tool is available once its default provider is chosen in Settings.
 * Deeper validity (keys, hosts) stays a call-time concern: the tool result
 * carries the configuration error for the model to relay.
 */
async function resolveWebSearchAvailability(
  deps: Pick<SystemCapabilitySourceDependencies, 'preference'>,
): Promise<WebSearchAvailability> {
  const [fetchProvider, searchProvider] = await Promise.all([
    readWebSearchProvider(deps, 'fetchUrls'),
    readWebSearchProvider(deps, 'searchKeywords'),
  ]);
  return {
    fetchUrls: isWebSearchProviderValidForCapability(fetchProvider, 'fetchUrls'),
    searchKeywords: isWebSearchProviderValidForCapability(searchProvider, 'searchKeywords'),
  };
}

async function readWebSearchProvider(
  deps: Pick<SystemCapabilitySourceDependencies, 'preference'>,
  capability: WebSearchCapability,
): Promise<unknown> {
  try {
    return await deps.preference.get(WEB_SEARCH_DEFAULT_PROVIDER_PREFERENCE_KEYS[capability]);
  } catch (error) {
    logger.warn('Web search provider lookup failed; omitting the affected tool', {
      capability,
      error,
    });
    return null;
  }
}

async function resolveDeviceAccess(
  deps: SystemCapabilitySourceDependencies,
): Promise<DeviceAccess> {
  const scopes = [
    ...new Set(
      BUILT_IN_TOOL_DESCRIPTORS.filter((descriptor) =>
        isPlatformSupported(descriptor, deps.platform),
      ).flatMap((descriptor) => descriptor.permissionScopes),
    ),
  ];
  try {
    return await deps.devicePermissions.getStatuses(scopes);
  } catch (error) {
    logger.warn('Device access lookup failed; omitting device tools', { error });
    return {};
  }
}

function resolveWebDependencies(
  services: SystemCapabilityServices,
  overrides: Partial<SystemCapabilitySourceDependencies>,
): Pick<
  SystemCapabilitySourceDependencies,
  'platform' | 'preference' | 'supportsToolCalling' | 'webSearch'
> {
  return {
    platform: overrides.platform ?? Platform.OS,
    preference: overrides.preference ?? services.preference,
    supportsToolCalling:
      overrides.supportsToolCalling ?? ((model) => supportsToolCalling(services.model, model)),
    webSearch: overrides.webSearch ?? services.webSearch,
  };
}

function resolveDependencies(
  services: SystemCapabilityServices,
  overrides: Partial<SystemCapabilitySourceDependencies>,
): SystemCapabilitySourceDependencies {
  return {
    voice: overrides.voice ?? services.voice,
    agents: overrides.agents ?? agentService,
    skillLibrary: overrides.skillLibrary ?? agentGlobalSkillService,
    trash: overrides.trash ?? services.trash,
    agentConfiguration: overrides.agentConfiguration ?? services.agentConfiguration,
    desktopDispatch: overrides.desktopDispatch ?? services.desktopDispatch,
    devicePermissions: overrides.devicePermissions ?? devicePermissions,
    jsSandbox: overrides.jsSandbox !== undefined ? overrides.jsSandbox : createJsSandbox(),
    painting: overrides.painting ?? productionPaintingDependencies(services),
    ...resolveWebDependencies(services, overrides),
  };
}

function productionPaintingDependencies(
  services: SystemCapabilityServices,
): PaintingToolDependencies {
  return {
    ai: services.ai,
    files: {
      createInternalEntry: paintingFileStorage.createInternalEntry,
      discard: paintingFileStorage.discard,
      readDataUrl: paintingFileStorage.readDataUrl,
      resolve: fileContent.resolve,
    },
    preference: services.preference,
    models: services.model,
  };
}

async function supportsToolCalling(
  models: SystemCapabilityServices['model'],
  model: RuntimeModel,
): Promise<boolean> {
  const configured = await models.getById(createUniqueModelId(model.providerId, model.modelId));
  return configured?.capabilities.includes(MODEL_CAPABILITY.FUNCTION_CALL) ?? false;
}
