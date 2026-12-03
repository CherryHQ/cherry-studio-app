import { getLocales } from 'expo-localization';
import { createMMKV } from 'react-native-mmkv';

import { createDiagnosticAgent } from '@/backend/ai/agent/diagnostics';
import type { AgentHostDependencies } from '@/backend/ai/agent/host/AgentHostDependencies';
import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import { checkChatModel } from '@/backend/ai/agent/modelCheck';
import type { AgentRuntime, RuntimeTextGenerator } from '@/backend/ai/agent/runtime';
import {
  resolveProviderConnection,
  resolveProviderServiceUrl,
} from '@/backend/ai/provider/providerConnection';
import {
  createSystemModelSupport,
  type LanguageServingSupport,
} from '@/backend/ai/provider/systemModelSupport';
import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import {
  createMcpServerMutations,
  type McpServerMutations,
} from '@/backend/data/api/handlers/mcpServers';
import type { SystemModelSupportFilter } from '@/backend/data/api/handlers/models';
import type { PluginCatalogReader } from '@/backend/data/api/handlers/pluginCatalog';
import type {
  SkillAvailabilityReader,
  SkillInstructionReader,
} from '@/backend/data/api/handlers/skills';
import type { DbService } from '@/backend/data/db/DbService';
import { DesktopConnectionService } from '@/backend/data/services/DesktopConnectionService';
import { readDiagnosticDataState } from '@/backend/data/services/diagnosticDataState';
import { FileEntryService } from '@/backend/data/services/FileEntryService';
import { materializeRemoteModels } from '@/backend/data/services/materializeRemoteModels';
import { ProviderAccountService } from '@/backend/data/services/ProviderAccountService';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { RemoteAgentCommandJournal } from '@/backend/data/services/RemoteAgentCommandJournal';
import { agentAvatarImages } from '@/backend/services/agents/agentAvatarStorage';
import {
  type AgentAvatars,
  createAgentAvatars,
} from '@/backend/services/agents/createAgentAvatars';
import { createAgentTemplatesModule } from '@/backend/services/agentTemplates';
import { createAppUpdateModule } from '@/backend/services/appUpdate';
import type { BackupRuntime } from '@/backend/services/backup';
import { createPluginsModule, getBuiltInPluginCatalog } from '@/backend/services/builtInMcp';
import { DeepseekImportRuntime } from '@/backend/services/deepseekImport';
import type {
  DesktopConnectionManager,
  DesktopConnectionRuntime,
} from '@/backend/services/desktopConnections';
import { createDiagnosticsModule } from '@/backend/services/diagnostics';
import {
  createDocumentExportDependencies,
  type DocumentExportRuntime,
} from '@/backend/services/documentExport';
import { createUserContentImageStorage } from '@/backend/services/file/userContentImageStorage';
import { createModelsModule } from '@/backend/services/models/createModelsModule';
import { createPaintingsModule } from '@/backend/services/paintings/createPaintingsModule';
import { createProfileModule } from '@/backend/services/profile/createProfileModule';
import {
  replaceUserAvatar,
  resolveUserAvatarUri,
  USER_AVATAR_IMAGE_CONFIG,
} from '@/backend/services/profile/userAvatarStorage';
import {
  cherryInAccountDefinition,
  type ProviderAccountRuntime,
} from '@/backend/services/providers/account';
import { createProvidersModule } from '@/backend/services/providers/createProvidersModule';
import {
  deleteProviderAvatar,
  getProviderAvatarUri,
  saveProviderAvatar,
} from '@/backend/services/providers/providerAvatarStorage';
import type { ProviderRegistryUpdaterService } from '@/backend/services/providers/ProviderRegistryUpdaterService';
import { providerRegistryUpdates } from '@/backend/services/providers/providerRegistryUpdates';
import type { NetworkRegion } from '@/backend/services/region';
import type { RemoteAgentRuntime, RemoteBackgroundExecution } from '@/backend/services/remoteAgent';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import {
  createSkillMarketplace,
  createGithubSkillClients,
  createGithubSkillSource,
  createCherryinSkillClient,
  createCherryinSkillSource,
  createSkillsModule,
  skillStorage,
} from '@/backend/services/skill';
import type { SshRuntime } from '@/backend/services/ssh';
import { createSystemEntryModule, createSystemShareImporter } from '@/backend/services/systemEntry';
import { createTranslationModule } from '@/backend/services/translation';
import type { TrashRuntime } from '@/backend/services/trash';
import { createUuRemoteModule } from '@/backend/services/uuRemote';
import { createVoice } from '@/backend/services/voice';
import type { BackendServices } from '@/bootstrap/composition/createBackendServices';
import type { Backend } from '@/shared/contracts';
import type { AccountModule } from '@/shared/contracts/account';
import type { BackgroundExecutionModule } from '@/shared/contracts/backgroundExecution';
import type { CloudModule } from '@/shared/contracts/cloud';
import type { DiagnosticsModule } from '@/shared/contracts/diagnostics';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { profileScopedName } from '@/shared/data/activeProfile';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { UniqueModelId } from '@/shared/data/types/model';
import { resolveAppLanguage } from '@/shared/utils/languages';

