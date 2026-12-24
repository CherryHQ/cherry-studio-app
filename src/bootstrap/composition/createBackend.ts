import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';

import type { AgentHostDependencies } from '@/backend/ai/agent/host/AgentHostDependencies';
import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AgentRuntime, RuntimeTextGenerator } from '@/backend/ai/agent/runtime';
import type { LanguageServingSupport } from '@/backend/ai/provider/systemModelSupport';
import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { DataApiDependencies } from '@/backend/data/api/handlers/apiHandlers';
import type { SystemModelSupportFilter } from '@/backend/data/api/handlers/models';
import type { DbService } from '@/backend/data/db/DbService';
import type { DesktopConnectionService } from '@/backend/data/services/DesktopConnectionService';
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
import type { TeamAgentModule } from '@/shared/contracts/teamAgent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { UniqueModelId } from '@/shared/data/types/model';
import { resolveAppLanguage } from '@/shared/utils/languages';
import { supportsAnyCloudVoiceModel } from '@/shared/utils/voiceModelSupport';

import { createLazyServicePort } from './createLazyServicePort';

export type BackendDataApiDependencies = Pick<
  DataApiDependencies,
  | 'agentAvatars'
  | 'mcpServerMutations'
  | 'pluginCatalog'
  | 'skillAvailability'
  | 'skillInstructions'
  | 'systemModelSupport'
>;

export type BootstrapModuleLifecycle = {
  readonly id: string;
  readonly backup:
    | { readonly kind: 'none' }
    | { readonly kind: 'tracked'; readonly busy: () => boolean };
  readonly dispose:
    | { readonly kind: 'none' }
    | { readonly kind: 'beforeHost'; readonly run: () => Promise<void> };
};

export type BackendComposition = {
  backend: Backend;
  resolveAgent(): MobileAgentHost;
  initializeSkills(): Promise<void>;
  moduleLifecycles: readonly BootstrapModuleLifecycle[];
  hasPendingStorageWork(): boolean;
  disposeModules(): Promise<void>;
  dataApiDependencies: BackendDataApiDependencies;
};

function deferModule<T>(create: () => T) {
  let instance: T | undefined;
  return Object.assign(() => (instance ??= create()), { peek: () => instance });
}

function trackStorageWrite<T>(writes: Set<Promise<unknown>>, pending: Promise<T>): Promise<T> {
  writes.add(pending);
  return pending.finally(() => writes.delete(pending));
}

