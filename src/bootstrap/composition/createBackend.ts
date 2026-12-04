import { getLocales } from 'expo-localization';

import type { AgentHostDependencies } from '@/backend/ai/agent/host/AgentHostDependencies';
import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AgentRuntime, RuntimeTextGenerator } from '@/backend/ai/agent/runtime';
import type { LanguageServingSupport } from '@/backend/ai/provider/systemModelSupport';
import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { AgentData } from '@/backend/data/api/handlers/agents';
import type { McpServerMutations } from '@/backend/data/api/handlers/mcpServers';
import type { SystemModelSupportFilter } from '@/backend/data/api/handlers/models';
import type { PluginCatalogReader } from '@/backend/data/api/handlers/pluginCatalog';
import type {
  SkillAvailabilityReader,
  SkillInstructionReader,
} from '@/backend/data/api/handlers/skills';
import type { DbService } from '@/backend/data/db/DbService';
import type { DesktopConnectionService } from '@/backend/data/services/DesktopConnectionService';
import type { AgentMemoryService } from '@/backend/services/agentMemory';
import type { AgentAvatars } from '@/backend/services/agents/createAgentAvatars';
import type { BackupRuntime } from '@/backend/services/backup';
import type {
  DesktopConnectionManager,
  DesktopConnectionRuntime,
} from '@/backend/services/desktopConnections';
import type { DocumentExportRuntime } from '@/backend/services/documentExport';
import type { ProviderAccountRuntime } from '@/backend/services/providers/account';
import type { ProviderRegistryUpdaterService } from '@/backend/services/providers/ProviderRegistryUpdaterService';
import type { NetworkRegion } from '@/backend/services/region';
import type { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import type { SshRuntime } from '@/backend/services/ssh';
import type { TrashRuntime } from '@/backend/services/trash';
import type { BackendServices } from '@/bootstrap/composition/createBackendServices';
import type { Backend } from '@/shared/contracts';
import type { AccountModule } from '@/shared/contracts/account';
import type { BackgroundExecutionModule } from '@/shared/contracts/backgroundExecution';
import type { CloudModule } from '@/shared/contracts/cloud';
import type { DiagnosticsModule } from '@/shared/contracts/diagnostics';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { isUniqueModelId, parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import { resolveAppLanguage } from '@/shared/utils/languages';

import { createLazyServicePort } from './createLazyServicePort';

export type BackendComposition = {
  backend: Backend;
  resolveAgent(): MobileAgentHost;
  initializeSkills(): Promise<void>;
  hasPendingSkillStorageWork(): boolean;
  hasPendingDeepseekImport(): boolean;
  disposeDeepseekImport(): Promise<void>;
  disposeSkills(): Promise<void>;
  disposeSystemEntry(): Promise<void>;
  disposeVoice(): Promise<void>;
  disposeAppUpdate(): Promise<void>;
  disposeAgentTemplates(): Promise<void>;
  disposeUuRemote(): Promise<void>;
  disposeDiagnostics(): Promise<void>;
  dataApiDependencies: {
    agentAvatars: AgentAvatars;
    agents: AgentData;
    mcpServerMutations: McpServerMutations;
    pluginCatalog: PluginCatalogReader;
    skillAvailability: SkillAvailabilityReader;
    skillInstructions: SkillInstructionReader;
    systemModelSupport: SystemModelSupportFilter;
  };
};

function deferModule<T>(create: () => T) {
  let instance: T | undefined;
  return Object.assign(() => (instance ??= create()), { peek: () => instance });
}

export function createBackend(
  services: BackendServices,
  infrastructure: {
    agentHostDependencies: Pick<AgentHostDependencies, 'configureVoice'>;
    backgroundExecution: BackgroundExecutionModule;
    dbService: DbService;
    memory: AgentMemoryService;
    resourceScopes: ResourceScopeCoordinator;
    screenAwake: ScreenAwakePort;
    providerAccounts: ProviderAccountRuntime;
    backup: BackupRuntime;
    documentExport: DocumentExportRuntime;
    desktopConnections: DesktopConnectionRuntime;
    ssh: SshRuntime;
    isSshAvailable?: () => boolean;
    desktopStore: DesktopConnectionService;
    desktopConnectionManager: DesktopConnectionManager;
    remoteAgent: RemoteAgentRuntime;
    diagnostics: Pick<DiagnosticsModule, 'uploadBundle' | 'getReportStatus'>;
    languageServing: LanguageServingSupport & AgentRuntime & RuntimeTextGenerator;
    supportsLanguageModel?: LanguageServingSupport['supportsLanguageModel'];
    prepareLanguageServing(): LanguageServingSupport & AgentRuntime & RuntimeTextGenerator;
    providerRegistryUpdater: Pick<ProviderRegistryUpdaterService, 'applyUpdate' | 'ensureReady'>;
    region: { getRegion(): Promise<NetworkRegion | null> };
    trash: Pick<TrashRuntime, 'trashFile'>;
    account: AccountModule;
    cloud: CloudModule;
  },
): BackendComposition {
  const { dbService } = infrastructure;
  const getDeepseekImport = deferModule(() => {
    const { DeepseekImportRuntime }: typeof import('@/backend/services/deepseekImport') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/deepseekImport');
    return new DeepseekImportRuntime(dbService, services.preference);
  });
  const getLanguageServing = () => infrastructure.prepareLanguageServing();
  // Capture this host's database; late work never resolves a replacement host.
  const getExportFiles = deferModule(() => {
    const { FileEntryService }: typeof import('@/backend/data/services/FileEntryService') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/data/services/FileEntryService');
    return new FileEntryService(dbService);
  });
  let desktopConnections: DesktopConnectionRuntime | undefined;
  let documentExport: DocumentExportRuntime | undefined;
  const getModelSupport = deferModule(() => {
    const { createSystemModelSupport }: typeof import('@/backend/ai/provider/systemModelSupport') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/ai/provider/systemModelSupport');
    return createSystemModelSupport({
      supportsLanguageModel:
        infrastructure.supportsLanguageModel ??
        ((provider, model) =>
          infrastructure.languageServing.supportsLanguageModel(provider, model)),
    });
  });
  const getSystemModelSupport = deferModule(
    (): SystemModelSupportFilter => ({
      filter: async (candidateModels) =>
        getModelSupport().filterModelsSupportedBySystem(
          candidateModels,
          await services.provider.list(),
        ),
    }),
  );
  const getModels = deferModule(() => {
    const { checkChatModel }: typeof import('@/backend/ai/agent/modelCheck') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/ai/agent/modelCheck');
    const {
      materializeRemoteModels,
    }: typeof import('@/backend/data/services/materializeRemoteModels') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/data/services/materializeRemoteModels');
    const { createModelsModule }: typeof import('@/backend/services/models/createModelsModule') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/models/createModelsModule');
    return createModelsModule({
      ai: {
        listModels: async (input) => {
          const provider = await services.provider.getByProviderId(input.providerId);
          const models = await getLanguageServing().listAuthenticatedModels?.(
            provider,
            input.requestOptions.signal,
          );
          return models ?? services.ai.listModels(input);
        },
      },
      isOAuthSignedIn: async (provider) =>
        infrastructure.providerAccounts.getCapabilities(provider).flow === 'interactive' &&
        (await infrastructure.providerAccounts.getStatus(provider.id)).signedIn,
      checkChatModel: (model, options) =>
        checkChatModel(getLanguageServing(), model, {
          ...options,
          onUsage: async (report, requestId) => {
            try {
              await services.aiUsageRecord.recordInvocation({
                completedAt: report.completedAt,
                context: { ...report.context, messageRef: null, source: null },
                modality: 'language',
                requestId,
                usage: report.usage,
              });
            } catch {
              loggerService
                .withContext('ModelsModule')
                .warn('Failed to record chat model check usage');
            }
          },
        }),
      isSystemSupportedModel: getModelSupport().isModelSupportedBySystem,
      materializeRemoteModels,
      models: {
        get: (id) => services.model.getById(id),
        list: (query) => services.model.list(query),
        reconcile: async (providerId, input, provider) => {
          const result = await services.model.reconcileProviderModels(
            providerId,
            input,
            providerConfiguration(provider),
          );
          return { ...result, removedIds: result.removedIds as UniqueModelId[] };
        },
      },
      providers: {
        get: (id) => services.provider.getByProviderId(id),
        keys: async (id) => (await services.provider.listApiKeys(id)).keys,
        auth: (id) => services.provider.getAuthConfig(id),
      },
    });
  });
  const getDiagnostics = deferModule(() => {
    const { createDiagnosticAgent }: typeof import('@/backend/ai/agent/diagnostics') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/ai/agent/diagnostics');
    const {
      resolveProviderConnection,
      resolveProviderServiceUrl,
    }: typeof import('@/backend/ai/provider/providerConnection') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/ai/provider/providerConnection');
    const {
      readDiagnosticDataState,
    }: typeof import('@/backend/data/services/diagnosticDataState') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/data/services/diagnosticDataState');
    const { createDiagnosticsModule }: typeof import('@/backend/services/diagnostics') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/diagnostics');
    return createDiagnosticsModule({
      get bundle() {
        return infrastructure.diagnostics;
      },
      resolveConnection: resolveProviderConnection,
      resolveServiceUrl: resolveProviderServiceUrl,
      model: services.model,
      provider: services.provider,
      applicationData: (context, signal) => readDiagnosticDataState(dbService, context, signal),
      runtimeStorage: async (signal) => {
        const runtime = infrastructure.languageServing.conversations;
        if (!runtime?.inspectStorage) throw new Error('Runtime storage inspection is unavailable');
        return runtime.inspectStorage(signal);
      },
      language: () =>
        resolveAppLanguage(
          services.preference.readCached('app.language'),
          getLocales().map((locale) => locale.languageTag),
        ),
      oauthSignedIn: async (provider) =>
        infrastructure.providerAccounts.getCapabilities(provider).flow === 'interactive' &&
        (await infrastructure.providerAccounts.getStatus(provider.id)).signedIn,
      plugins: async () => {
        const { items } = await services.mcpServer.list({ isEnabled: true });
        const selected = items.slice(0, 200);
        const states = services.mcpRuntime.getCachedConnectionStates(selected);
        const connections = selected.map((server) => ({ state: states[server.id] ?? 'disabled' }));
        return {
          enabledCount: items.length,
          connectedCount: connections.filter((entry) => entry.state === 'connected').length,
          truncated: selected.length < items.length,
          connections,
        };
      },
      agent: createDiagnosticAgent({
        runtime: {
          preflightModel: (model) => infrastructure.languageServing.preflightModel(model),
          open: () => getLanguageServing().open(),
        },
        onUsage: async (report) => {
          try {
            await services.aiUsageRecord.recordInvocation({
              ...report,
              context: { ...report.context, source: null, messageRef: null },
              modality: 'language',
            });
          } catch {
            loggerService
              .withContext('Diagnostics')
              .warn('Failed to record diagnostic model usage');
          }
        },
      }),
    });
  });
  const getPaintings = deferModule(() => {
    const {
      createPaintingsModule,
    }: typeof import('@/backend/services/paintings/createPaintingsModule') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/paintings/createPaintingsModule');
    return createPaintingsModule({
      get scopes() {
        return infrastructure.resourceScopes;
      },
      db: { withWriteTx: (fn) => dbService.withWriteTx(fn) },
      files: services.fileContent,
      jobs: {
        cancelGenerate: async (jobId) => {
          await services.jobRuntime.cancel(jobId);
        },
        enqueueGenerateTx: (tx, input, opts) =>
          services.jobRuntime.enqueueTx(tx, 'painting.generate', input, opts),
        findActiveGenerateTx: (tx, idempotencyKey) =>
          services.job.findActiveByIdempotencyKeyTx(tx, idempotencyKey),
      },
      paintings: services.painting,
      getModel: (id) => services.model.getById(id),
    });
  });
  const getMcpServerMutations = deferModule(() => {
    const { createMcpServerMutations }: typeof import('@/backend/data/api/handlers/mcpServers') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/data/api/handlers/mcpServers');
    return createMcpServerMutations({
      runtime: {
        invalidateServer: (...args) => services.mcpRuntime.invalidateServer(...args),
        forgetOAuthAuthorization: (id) => services.mcpRuntime.forgetOAuthAuthorization(id),
      },
      servers: services.mcpServer,
    });
  });
  const getProviders = deferModule(() => {
    const {
      providerRegistryService,
    }: typeof import('@/backend/data/services/ProviderRegistryService') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/data/services/ProviderRegistryService');
    const {
      createProvidersModule,
    }: typeof import('@/backend/services/providers/createProvidersModule') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/providers/createProvidersModule');
    const {
      deleteProviderAvatar,
      getProviderAvatarUri,
      saveProviderAvatar,
    }: typeof import('@/backend/services/providers/providerAvatarStorage') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/providers/providerAvatarStorage');
    const {
      providerRegistryUpdates,
    }: typeof import('@/backend/services/providers/providerRegistryUpdates') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/providers/providerRegistryUpdates');
    return createProvidersModule({
      getRegion: () => infrastructure.region.getRegion(),
      accounts: infrastructure.providerAccounts,
      hasAvailableModels: async (provider) =>
        (await services.model.list({ providerId: provider.id, enabled: true })).some((model) =>
          getModelSupport().isModelSupportedBySystem(provider, model),
        ),
      avatars: {
        persist: saveProviderAvatar,
        remove: deleteProviderAvatar,
        resolve: getProviderAvatarUri,
      },
      catalog: {
        isExcluded: (providerId) =>
          providerRegistryService.isProviderExcludedFromCatalog(providerId),
        list: () => providerRegistryService.loadProviders(),
      },
      providers: {
        get: (id) => services.provider.getByProviderId(id),
        keys: async (id) => (await services.provider.listApiKeys(id)).keys,
        auth: (id) => services.provider.getAuthConfig(id),
        enable: (id) => services.provider.update(id, { isEnabled: true }),
        create: (input) => services.provider.create(input),
        find: async (providerId) => {
          const row = await services.provider.getRowByProviderId(providerId);
          return row ? services.provider.getByProviderId(providerId) : null;
        },
        list: () => services.provider.list(),
      },
      registryUpdates: {
        ensureReady: (options) => infrastructure.providerRegistryUpdater.ensureReady(options),
        apply: () => infrastructure.providerRegistryUpdater.applyUpdate(),
        subscribe: (listener) => providerRegistryUpdates.subscribe(listener),
      },
    });
  });
  const getAgentProfiles = deferModule(() => {
    const { createAgentProfiles }: typeof import('@/backend/services/agents/createAgentProfiles') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/agents/createAgentProfiles');
    return createAgentProfiles(services.agentData, infrastructure.memory.operations);
  });
  const getAgentAvatars = deferModule(() => {
    const { agentAvatarImages }: typeof import('@/backend/services/agents/agentAvatarStorage') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/agents/agentAvatarStorage');
    const { createAgentAvatars }: typeof import('@/backend/services/agents/createAgentAvatars') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/agents/createAgentAvatars');
    const agentProfiles = getAgentProfiles();
    return createAgentAvatars({
      agents: {
        getById: agentProfiles.getById,
        setAvatar: async (...args) =>
          agentProfiles.withSoul(await services.agentData.setAvatar(...args)),
      },
      images: agentAvatarImages,
    });
  });
  const getMemory = deferModule(() => {
    const {
      createMemoryModule,
    }: typeof import('@/backend/services/agentMemory/createMemoryModule') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/agentMemory/createMemoryModule');
    return createMemoryModule(infrastructure.memory);
  });
  const getProfile = deferModule(() => {
    const {
      createUserContentImageStorage,
    }: typeof import('@/backend/services/file/userContentImageStorage') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/file/userContentImageStorage');
    const {
      USER_AVATAR_IMAGE_CONFIG,
      replaceUserAvatar,
      resolveUserAvatarUri,
    }: typeof import('@/backend/services/profile/userAvatarStorage') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/profile/userAvatarStorage');
    const { createProfileModule }: typeof import('@/backend/services/profile/createProfileModule') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/profile/createProfileModule');
    const userContentImages = createUserContentImageStorage(USER_AVATAR_IMAGE_CONFIG);
    return createProfileModule({
      avatars: {
        replace: (sourceUri, previousAvatar, persist) =>
          replaceUserAvatar(userContentImages, sourceUri, previousAvatar, persist),
        resolve: (avatar) => resolveUserAvatarUri(userContentImages, avatar),
      },
      preferences: {
        readAvatar: () => services.preference.readCached('app.user.avatar'),
        writeAvatar: (avatar) => services.preference.set('app.user.avatar', avatar),
      },
    });
  });
  const getSystemEntry = deferModule(() => {
    const {
      createSystemEntryModule,
      createSystemShareImporter,
    }: typeof import('@/backend/services/systemEntry') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/systemEntry');
    return createSystemEntryModule({
      importFiles: createSystemShareImporter(getExportFiles()),
    });
  });
  const skillStorageWrites = new Set<Promise<unknown>>();
  let skillsStopped = false;
  const getSkills = deferModule(() => {
    const {
      createSkillMarketplace,
      createGithubSkillClients,
      createGithubSkillSource,
      createCherryinSkillClient,
      createCherryinSkillSource,
      createSkillsModule,
      skillStorage,
    }: typeof import('@/backend/services/skill') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/skill');
    const getGithubSkills = deferModule(() => createGithubSkillSource(createGithubSkillClients()));
    const getCherryinClient = deferModule(createCherryinSkillClient);
    const getCherryinSkills = deferModule(() => createCherryinSkillSource(getCherryinClient()));
    const getSkillMarketplace = deferModule(() =>
      createSkillMarketplace(getGithubSkills(), {
        client: getCherryinClient(),
        source: getCherryinSkills(),
      }),
    );
    return createSkillsModule({
      marketplace: createLazyServicePort(getSkillMarketplace),
      db: {
        async withWriteTx(fn) {
          storageMutationGate.assertWritable();
          if (skillsStopped) throw new Error('Skill storage has stopped');
          const pending = dbService.withWriteTx(async (tx) => {
            if (skillsStopped) throw new Error('Skill storage has stopped');
            return fn(tx);
          });
          skillStorageWrites.add(pending);
          try {
            return await pending;
          } finally {
            skillStorageWrites.delete(pending);
          }
        },
      },
      skills: services.agentGlobalSkill,
      readAuthor: () => services.preference.get('app.user.name'),
      storage: skillStorage,
      sources: {
        github: createLazyServicePort(getGithubSkills),
        cherryin: createLazyServicePort(getCherryinSkills),
      },
      agentExists: (agentId) =>
        services.agentData.getById(agentId).then(
          () => true,
          () => false,
        ),
    });
  });

  const appLanguage = (preference: string | null) =>
    resolveAppLanguage(
      preference,
      getLocales().map((locale) => locale.languageTag),
    );
  const getVoice = deferModule(() => {
    const { createVoice }: typeof import('@/backend/services/voice') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/voice');
    return createVoice({
      getRegion: async () => (await infrastructure.region.getRegion()) ?? 'CN',
      preference: services.preference,
      permissions: services.devicePermissions,
      language: () => appLanguage(services.preference.readCached('app.language')),
      transcriptionLanguage: () =>
        appLanguage(
          services.preference.readCached('feature.voice.transcription_language') ??
            services.preference.readCached('app.language'),
        ),
      dictationLanguage: () =>
        appLanguage(
          services.preference.readCached('feature.voice.dictation_language') ??
            services.preference.readCached('app.language'),
        ),
    });
  });

  let configuredAgent: MobileAgentHost | undefined;
  const {
    createMemoryMaintenance,
  }: typeof import('@/backend/services/agentMemory/memoryMaintenance') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- configure maintenance lazily without resolving PostReady services
    require('@/backend/services/agentMemory/memoryMaintenance');
  infrastructure.memory.configureMaintenance(
    createMemoryMaintenance({
      db: dbService,
      memory: infrastructure.memory,
      preference: services.preference,
      get jobs() {
        return services.jobRuntime;
      },
      isIdle: () => !(configuredAgent?.hasPendingStorageWork() ?? false),
      async model() {
        const { DreamingError }: typeof import('@cherrystudio/memory') =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep memory model dependencies out of startup
          require('@cherrystudio/memory');
        const { estimateTokenCount }: typeof import('tokenx') =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep token estimation out of startup
          require('tokenx');
        const id = await services.preference.get('agent.default_model_id');
        if (!id || !isUniqueModelId(id)) throw new DreamingError('model');
        const selected = parseUniqueModelId(id);
        const languageServing = getLanguageServing();
        const limits = await languageServing.preflightModel(selected);
        if (limits.contextWindow < 4096) throw new DreamingError('budget');
        return {
          id,
          contextWindow: limits.contextWindow,
          maxInputTokens: limits.maxInputTokens,
          maxOutputTokens: limits.maxOutputTokens,
          countTokens: estimateTokenCount,
          generate: (request) =>
            languageServing.generateText(
              {
                model: selected,
                instructions: request.instructions,
                text: request.text,
                options: { reasoningEffort: 'none', maxOutputTokens: request.maxOutputTokens },
              },
              {
                signal: request.signal,
                onUsage: (report) =>
                  services.aiUsageRecord.recordInvocation({
                    ...report,
                    context: { ...report.context, messageRef: null, source: null },
                    modality: 'language',
                  }),
              },
            ),
        };
      },
    }),
  );
  const acceptingListeners = new Set<() => void>();
  const notifyAccepting = () => {
    for (const listener of acceptingListeners) listener();
  };
  const resolveAgent = () => {
    if (configuredAgent) return configuredAgent;
    getLanguageServing();
    const agent = services.agent;
    agent.configureSkills(getSkills());
    infrastructure.agentHostDependencies.configureVoice(voice);
    configuredAgent = agent;
    agent.subscribeAccepting(notifyAccepting);
    if (agent.isAccepting()) notifyAccepting();
    return agent;
  };
  const agent = createLazyServicePort<Backend['agent']>(resolveAgent, {
    isAccepting: () => configuredAgent?.isAccepting() ?? false,
    subscribeAccepting: (listener) => {
      acceptingListeners.add(listener);
      return () => {
        acceptingListeners.delete(listener);
      };
    },
  });
  const remoteAgent = createLazyServicePort<Backend['remoteAgent']>(
    () => infrastructure.remoteAgent,
  );
  const cloud = createLazyServicePort<Backend['cloud']>(() => infrastructure.cloud);
  const ssh = createLazyServicePort<Backend['ssh']>(() => infrastructure.ssh, {
    isAvailable: infrastructure.isSshAvailable ?? (() => infrastructure.ssh.isAvailable()),
  });
  const voice = createLazyServicePort<Backend['voice']>(() => getVoice().module);
  let plugins: Backend['plugins'] | undefined;

  const getAppUpdate = deferModule(() => {
    const { createAppUpdateModule }: typeof import('@/backend/services/appUpdate') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/appUpdate');
    return createAppUpdateModule({
      getRegion: () => infrastructure.region.getRegion(),
      requestInstallPermission: () =>
        services.devicePermissions.requestPackageInstallAuthorization(),
    });
  });
  const getAgentTemplates = deferModule(() => {
    const { createAgentTemplatesModule }: typeof import('@/backend/services/agentTemplates') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/agentTemplates');
    return createAgentTemplatesModule({
      getRegion: () => infrastructure.region.getRegion(),
    });
  });
  const getUuRemote = deferModule(() => {
    const { createUuRemoteModule }: typeof import('@/backend/services/uuRemote') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/uuRemote');
    return createUuRemoteModule({
      connectionExists: async (id) => {
        const connection = await infrastructure.desktopStore.getById(id).catch(() => null);
        return connection !== null;
      },
    });
  });

  const getTranslation = deferModule(() => {
    const { createTranslationModule }: typeof import('@/backend/services/translation') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
      require('@/backend/services/translation');
    return createTranslationModule({
      ai: {
        generateText: (request, options) =>
          getLanguageServing().generateText(request, {
            ...options,
            onUsage: async (report) => {
              try {
                await services.aiUsageRecord.recordInvocation({
                  ...report,
                  context: { ...report.context, messageRef: null, source: null },
                  modality: 'language',
                });
              } catch {
                loggerService
                  .withContext('TranslationModule')
                  .warn('Failed to record translation usage');
              }
            },
          }),
      },
      cloud: {
        getState: () => infrastructure.cloud.getState(),
        refresh: (mode) => infrastructure.cloud.refresh(mode),
      },
      preference: services.preference,
      models: services.model,
      screenAwake: { acquire: (tag) => infrastructure.screenAwake.acquire(tag) },
    });
  });

  const getFile = deferModule((): Backend['file'] => ({
    observeFileOcr: services.fileContent.observeFileOcr,
    createInternalEntry: services.fileContent.createInternalEntry,
    prepareWorkspaceAttachment: services.fileContent.prepareWorkspaceAttachment,
    editImage: services.fileContent.editImage,
    delete: services.fileContent.delete,
    moveToTrash: (id) => infrastructure.trash.trashFile(FileEntryIdSchema.parse(id)),
    prepareAttachments: services.fileContent.prepareAttachments,
    generatePreviewUri: services.fileContent.generatePreviewUri,
    getTrashThumbnailUri: services.fileContent.getTrashThumbnailUri,
    getUri: services.fileContent.getUri,
    resolveUris: services.fileContent.resolveUris,
  }));

  return {
    resolveAgent,
    disposeVoice: () => getVoice.peek()?.dispose() ?? Promise.resolve(),
    disposeAppUpdate: () => getAppUpdate.peek()?.dispose() ?? Promise.resolve(),
    disposeAgentTemplates: () => getAgentTemplates.peek()?.dispose() ?? Promise.resolve(),
    disposeUuRemote: () => getUuRemote.peek()?.dispose() ?? Promise.resolve(),
    disposeDiagnostics: () => getDiagnostics.peek()?.dispose() ?? Promise.resolve(),
    disposeDeepseekImport: () => getDeepseekImport.peek()?.dispose() ?? Promise.resolve(),
    hasPendingDeepseekImport: () => getDeepseekImport.peek()?.hasPendingStorageWork() ?? false,
    disposeSystemEntry: () => getSystemEntry.peek()?.dispose() ?? Promise.resolve(),
    hasPendingSkillStorageWork: () => skillStorageWrites.size > 0,
    disposeSkills: async () => {
      skillsStopped = true;
      await Promise.allSettled([...skillStorageWrites]);
    },
    initializeSkills: async () => {
      try {
        await getSkills().reconcileStorage();
      } catch (error) {
        loggerService
          .withContext('SkillsModule')
          .warn('Skill storage reconciliation failed', { error });
      }
    },
    backend: {
      account: infrastructure.account,
      cloud,
      appUpdate: createLazyServicePort<Backend['appUpdate']>(getAppUpdate),
      get backgroundExecution() {
        return infrastructure.backgroundExecution;
      },
      get backup() {
        return infrastructure.backup;
      },
      deepseekImport: createLazyServicePort<Backend['deepseekImport']>(getDeepseekImport),
      get systemEntry() {
        return getSystemEntry().module;
      },
      agent,
      agentTemplates: createLazyServicePort<Backend['agentTemplates']>(getAgentTemplates),
      remoteAgent,
      get desktopConnections() {
        if (!desktopConnections) {
          const runtime = infrastructure.desktopConnections;
          runtime.configure(
            infrastructure.desktopStore,
            (options) => infrastructure.providerRegistryUpdater.ensureReady(options),
            infrastructure.desktopConnectionManager,
          );
          desktopConnections = runtime;
        }
        return desktopConnections;
      },
      uuRemote: createLazyServicePort<Backend['uuRemote']>(() => getUuRemote().module),
      ssh,
      diagnostics: createLazyServicePort<Backend['diagnostics']>(() => getDiagnostics().module),
      get documentExport() {
        if (!documentExport) {
          const runtime = infrastructure.documentExport;
          const {
            createDocumentExportDependencies,
          }: typeof import('@/backend/services/documentExport') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
            require('@/backend/services/documentExport');
          runtime.configure(createDocumentExportDependencies(getExportFiles()));
          documentExport = runtime;
        }
        return documentExport;
      },
      file: createLazyServicePort<Backend['file']>(getFile),
      mcp: createLazyServicePort<Backend['mcp']>(() => services.mcpRuntime),
      memory: createLazyServicePort<Backend['memory']>(getMemory),
      models: createLazyServicePort<Backend['models']>(getModels),
      paintings: createLazyServicePort<Backend['paintings']>(getPaintings),
      permissions: createLazyServicePort<Backend['permissions']>(() => services.devicePermissions),
      get plugins() {
        if (!plugins) {
          const runtime = services.mcpRuntime;
          const { createPluginsModule }: typeof import('@/backend/services/builtInMcp') =
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
            require('@/backend/services/builtInMcp');
          plugins = createPluginsModule(runtime, runtime.pluginAuthorizations);
        }
        return plugins;
      },
      get profile() {
        return getProfile();
      },
      get providers() {
        return getProviders();
      },
      get skills() {
        return getSkills();
      },
      translation: createLazyServicePort<Backend['translation']>(getTranslation),
      get webSearch() {
        return services.webSearch;
      },
      voice,
    },
    dataApiDependencies: {
      get agentAvatars() {
        return getAgentAvatars();
      },
      get agents(): AgentData {
        const agentProfiles = getAgentProfiles();
        return {
          ...agentProfiles,
          delete: (...args) => services.agentData.delete(...args),
          reorder: (...args) => services.agentData.reorder(...args),
          reorderBatch: (...args) => services.agentData.reorderBatch(...args),
        };
      },
      get mcpServerMutations() {
        return getMcpServerMutations();
      },
      get pluginCatalog() {
        const { getBuiltInPluginCatalog }: typeof import('@/backend/services/builtInMcp') =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep this module out of backend composition startup
          require('@/backend/services/builtInMcp');
        return getBuiltInPluginCatalog;
      },
      skillAvailability: { read: (skill) => getSkills().availability.read(skill) },
      skillInstructions: { read: (skill) => getSkills().instructionReader.read(skill) },
      get systemModelSupport() {
        return getSystemModelSupport();
      },
    },
  };
}

function providerConfiguration(provider: {
  defaultChatEndpoint?: NonNullable<
    Parameters<BackendServices['model']['createFromRegistry']>[1]
  >['defaultChatEndpoint'];
  presetProviderId?: NonNullable<
    Parameters<BackendServices['model']['createFromRegistry']>[1]
  >['presetProviderId'];
}) {
  return {
    defaultChatEndpoint: provider.defaultChatEndpoint,
    presetProviderId: provider.presetProviderId,
  };
}