import { createDeferredProviderAccountAdapter } from './createDeferredProviderAccountAdapter';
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
    mcpServerMutations: McpServerMutations;
    pluginCatalog: PluginCatalogReader;
    skillAvailability: SkillAvailabilityReader;
    skillInstructions: SkillInstructionReader;
    systemModelSupport: SystemModelSupportFilter;
  };
};

function createLazyMmkv(id: string) {
  let instance: ReturnType<typeof createMMKV> | undefined;
  const open = () => {
    if (!instance) instance = createMMKV({ id });
    return instance;
  };
  return {
    getAllKeys: () => open().getAllKeys(),
    getBoolean: (key: string) => open().getBoolean(key),
    getString: (key: string) => open().getString(key),
    remove: (key: string) => open().remove(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => open().set(key, value),
  };
}

export function createBackend(
  services: BackendServices,
  infrastructure: {
    agentHostDependencies: Pick<AgentHostDependencies, 'configureVoice'>;
    backgroundExecution: BackgroundExecutionModule;
    remoteBackground: RemoteBackgroundExecution;
    dbService: DbService;
    resourceScopes: ResourceScopeCoordinator;
    screenAwake: ScreenAwakePort;
    providerAccounts: ProviderAccountRuntime;
    backup: BackupRuntime;
    documentExport: DocumentExportRuntime;
    desktopConnections: DesktopConnectionRuntime;
    ssh: SshRuntime;
    isSshAvailable?: () => boolean;
    desktopConnectionManager: DesktopConnectionManager;
    remoteAgent: RemoteAgentRuntime;
    diagnostics: Pick<DiagnosticsModule, 'uploadBundle' | 'getReportStatus'>;
    languageServing: LanguageServingSupport & AgentRuntime & RuntimeTextGenerator;
    supportsLanguageModel?: LanguageServingSupport['supportsLanguageModel'];
    providerRegistryUpdater: Pick<ProviderRegistryUpdaterService, 'applyUpdate' | 'ensureReady'>;
    region: { getRegion(): Promise<NetworkRegion | null> };
    trash: Pick<TrashRuntime, 'trashFile'>;
    account: AccountModule;
    cloud: CloudModule;
  },
): BackendComposition {
  const { dbService } = infrastructure;
  let deepseekImportInstance: DeepseekImportRuntime | undefined;
  const getDeepseekImport = () => {
    deepseekImportInstance ??= new DeepseekImportRuntime(dbService, services.preference);
    return deepseekImportInstance;
  };
  const deepseekImport = createLazyServicePort<Backend['deepseekImport']>(getDeepseekImport);
  const runtimeAccounts = createDeferredProviderAccountAdapter(
    () => infrastructure.languageServing.providerAccounts,
  );
  infrastructure.providerAccounts.configure(
    new ProviderAccountService(dbService),
    [cherryInAccountDefinition],
    runtimeAccounts.port,
  );
  const getLanguageServing = () => {
    // Model work can use saved OAuth credentials before the account UI is opened.
    runtimeAccounts.prepare();
    return infrastructure.languageServing;
  };
  // Capture this host's database; late work never resolves a replacement host.
  const exportFiles = new FileEntryService(dbService);
  const lazyFileContent = createLazyServicePort(() => services.fileContent);
  infrastructure.remoteAgent.configure({
    connections: infrastructure.desktopConnectionManager,
    files: lazyFileContent,
    background: infrastructure.remoteBackground,
    journal: new RemoteAgentCommandJournal(
      createLazyMmkv(profileScopedName('cherry-remote-agent-commands')),
    ),
  });
  const desktopStore = new DesktopConnectionService(dbService, (provider) =>
    infrastructure.providerAccounts.getCapabilities(provider),
  );
  const connectionIntents = createLazyMmkv(profileScopedName('cherry-desktop-connection-intents'));
  infrastructure.desktopConnectionManager.configure(desktopStore, {
    isDisconnected: (id) => connectionIntents.getBoolean(id) ?? false,
    setDisconnected: (id, disconnected) => {
      if (disconnected) connectionIntents.set(id, true);
      else connectionIntents.remove(id);
    },
  });
  let desktopConnections: DesktopConnectionRuntime | undefined;
  let documentExport: DocumentExportRuntime | undefined;
  const { filterModelsSupportedBySystem, isModelSupportedBySystem } = createSystemModelSupport({
    supportsLanguageModel:
      infrastructure.supportsLanguageModel ??
      ((provider, model) => infrastructure.languageServing.supportsLanguageModel(provider, model)),
  });
  const systemModelSupport: SystemModelSupportFilter = {
    filter: async (candidateModels) =>
      filterModelsSupportedBySystem(candidateModels, await services.provider.list()),
  };
  let modelsInstance: Backend['models'] | undefined;
  const getModels = () => {
    modelsInstance ??= createModelsModule({
      ai: {
        listModels: async (input) => {
          const provider = await services.provider.getByProviderId(input.providerId);
          const listedModels = await getLanguageServing().listAuthenticatedModels?.(
            provider,
            input.requestOptions.signal,
          );
          return listedModels ?? services.ai.listModels(input);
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
      isSystemSupportedModel: isModelSupportedBySystem,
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
    return modelsInstance;
  };
  const models = createLazyServicePort<Backend['models']>(getModels);
  let diagnosticsInstance: ReturnType<typeof createDiagnosticsModule> | undefined;
  const getDiagnostics = () => {
    diagnosticsInstance ??= createDiagnosticsModule({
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
    return diagnosticsInstance;
  };
  const diagnosticsPort = createLazyServicePort<Backend['diagnostics']>(
    () => getDiagnostics().module,
  );
  let paintingsInstance: Backend['paintings'] | undefined;
  const getPaintings = () => {
    paintingsInstance ??= createPaintingsModule({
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
    return paintingsInstance;
  };
  const paintings = createLazyServicePort<Backend['paintings']>(getPaintings);
  const mcpServerMutations = createMcpServerMutations({
    runtime: {
      invalidateServer: (...args) => services.mcpRuntime.invalidateServer(...args),
      forgetOAuthAuthorization: (id) => services.mcpRuntime.forgetOAuthAuthorization(id),
    },
    servers: services.mcpServer,
  });
  const providers = createProvidersModule({
    getRegion: () => infrastructure.region.getRegion(),
    accounts: infrastructure.providerAccounts,
    hasAvailableModels: async (provider) =>
      (await services.model.list({ providerId: provider.id, enabled: true })).some((model) =>
        isModelSupportedBySystem(provider, model),
      ),
    avatars: {
      persist: saveProviderAvatar,
      remove: deleteProviderAvatar,
      resolve: getProviderAvatarUri,
    },
    catalog: {
      isExcluded: (providerId) => providerRegistryService.isProviderExcludedFromCatalog(providerId),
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
  const agentAvatars = createAgentAvatars({
    agents: services.agentData,
    images: agentAvatarImages,
  });
  const userContentImages = createUserContentImageStorage(USER_AVATAR_IMAGE_CONFIG);
  const profile = createProfileModule({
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

  const systemEntry = createSystemEntryModule({
    importFiles: createSystemShareImporter(exportFiles),
  });
  let githubSkillsInstance: ReturnType<typeof createGithubSkillSource> | undefined;
  const getGithubSkills = () => {
    githubSkillsInstance ??= createGithubSkillSource(createGithubSkillClients());
    return githubSkillsInstance;
  };
  let cherryinClientInstance: ReturnType<typeof createCherryinSkillClient> | undefined;
  const getCherryinClient = () => {
    cherryinClientInstance ??= createCherryinSkillClient();
    return cherryinClientInstance;
  };
  let cherryinSkillsInstance: ReturnType<typeof createCherryinSkillSource> | undefined;
  const getCherryinSkills = () => {
    cherryinSkillsInstance ??= createCherryinSkillSource(getCherryinClient());
    return cherryinSkillsInstance;
  };
  let skillMarketplaceInstance: ReturnType<typeof createSkillMarketplace> | undefined;
  const getSkillMarketplace = () => {
    skillMarketplaceInstance ??= createSkillMarketplace(getGithubSkills(), {
      client: getCherryinClient(),
      source: getCherryinSkills(),
    });
    return skillMarketplaceInstance;
  };
  const githubSkills = createLazyServicePort(getGithubSkills);
  const cherryinSkills = createLazyServicePort(getCherryinSkills);
  const skillMarketplace = createLazyServicePort(getSkillMarketplace);
  const skillStorageWrites = new Set<Promise<unknown>>();
  let skillsStopped = false;
  const skills = createSkillsModule({
    marketplace: skillMarketplace,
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
      github: githubSkills,
      cherryin: cherryinSkills,
    },
    agentExists: (agentId) =>
      services.agentData.getById(agentId).then(
        () => true,
        () => false,
      ),
  });

  const appLanguage = (preference: string | null) =>
    resolveAppLanguage(
      preference,
      getLocales().map((locale) => locale.languageTag),
    );
  let voiceInstance: ReturnType<typeof createVoice> | undefined;
  const getVoice = () => {
    voiceInstance ??= createVoice({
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
    return voiceInstance;
  };
  const voicePort = createLazyServicePort<Backend['voice']>(() => getVoice().module);

  let configuredAgent: MobileAgentHost | undefined;
  const resolveAgent = () => {
    if (configuredAgent) return configuredAgent;
    getLanguageServing();
    const agent = services.agent;
    agent.configureSkills(skills);
    infrastructure.agentHostDependencies.configureVoice(voicePort);
    return (configuredAgent = agent);
  };
  // The conversation provider captures this port during render.
  const agent = createLazyServicePort<Backend['agent']>(resolveAgent);
  const cloud = createLazyServicePort<Backend['cloud']>(() => infrastructure.cloud);
  const mcp = createLazyServicePort<Backend['mcp']>(() => services.mcpRuntime);
  const permissions = createLazyServicePort<Backend['permissions']>(
    () => services.devicePermissions,
  );
  const sshBase = createLazyServicePort<Backend['ssh']>(() => infrastructure.ssh);
  const isSshAvailable = infrastructure.isSshAvailable ?? (() => infrastructure.ssh.isAvailable());
  const ssh = new Proxy(sshBase, {
    get(target, key, receiver) {
      if (key === 'isAvailable') return isSshAvailable;
      return Reflect.get(target, key, receiver);
    },
  });
  let plugins: Backend['plugins'] | undefined;

  let appUpdateInstance: ReturnType<typeof createAppUpdateModule> | undefined;
  const getAppUpdate = () => {
    appUpdateInstance ??= createAppUpdateModule({
      getRegion: () => infrastructure.region.getRegion(),
      requestInstallPermission: () =>
        services.devicePermissions.requestPackageInstallAuthorization(),
    });
    return appUpdateInstance;
  };
  const appUpdate = createLazyServicePort<Backend['appUpdate']>(getAppUpdate);

  let agentTemplatesInstance: ReturnType<typeof createAgentTemplatesModule> | undefined;
  const getAgentTemplates = () => {
    agentTemplatesInstance ??= createAgentTemplatesModule({
      getRegion: () => infrastructure.region.getRegion(),
    });
    return agentTemplatesInstance;
  };
  const agentTemplates = createLazyServicePort<Backend['agentTemplates']>(getAgentTemplates);

  let uuRemoteInstance: ReturnType<typeof createUuRemoteModule> | undefined;
  const getUuRemote = () => {
    uuRemoteInstance ??= createUuRemoteModule({
      connectionExists: async (id) => {
        const connection = await desktopStore.getById(id).catch(() => null);
        return connection !== null;
      },
    });
    return uuRemoteInstance;
  };
  const uuRemotePort = createLazyServicePort<Backend['uuRemote']>(() => getUuRemote().module);

  let fileModuleInstance: Backend['file'] | undefined;
  const getFileModule = (): Backend['file'] => {
    fileModuleInstance ??= {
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
    };
    return fileModuleInstance;
  };
  const file = createLazyServicePort<Backend['file']>(getFileModule);

  let translationInstance: Backend['translation'] | undefined;
  const getTranslation = () => {
    translationInstance ??= createTranslationModule({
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
    return translationInstance;
  };
  const translation = createLazyServicePort<Backend['translation']>(getTranslation);

  return {
    resolveAgent,
    disposeVoice: () => voiceInstance?.dispose() ?? Promise.resolve(),
    disposeAppUpdate: () => appUpdateInstance?.dispose() ?? Promise.resolve(),
    disposeAgentTemplates: () => agentTemplatesInstance?.dispose() ?? Promise.resolve(),
    disposeUuRemote: () => uuRemoteInstance?.dispose() ?? Promise.resolve(),
    disposeDiagnostics: () => diagnosticsInstance?.dispose() ?? Promise.resolve(),
    disposeDeepseekImport: () => deepseekImportInstance?.dispose() ?? Promise.resolve(),
    hasPendingDeepseekImport: () => deepseekImportInstance?.hasPendingStorageWork() ?? false,
    disposeSystemEntry: systemEntry.dispose,
    hasPendingSkillStorageWork: () => skillStorageWrites.size > 0,
    disposeSkills: async () => {
      skillsStopped = true;
      await Promise.allSettled([...skillStorageWrites]);
    },
    initializeSkills: async () => {
      try {
        await skills.reconcileStorage();
      } catch (error) {
        loggerService
          .withContext('SkillsModule')
          .warn('Skill storage reconciliation failed', { error });
      }
    },
    backend: {
      account: infrastructure.account,
      cloud,
      appUpdate,
      get backgroundExecution() {
        return infrastructure.backgroundExecution;
      },
      backup: infrastructure.backup,
      deepseekImport,
      systemEntry: systemEntry.module,
      agent,
      agentTemplates,
      remoteAgent: infrastructure.remoteAgent,
      get desktopConnections() {
        if (!desktopConnections) {
          const runtime = infrastructure.desktopConnections;
          runtime.configure(
            desktopStore,
            (options) => infrastructure.providerRegistryUpdater.ensureReady(options),
            infrastructure.desktopConnectionManager,
          );
          desktopConnections = runtime;
        }
        return desktopConnections;
      },
      uuRemote: uuRemotePort,
      ssh,
      diagnostics: diagnosticsPort,
      get documentExport() {
        if (!documentExport) {
          const runtime = infrastructure.documentExport;
          runtime.configure(createDocumentExportDependencies(exportFiles));
          documentExport = runtime;
        }
        return documentExport;
      },
      file,
      mcp,
      models,
      paintings,
      permissions,
      get plugins() {
        if (!plugins) {
          const runtime = services.mcpRuntime;
          plugins = createPluginsModule(runtime, runtime.pluginAuthorizations);
        }
        return plugins;
      },
      profile,
      providers,
      skills,
      translation,
      get webSearch() {
        return services.webSearch;
      },
      voice: voicePort,
    },
    dataApiDependencies: {
      agentAvatars,
      mcpServerMutations,
      pluginCatalog: getBuiltInPluginCatalog,
      skillAvailability: skills.availability,
      skillInstructions: skills.instructionReader,
      systemModelSupport,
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