export function createBackend(
  services: BackendServices,
  infrastructure: {
    agentHostDependencies: Pick<AgentHostDependencies, 'configureVoice'>;
    backgroundExecution: BackgroundExecutionModule;
    dbService: DbService;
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
    teamAgent: TeamAgentModule;
    cloud: CloudModule;
  },
): BackendComposition {
  const { dbService } = infrastructure;
  const getDeepseekImport = deferModule(() => {
    const {
      DeepseekImportRuntime,
    }: typeof import('@/backend/services/deepseekImport') = require('@/backend/services/deepseekImport');
    return new DeepseekImportRuntime(dbService, services.preference, {
      cloudState: () => infrastructure.cloud.getState(),
    });
  });
  const getLanguageServing = () => infrastructure.prepareLanguageServing();
  // Capture this host's database; late work never resolves a replacement host.
  const getExportFiles = deferModule(() => {
    const {
      FileEntryService,
    }: typeof import('@/backend/data/services/FileEntryService') = require('@/backend/data/services/FileEntryService');
    return new FileEntryService(dbService);
  });
  let desktopConnections: DesktopConnectionRuntime | undefined;
  let documentExport: DocumentExportRuntime | undefined;
  const getModelSupport = deferModule(() => {
    const {
      createSystemModelSupport,
    }: typeof import('@/backend/ai/provider/systemModelSupport') = require('@/backend/ai/provider/systemModelSupport');
    return createSystemModelSupport({
      supportsLanguageModel:
        infrastructure.supportsLanguageModel ??
        ((provider, model) =>
          infrastructure.languageServing.supportsLanguageModel(provider, model)),
    });
  });
  const getSystemModelSupport = deferModule(
    (): SystemModelSupportFilter => ({
      forPainting: async (models) =>
        getModelSupport().listPaintingModels(models, await services.provider.list(), (id) =>
          services.provider.getAuthConfig(id),
        ),
      filter: async (candidateModels) =>
        getModelSupport().filterModelsSupportedBySystem(
          candidateModels,
          await services.provider.list(),
        ),
    }),
  );
  const getModels = deferModule(() => {
    const {
      checkChatModel,
    }: typeof import('@/backend/ai/agent/modelCheck') = require('@/backend/ai/agent/modelCheck');
    const {
      materializeRemoteModels,
    }: typeof import('@/backend/data/services/materializeRemoteModels') = require('@/backend/data/services/materializeRemoteModels');
    const {
      createModelsModule,
    }: typeof import('@/backend/services/models/createModelsModule') = require('@/backend/services/models/createModelsModule');
    return createModelsModule({
      ai: {
        listModels: async (input) => {
          const provider = await services.provider.getByProviderId(input.providerId);
          const catalog = await getLanguageServing().listAuthenticatedModels?.(
            provider,
            input.requestOptions.signal,
          );
          return catalog ?? services.ai.listModels(input);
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
    const {
      createDiagnosticAgent,
    }: typeof import('@/backend/ai/agent/diagnostics') = require('@/backend/ai/agent/diagnostics');
    const {
      resolveProviderConnection,
      resolveProviderServiceUrl,
    }: typeof import('@/backend/ai/provider/providerConnection') = require('@/backend/ai/provider/providerConnection');
    const {
      readDiagnosticDataState,
    }: typeof import('@/backend/data/services/diagnosticDataState') = require('@/backend/data/services/diagnosticDataState');
    const {
      createDiagnosticsModule,
    }: typeof import('@/backend/services/diagnostics') = require('@/backend/services/diagnostics');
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
  const paintingStorageWrites = new Set<Promise<unknown>>();
  const getPaintings = deferModule(() => {
    const {
      createPaintingsModule,
    }: typeof import('@/backend/services/paintings/createPaintingsModule') = require('@/backend/services/paintings/createPaintingsModule');
    return createPaintingsModule({
      get scopes() {
        return infrastructure.resourceScopes;
      },
      db: {
        withWriteTx: (fn) => trackStorageWrite(paintingStorageWrites, dbService.withWriteTx(fn)),
      },
      files: services.fileContent,
      jobs: {
        cancelGenerate: async (jobId) => {
          await services.jobRuntime.cancel(jobId);
        },
        enqueueGenerateTx: (tx, input, opts) =>
          services.jobRuntime.enqueueTx(tx, 'painting.generate', input, opts),
        findActiveForPaintingTx: async (tx, paintingId) => {
          const active = await services.job.getActiveByTypeTx(tx, 'painting.generate');
          return (
            active.find(
              (job) => (job.input as { paintingId?: unknown } | null)?.paintingId === paintingId,
            ) ?? null
          );
        },
        findActiveGenerateTx: (tx, idempotencyKey) =>
          services.job.findActiveByIdempotencyKeyTx(tx, idempotencyKey),
      },
      paintings: services.painting,
      getModel: (id) => services.model.getById(id),
    });
  });
  const getMcpServerMutations = deferModule(() => {
    const {
      createMcpServerMutations,
    }: typeof import('@/backend/data/api/handlers/mcpServers') = require('@/backend/data/api/handlers/mcpServers');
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
    }: typeof import('@/backend/data/services/ProviderRegistryService') = require('@/backend/data/services/ProviderRegistryService');
    const {
      createProvidersModule,
    }: typeof import('@/backend/services/providers/createProvidersModule') = require('@/backend/services/providers/createProvidersModule');
    const {
      deleteProviderAvatar,
      getProviderAvatarUri,
      saveProviderAvatar,
    }: typeof import('@/backend/services/providers/providerAvatarStorage') = require('@/backend/services/providers/providerAvatarStorage');
    const {
      providerRegistryUpdates,
    }: typeof import('@/backend/services/providers/providerRegistryUpdates') = require('@/backend/services/providers/providerRegistryUpdates');
    return createProvidersModule({
      getRegion: () => infrastructure.region.getRegion(),
      accounts: infrastructure.providerAccounts,
      hasAvailableModels: async (provider) =>
        (await services.model.list({ providerId: provider.id, enabled: true })).some(
          (model) =>
            getModelSupport().isModelSupportedBySystem(provider, model) ||
            (!model.isHidden && supportsAnyCloudVoiceModel(provider, model)),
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
  const getAgentAvatars = deferModule(() => {
    const {
      agentAvatarImages,
    }: typeof import('@/backend/services/agents/agentAvatarStorage') = require('@/backend/services/agents/agentAvatarStorage');
    const {
      createAgentAvatars,
    }: typeof import('@/backend/services/agents/createAgentAvatars') = require('@/backend/services/agents/createAgentAvatars');
    return createAgentAvatars({
      agents: services.agentData,
      images: agentAvatarImages,
    });
  });
  const getProfile = deferModule(() => {
    const {
      createUserContentImageStorage,
      STORED_NAME_UUID_FRAGMENT,
    }: typeof import('@/backend/services/file/userContentImageStorage') = require('@/backend/services/file/userContentImageStorage');
    const {
      USER_AVATAR_IMAGE_CONFIG,
      replaceUserAvatar,
      resolveUserAvatarUri,
    }: typeof import('@/backend/services/profile/userAvatarStorage') = require('@/backend/services/profile/userAvatarStorage');
    const {
      createProfileModule,
    }: typeof import('@/backend/services/profile/createProfileModule') = require('@/backend/services/profile/createProfileModule');
    const userContentImages = createUserContentImageStorage(USER_AVATAR_IMAGE_CONFIG);
    return createProfileModule({
      backgrounds: createUserContentImageStorage({
        purpose: 'chat-background',
        directoryName: 'chat-backgrounds',
        storedNamePattern: new RegExp(`^${STORED_NAME_UUID_FRAGMENT}\\.webp$`, 'i'),
      }),
      avatars: {
        replace: (sourceUri, previousAvatar, persist) =>
          replaceUserAvatar(userContentImages, sourceUri, previousAvatar, persist),
        resolve: (avatar) => resolveUserAvatarUri(userContentImages, avatar),
      },
      preferences: {
        readAvatar: () => services.preference.readCached('app.user.avatar'),
        writeAvatar: (avatar) => services.preference.set('app.user.avatar', avatar),
        readBackground: () => services.preference.readCached('ui.chat.background'),
        writeBackground: (value) =>
          services.preference.set('ui.chat.background', value, { optimistic: false }),
        readSidebarBackground: () => services.preference.readCached('ui.sidebar.background'),
        writeSidebarBackground: (value) =>
          services.preference.set('ui.sidebar.background', value, { optimistic: false }),
      },
    });
  });
  const getSystemEntry = deferModule(() => {
    const {
      createSystemEntryModule,
      createSystemShareImporter,
    }: typeof import('@/backend/services/systemEntry') = require('@/backend/services/systemEntry');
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
    }: typeof import('@/backend/services/skill') = require('@/backend/services/skill');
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
      withStorageWrite(write) {
        storageMutationGate.assertWritable();
        if (skillsStopped) throw new Error('Skill storage has stopped');
        return trackStorageWrite(skillStorageWrites, Promise.resolve().then(write));
      },
      db: {
        async withWriteTx(fn) {
          storageMutationGate.assertWritable();
          if (skillsStopped) throw new Error('Skill storage has stopped');
          const pending = dbService.withWriteTx(async (tx) => {
            if (skillsStopped) throw new Error('Skill storage has stopped');
            return fn(tx);
          });
          return trackStorageWrite(skillStorageWrites, pending);
        },
      },
      skills: services.agentGlobalSkill,
      suggestions: {
        read: () => services.preference.readCached('app.skills.suggestions_seen'),
        write: (names) =>
          services.preference.set('app.skills.suggestions_seen', names, { optimistic: false }),
      },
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
    const {
      fileLibraryService,
    }: typeof import('@/backend/data/services/FileLibraryService') = require('@/backend/data/services/FileLibraryService');
    const {
      createVoice,
    }: typeof import('@/backend/services/voice') = require('@/backend/services/voice');
    return createVoice({
      getAgent: () => resolveAgent(),
      sessionContext: {
        getSession: (sessionId) => services.agentSession.getById(sessionId),
        getAgent: (agentId) => services.agentData.getById(agentId),
        listRecentMessages: async (sessionId, signal) =>
          (
            await services.agentSessionMessage.listByCursor(
              sessionId,
              { limit: 16, settledOnly: true },
              signal,
            )
          ).items,
        getWorkspace: async (folderId) => {
          const folder = await fileLibraryService.folder(folderId);
          if (!folder) return undefined;
          const page = await fileLibraryService.list({ workspaceId: folderId, limit: 20 });
          return {
            name: folder.name,
            files: page.items.map((item) => item.name),
          };
        },
      },
      getRegion: async () => (await infrastructure.region.getRegion()) ?? 'CN',
      preference: services.preference,
      permissions: services.devicePermissions,
      models: services.model,
      providers: services.provider,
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
  const acceptingListeners = new Set<() => void>();
  const notifyAccepting = () => {
    for (const listener of acceptingListeners) listener();
  };
  const resolveAgent = (): MobileAgentHost => {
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
  const teamAgent = createLazyServicePort<Backend['teamAgent']>(() => infrastructure.teamAgent);
  let plugins: Backend['plugins'] | undefined;

  const getAppUpdate = deferModule(() => {
    const {
      createAppUpdateModule,
    }: typeof import('@/backend/services/appUpdate') = require('@/backend/services/appUpdate');
    return createAppUpdateModule({
      getRegion: () => infrastructure.region.getRegion(),
      requestInstallPermission: () =>
        services.devicePermissions.requestPackageInstallAuthorization(),
    });
  });
  const getAgentTemplates = deferModule(() => {
    const {
      createAgentTemplatesModule,
    }: typeof import('@/backend/services/agentTemplates') = require('@/backend/services/agentTemplates');
    return createAgentTemplatesModule({
      getRegion: () => infrastructure.region.getRegion(),
    });
  });
  const getUuRemote = deferModule(() => {
    const {
      createUuRemoteModule,
    }: typeof import('@/backend/services/uuRemote') = require('@/backend/services/uuRemote');
    return createUuRemoteModule({
      connectionExists: async (id) => {
        const connection = await infrastructure.desktopStore.getById(id).catch(() => null);
        return connection !== null;
      },
    });
  });

  const getAgentAutoConfigure = deferModule(() => {
    const {
      createAgentAutoConfigureModule,
    }: typeof import('@/backend/services/agents') = require('@/backend/services/agents');
    return createAgentAutoConfigureModule({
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
                  .withContext('AgentAutoConfigureModule')
                  .warn('Failed to record agent auto-configure usage');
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

  const getMiniApps = deferModule(() => {
    const {
      createMiniAppModule,
      MiniAppHostCapabilityRunner,
    }: typeof import('@/backend/services/miniApp') = require('@/backend/services/miniApp');
    const {
      createMiniAppHostCapabilityExecutor,
    }: typeof import('@/bootstrap/composition/createMiniAppHostCapabilities') = require('@/bootstrap/composition/createMiniAppHostCapabilities');
    const {
      mcpServerService,
    }: typeof import('@/backend/data/services/McpServerService') = require('@/backend/data/services/McpServerService');
    const {
      paintingFileStorage,
    }: typeof import('@/backend/services/paintings/paintingFileStorage') = require('@/backend/services/paintings/paintingFileStorage');
    const {
      fileContent,
    }: typeof import('@/backend/services/file/fileContent') = require('@/backend/services/file/fileContent');
    const locale = () => appLanguage(services.preference.readCached('app.language'));
    const hostCapabilities = new MiniAppHostCapabilityRunner(
      createMiniAppHostCapabilityExecutor({
        webSearch: services.webSearch,
        translation: () => getTranslation(),
        painting: {
          ai: services.ai,
          files: {
            createInternalEntry: paintingFileStorage.createInternalEntry,
            discard: paintingFileStorage.discard,
            readDataUrl: paintingFileStorage.readDataUrl,
            resolve: fileContent.resolve,
          },
          preference: services.preference,
          models: services.model,
        },
        mcp: {
          listServers: () => mcpServerService.list(),
          listExecutableToolDescriptors: (serverId, onUnavailable, signal) =>
            services.mcpRuntime.listExecutableToolDescriptors(serverId, onUnavailable, signal),
          createRuntimeTools: (selections) => services.mcpRuntime.createRuntimeTools(selections),
        },
        locale,
      }),
    );
    return createMiniAppModule({
      database: () => dbService,
      voice: getVoice,
      hostVersion: Constants.expoConfig?.version ?? '0.0.0',
      hostCapabilities,
      ai: {
        ai: {
          generateText: (request, options) =>
            getLanguageServing().generateText(request, {
              signal: options.signal,
              onChunk: options.onChunk,
              onUsage: async (report) => {
                try {
                  await services.aiUsageRecord.recordInvocation({
                    ...report,
                    context: {
                      ...report.context,
                      messageRef: null,
                      source: options.source ?? null,
                    },
                    modality: 'language',
                  });
                } catch {
                  loggerService
                    .withContext('MiniAppModule')
                    .warn('Failed to record MiniApp AI usage');
                }
              },
            }),
        },
        cloud: {
          getState: () => infrastructure.cloud.getState(),
          refresh: (mode) => infrastructure.cloud.refresh(mode),
        },
        models: services.model,
        preference: services.preference,
        screenAwake: { acquire: (tag) => infrastructure.screenAwake.acquire(tag) },
        locale,
      },
    });
  });

  const getTranslation = deferModule(() => {
    const {
      createTranslationModule,
    }: typeof import('@/backend/services/translation') = require('@/backend/services/translation');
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

  let pendingFileImports = 0;
  const getStorage = deferModule(() => {
    const {
      createStorageModule,
    }: typeof import('@/backend/services/storage') = require('@/backend/services/storage');
    return createStorageModule({
      getWorkingStorageSize: () => agent.getWorkingStorageSize(),
      clearWorkingStorage: () => agent.clearWorkingStorage(),
      leases: {
        isBackupActive: () => infrastructure.backup.getState().phase !== 'idle',
        hasPendingAgentWork: () => configuredAgent?.hasPendingStorageWork() ?? false,
        hasPendingSshStorageWork: () => infrastructure.ssh.hasPendingStorageWork(),
        hasPendingFileImport: () => pendingFileImports > 0,
        hasActiveDocumentExport: () => documentExport?.hasActiveWork() ?? false,
        hasPendingDeepseekImport: () => getDeepseekImport.peek()?.hasPendingStorageWork() ?? false,
        hasPendingSkillStorageWork: () => skillStorageWrites.size > 0,
        isVoiceActive: () => {
          const current = getVoice.peek();
          return current ? current.module.getActivity().kind !== 'idle' : false;
        },
      },
    });
  });

  const getFile = deferModule((): Backend['file'] => ({
    observeFileOcr: services.fileContent.observeFileOcr,
    async createInternalEntry(input) {
      // Picker and MCP sources stay live until the managed copy is complete.
      pendingFileImports++;
      try {
        return await services.fileContent.createInternalEntry(input);
      } finally {
        pendingFileImports--;
      }
    },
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

  const moduleLifecycles: readonly BootstrapModuleLifecycle[] = [
    {
      id: 'systemEntry',
      backup: {
        kind: 'tracked',
        busy: () => getSystemEntry.peek()?.module.isReceiving() ?? false,
      },
      dispose: {
        kind: 'beforeHost',
        run: () => getSystemEntry.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'miniApps',
      backup: { kind: 'tracked', busy: () => getMiniApps.peek()?.busy() ?? false },
      dispose: {
        kind: 'beforeHost',
        run: () => getMiniApps.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'skills',
      backup: {
        kind: 'tracked',
        busy: () => skillStorageWrites.size > 0,
      },
      dispose: {
        kind: 'beforeHost',
        run: async () => {
          skillsStopped = true;
          await Promise.allSettled([...skillStorageWrites]);
        },
      },
    },
    {
      id: 'painting',
      backup: {
        kind: 'tracked',
        busy: () => paintingStorageWrites.size > 0,
      },
      dispose: { kind: 'none' },
    },
    {
      id: 'voice',
      backup: { kind: 'none' },
      dispose: {
        kind: 'beforeHost',
        run: () => getVoice.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'appUpdate',
      backup: { kind: 'none' },
      dispose: {
        kind: 'beforeHost',
        run: () => getAppUpdate.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'agentTemplates',
      backup: { kind: 'none' },
      dispose: {
        kind: 'beforeHost',
        run: () => getAgentTemplates.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'uuRemote',
      backup: { kind: 'none' },
      dispose: {
        kind: 'beforeHost',
        run: () => getUuRemote.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'diagnostics',
      backup: { kind: 'none' },
      dispose: {
        kind: 'beforeHost',
        run: () => getDiagnostics.peek()?.dispose() ?? Promise.resolve(),
      },
    },
    {
      id: 'deepseekImport',
      backup: {
        kind: 'tracked',
        busy: () => getDeepseekImport.peek()?.hasPendingStorageWork() ?? false,
      },
      dispose: {
        kind: 'beforeHost',
        run: () => getDeepseekImport.peek()?.dispose() ?? Promise.resolve(),
      },
    },
  ];

  return {
    resolveAgent,
    moduleLifecycles,
    hasPendingStorageWork: () =>
      moduleLifecycles.some((entry) => entry.backup.kind === 'tracked' && entry.backup.busy()),
    disposeModules: async () => {
      await Promise.all(
        moduleLifecycles.flatMap((entry) =>
          entry.dispose.kind === 'beforeHost' ? [entry.dispose.run()] : [],
        ),
      );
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
      teamAgent,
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
      agentAutoConfigure:
        createLazyServicePort<Backend['agentAutoConfigure']>(getAgentAutoConfigure),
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
          }: typeof import('@/backend/services/documentExport') = require('@/backend/services/documentExport');
          runtime.configure(createDocumentExportDependencies(getExportFiles()));
          documentExport = runtime;
        }
        return documentExport;
      },
      file: createLazyServicePort<Backend['file']>(getFile),
      mcp: createLazyServicePort<Backend['mcp']>(() => services.mcpRuntime),
      miniApps: createLazyServicePort<Backend['miniApps']>(getMiniApps),
      models: createLazyServicePort<Backend['models']>(getModels),
      paintings: createLazyServicePort<Backend['paintings']>(getPaintings),
      permissions: createLazyServicePort<Backend['permissions']>(() => services.devicePermissions),
      get plugins() {
        if (!plugins) {
          const runtime = services.mcpRuntime;
          const {
            createPluginsModule,
          }: typeof import('@/backend/services/builtInMcp') = require('@/backend/services/builtInMcp');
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
      storage: createLazyServicePort<Backend['storage']>(getStorage),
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
      get mcpServerMutations() {
        return getMcpServerMutations();
      },
      get pluginCatalog() {
        const {
          getBuiltInPluginCatalog,
        }: typeof import('@/backend/services/builtInMcp') = require('@/backend/services/builtInMcp');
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
