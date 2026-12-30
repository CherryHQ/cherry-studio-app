import { getProductColorScheme } from '@cherrystudio/ui/utils';
import { loggerService } from '@logger';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

import type { AgentHostDependencies } from '@/backend/ai/agent/host/AgentHostDependencies';
import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AgentRuntime, RuntimeTextGenerator } from '@/backend/ai/agent/runtime';
import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { LanguageServingSupport } from '@/backend/ai/provider/systemModelSupport';
import { application } from '@/backend/core/application';
import { ApplicationHost, type HostProfile } from '@/backend/core/application/host';
import {
  serviceList,
  supportsBoundRuntimeLanguageModel,
} from '@/backend/core/application/serviceRegistry';
import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { DataApiService } from '@/backend/data/api';
import { createLazyDataApiRoutes } from '@/backend/data/api/registry';
import type { CacheService } from '@/backend/data/cache';
import type { DbService } from '@/backend/data/db/DbService';
import type { DatabaseMigrationProgress } from '@/backend/data/db/migrationRunner';
import type { PreferenceService } from '@/backend/data/preference';
import { resetStorageGenerationCaches } from '@/backend/data/profile';
import type { DesktopConnectionService } from '@/backend/data/services/desktopConnection';
import { configureEnterpriseSessionAdmission } from '@/backend/data/services/managedResources';
import {
  cleanupStorageAfterBoot,
  commitStorageBoot,
  failStorageBoot,
  getStorageBoot,
  rejectStorageCandidate,
} from '@/backend/data/storage/storagePaths';
import { runningUpdate } from '@/backend/services/appUpdate/runningUpdate';
import type { BackgroundActivityManager } from '@/backend/services/backgroundActivity';
import { subscribeBackgroundActivityActions } from '@/backend/services/backgroundActivity/actionTransport';
import type { AndroidBackgroundActivityRuntime } from '@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import { createLiveActivityPresenter } from '@/backend/services/backgroundActivity/liveActivityPresenter';
import type { BackgroundReplyRuntime } from '@/backend/services/backgroundReply';
import { createReplyCompletionNotifier } from '@/backend/services/backgroundReply/replyCompletionNotifications';
import type { BackupRuntime } from '@/backend/services/backup';
import type { BrowserRuntime } from '@/backend/services/browser';
import type { CloudRuntime } from '@/backend/services/cloud';
import type {
  DesktopConnectionManager,
  DesktopConnectionRuntime,
} from '@/backend/services/desktopConnections';
import type { DiagnosticBundleService } from '@/backend/services/diagnostics';
import type { DocumentExportRuntime } from '@/backend/services/documentExport';
import type { EnterpriseSyncService } from '@/backend/services/enterprise';
import { resetFilePreviewsForRestore } from '@/backend/services/file/preview';
import { resetFileTextCacheForRestore } from '@/backend/services/file/textExtraction/cache';
import type { JobRuntime } from '@/backend/services/jobs/runtime';
import type { KeepAliveCoordinator } from '@/backend/services/keepAlive';
import type { ProviderAccountRuntime } from '@/backend/services/providers/account';
import { getProviderCatalogEdition } from '@/backend/services/providers/providerCatalogEdition';
import type { ProviderCatalogRuntime } from '@/backend/services/providers/ProviderCatalogRuntime';
import type { ProviderRegistryUpdaterService } from '@/backend/services/providers/ProviderRegistryUpdaterService';
import type { VertexAuthClient } from '@/backend/services/providers/vertex';
import type { RegionService } from '@/backend/services/region';
import type { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
import type { ScreenAwakeRuntime } from '@/backend/services/screenAwake';
import type { SshRuntime } from '@/backend/services/ssh';
import { isSshNativeAvailable } from '@/backend/services/ssh/availability';
import type { TeamAgentRuntime } from '@/backend/services/teamAgent';
import type { TrashRuntime } from '@/backend/services/trash';
import type { WebSearchService } from '@/backend/services/webSearch';
import { createBackendServices } from '@/bootstrap/composition/backendServices';
import { createDeferredProviderAccountAdapter } from '@/bootstrap/composition/createDeferredProviderAccountAdapter';
import { createLazyServicePort } from '@/bootstrap/composition/createLazyServicePort';
import { createBackend } from '@/bootstrap/composition/workflows';
import { resolvePublicCatalogOrigin } from '@/bootstrap/profile/cloudLoginConfig';
import { installationAccount } from '@/bootstrap/profile/installationAccount';
import { initializeAppRuntime } from '@/bootstrap/runtime/initializeAppRuntime';
import {
  publishForegroundActivityAttention,
  subscribeVisibleBackgroundTask,
} from '@/frontend/appShell/backgroundActivity';
import { cacheService as frontendCache } from '@/frontend/data/CacheService';
import i18n, { initI18n } from '@/frontend/i18n/runtime';
import {
  hasEnabledReplyNotifications,
  REPLY_NOTIFICATION_PREFERENCES,
} from '@/shared/backgroundActivity/attention';
import type { Backend } from '@/shared/contracts';
import { AccountError } from '@/shared/contracts/account';
import { BackupError } from '@/shared/contracts/backup';
import { resolveCloudDistributionChannel } from '@/shared/contracts/cloudDistributionChannel';
import { measureStartupStage } from '@/shared/core/logger/startupDiagnostics';
import { isEnterpriseProfile, profileScopedName } from '@/shared/data/activeProfile';
import type { ApiClient } from '@/shared/data/api/types';
import type { PreferenceClient } from '@/shared/data/preference';

export type AppBootstrapRuntime = {
  readonly backend: Backend;
  readonly dataApi: ApiClient;
  readonly preference: PreferenceClient;
  dispose(): Promise<void>;
  initialize(options?: {
    onGateReady?: () => void;
    onMigrationProgress?: (progress: DatabaseMigrationProgress) => void;
  }): Promise<void>;
  runPostReadyTasks(): Promise<void>;
};

function createLazyMmkv(id: string) {
  let instance: ReturnType<typeof createMMKV> | undefined;
  const open = () => (instance ??= createMMKV({ id }));
  return {
    getAllKeys: () => open().getAllKeys(),
    getBoolean: (key: string) => open().getBoolean(key),
    getString: (key: string) => open().getString(key),
    remove: (key: string) => open().remove(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => open().set(key, value),
  };
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function createAppBootstrapRuntime(
  /** Test seam. Overridden services are supplied ready-made and receive no lifecycle callbacks. */
  overrides?: HostProfile['overrides'],
): AppBootstrapRuntime {
  // Resolved straight from the host's container rather than through
  // `application.get()`: the React provider reads `backend`/`dataApi` during
  // render, so it needs stable ports before `install()` runs. The database opens
  // when the host runs the Gate phase.
  const host = new ApplicationHost({ overrides, services: serviceList });
  const preference = host.container.get<PreferenceService>('PreferenceService');
  const backgroundActivityEnvironment = host.container.get<BackgroundActivityEnvironment>(
    'BackgroundActivityEnvironment',
  );
  const androidActivities =
    Platform.OS === 'android'
      ? host.container.get<AndroidBackgroundActivityRuntime>('AndroidBackgroundActivityRuntime')
      : undefined;
  const getNotificationMode: BackgroundActivityEnvironment['getNotificationMode'] = (phase) => {
    if (!preference.readCached(REPLY_NOTIFICATION_PREFERENCES.enabled)) return 'off';
    if (phase === 'completed' && !preference.readCached(REPLY_NOTIFICATION_PREFERENCES.completion))
      return 'off';
    if (phase === 'failed' && !preference.readCached(REPLY_NOTIFICATION_PREFERENCES.failure))
      return 'off';
    if (
      (phase === 'awaiting-answer' || phase === 'awaiting-approval') &&
      !preference.readCached(REPLY_NOTIFICATION_PREFERENCES.decisions)
    )
      return 'off';
    return preference.readCached('chat.notification_sound.enabled') ? 'sound' : 'silent';
  };
  // iOS delivers completion and decision notices from logical reply events;
  // Android raises them inside its own attention runtime.
  const replyCompletionNotifications =
    Platform.OS === 'ios'
      ? createReplyCompletionNotifier({
          hasEnabledReplyNotifications: () =>
            hasEnabledReplyNotifications(
              preference.getMultipleCached(REPLY_NOTIFICATION_PREFERENCES),
            ),
          hasProgressActivity: () =>
            host.container
              .get<BackgroundActivityManager>('BackgroundActivityManager')
              .hasProgressActivity(),
          getNotificationMode,
          onForegroundAttention: publishForegroundActivityAttention,
        })
      : undefined;
  backgroundActivityEnvironment.configure({
    subscribeActions: subscribeBackgroundActivityActions,
    assistantPresenter:
      androidActivities?.createPresenter('reply') ??
      createLiveActivityPresenter(
        Platform.OS === 'ios'
          ? () => {
              const widget: typeof import('@/frontend/appShell/backgroundActivity/AssistantActivity/AssistantActivity.ios') =
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer native widget registration until the presenter is used
                require('@/frontend/appShell/backgroundActivity/AssistantActivity');
              return widget.default;
            }
          : undefined,
      ),
    getColorScheme: getProductColorScheme,
    // Android task cards are notifications. iOS Live Activities have their own switch.
    isPresentationEnabled: () =>
      Platform.OS === 'android'
        ? preference.readCached(REPLY_NOTIFICATION_PREFERENCES.enabled)
        : Platform.OS !== 'ios' || preference.readCached('chat.background_reply.enabled'),
    getNotificationMode,
    ...(replyCompletionNotifications ? { replyNotifications: replyCompletionNotifications } : {}),
    ...(androidActivities
      ? {
          connectionNotices: androidActivities,
          isAndroidBackgroundServiceEnabled: () =>
            preference.readCached('app.android_background_service.enabled'),
          subscribeAndroidSettings: (listener: () => void) => {
            const unsubscribe = [
              preference.subscribeChange('app.android_background_service.enabled')(listener),
              preference.subscribeChange(REPLY_NOTIFICATION_PREFERENCES.enabled)(listener),
              preference.subscribeChange(REPLY_NOTIFICATION_PREFERENCES.decisions)(listener),
            ];
            return () => unsubscribe.forEach((remove) => remove());
          },
        }
      : {}),
    subscribePresentationEnabled: (listener) =>
      preference.subscribeChange(
        Platform.OS === 'android'
          ? REPLY_NOTIFICATION_PREFERENCES.enabled
          : 'chat.background_reply.enabled',
      )(listener),
    onForegroundAttention: publishForegroundActivityAttention,
    paintingPresenter:
      androidActivities?.createPresenter('painting') ??
      createLiveActivityPresenter(
        Platform.OS === 'ios'
          ? () => {
              const widget: typeof import('@/frontend/appShell/backgroundActivity/PaintingActivity/PaintingActivity.ios') =
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer native widget registration until the presenter is used
                require('@/frontend/appShell/backgroundActivity/PaintingActivity');
              return widget.default;
            }
          : undefined,
      ),
    subscribeVisibleTask: subscribeVisibleBackgroundTask,
    translate: (key) => i18n.t(key),
  });
  const notificationSubscriptions = replyCompletionNotifications
    ? [REPLY_NOTIFICATION_PREFERENCES.enabled, REPLY_NOTIFICATION_PREFERENCES.decisions].map(
        (key) =>
          preference.subscribeChange(key)(() => {
            void replyCompletionNotifications.dismissDisabledNotifications();
          }),
      )
    : [];
  // Opening a destination retires its delivered completion notice, mirroring
  // the manager's settled-surface dismissal on the same visible-task source.
  const unsubscribeVisibleTask = subscribeVisibleBackgroundTask((deepLinkUrl) => {
    if (deepLinkUrl) {
      replyCompletionNotifications?.dismissDestination(deepLinkUrl);
      void androidActivities?.dismissCompletedTask(deepLinkUrl).catch((error: unknown) => {
        loggerService
          .withContext('BackgroundActivity')
          .warn('Could not retire viewed result', error as Error);
      });
    }
  });
  const cache = host.container.get<CacheService>('CacheService');
  const dbService = host.container.get<DbService>('DbService');
  const backup = host.container.get<BackupRuntime>('BackupRuntime');
  const resolveLanguageServing = () =>
    host.container.get<LanguageServingSupport & AgentRuntime & RuntimeTextGenerator>(
      'AgentRuntime',
    );
  let runtimeAccounts: ReturnType<typeof createDeferredProviderAccountAdapter> | undefined;
  const getRuntimeAccounts = () =>
    (runtimeAccounts ??= createDeferredProviderAccountAdapter(
      () => resolveLanguageServing().providerAccounts,
    ));
  let configuredProviderAccounts: ProviderAccountRuntime | undefined;
  function getProviderAccounts() {
    if (configuredProviderAccounts) return configuredProviderAccounts;
    const { ProviderAccountService }: typeof import('@/backend/data/services/providerAccount') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- account storage is used on demand
      require('@/backend/data/services/providerAccount');
    const {
      cherryInAccountDefinition,
    }: typeof import('@/backend/services/providers/account/providers/cherryIn') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load provider account definitions on demand
      require('@/backend/services/providers/account/providers/cherryIn');
    const {
      openAiOidcAccountDefinition,
    }: typeof import('@/backend/services/providers/account/providers/openAiOidc') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load provider account definitions on demand
      require('@/backend/services/providers/account/providers/openAiOidc');
    const accounts = host.container.get<ProviderAccountRuntime>('ProviderAccountRuntime');
    accounts.configure(
      new ProviderAccountService(dbService),
      [cherryInAccountDefinition, openAiOidcAccountDefinition],
      getRuntimeAccounts().port,
    );
    return (configuredProviderAccounts = accounts);
  }
  let desktopStore: DesktopConnectionService | undefined;
  function getDesktopStore() {
    if (desktopStore) return desktopStore;
    const { DesktopConnectionService }: typeof import('@/backend/data/services/desktopConnection') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load desktop storage when needed
      require('@/backend/data/services/desktopConnection');
    return (desktopStore = new DesktopConnectionService(dbService, (provider) =>
      getProviderAccounts().getCapabilities(provider),
    ));
  }
  let configuredDesktopConnectionManager: DesktopConnectionManager | undefined;
  function getDesktopConnectionManager() {
    if (configuredDesktopConnectionManager) return configuredDesktopConnectionManager;
    const manager = host.container.get<DesktopConnectionManager>('DesktopConnectionManager');
    const connectionIntents = createLazyMmkv(
      profileScopedName('cherry-desktop-connection-intents'),
    );
    manager.configure(getDesktopStore(), {
      isDisconnected: (id) => connectionIntents.getBoolean(id) ?? false,
      setDisconnected: (id, disconnected) => {
        if (disconnected) connectionIntents.set(id, true);
        else connectionIntents.remove(id);
      },
    });
    manager.configureRelayGrantProvider(
      (audience, rejectedGrant) => getCloud().getRelayGrant(audience, rejectedGrant),
      (listener) => getCloud().subscribeRelayAccess(listener),
    );
    return (configuredDesktopConnectionManager = manager);
  }
  let configuredRemoteAgent: RemoteAgentRuntime | undefined;
  function getRemoteAgent() {
    if (configuredRemoteAgent) return configuredRemoteAgent;
    const {
      RemoteAgentCommandJournal,
    }: typeof import('@/backend/data/services/remoteAgentCommandJournal') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load the command journal with desktop Agent work
      require('@/backend/data/services/remoteAgentCommandJournal');
    const remoteAgent = host.container.get<RemoteAgentRuntime>('RemoteAgentRuntime');
    remoteAgent.configure({
      connections: getDesktopConnectionManager(),
      get files() {
        return services.fileContent;
      },
      background: {
        replies: host.container.get<BackgroundReplyRuntime>('BackgroundReplyRuntime'),
        keepAlive: host.container.get<KeepAliveCoordinator>('KeepAliveCoordinator'),
        translate: (key) => i18n.t(key),
      },
      journal: new RemoteAgentCommandJournal(
        createLazyMmkv(profileScopedName('cherry-remote-agent-commands')),
      ),
    });
    return (configuredRemoteAgent = remoteAgent);
  }
  const getSsh = () => host.container.get<SshRuntime>('SshRuntime');
  let configuredTrash: TrashRuntime | undefined;
  const getTrash = () => {
    if (configuredTrash) return configuredTrash;
    const trash = host.container.get<TrashRuntime>('TrashRuntime');
    trash.configure({
      quiesceAgent: (agentId, operation) => resolveAgent().withQuiescedAgent(agentId, operation),
    });
    return (configuredTrash = trash);
  };
  const getProviderCatalog = () =>
    host.container.get<ProviderCatalogRuntime>('ProviderCatalogRuntime');
  const account = installationAccount();
  let configuredTeamAgent: TeamAgentRuntime | undefined;
  function getTeamAgent() {
    if (configuredTeamAgent) return configuredTeamAgent;
    const { createEnterpriseTeamAdapter }: typeof import('@/backend/services/enterprise') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep team agent out of cold startup
      require('@/backend/services/enterprise');
    const { TeamAgentRuntime }: typeof import('@/backend/services/teamAgent') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep team agent out of cold startup
      require('@/backend/services/teamAgent');
    return (configuredTeamAgent = new TeamAgentRuntime([createEnterpriseTeamAdapter(account)]));
  }
  let configuredCloud: CloudRuntime | undefined;
  function getCloud() {
    if (configuredCloud) return configuredCloud;
    const cloud = host.container.get<CloudRuntime>('CloudRuntime');
    cloud.configure(
      {
        getIdentity: account.getCommunityIdentity,
        isRestoring: () => {
          const state = account.getState();
          return state.isRestoringCommunitySession || state.isBusy;
        },
        getGuestCatalogOrigin: (signal) =>
          resolvePublicCatalogOrigin(
            Constants.expoConfig?.extra?.configServiceOrigin,
            Platform.OS,
            signal,
          ),
        getTokens: account.getCommunityTokens,
        subscribe: account.subscribe,
      },
      Constants.expoConfig?.version ?? '0.0.0',
      {
        distributionChannel: resolveCloudDistributionChannel({
          platform: Platform.OS,
          updateChannel: runningUpdate.channel,
          developmentChannel: Constants.expoConfig?.extra?.cloudDistributionChannel,
        }),
      },
    );
    return (configuredCloud = cloud);
  }
  let configuredEnterpriseSync: EnterpriseSyncService | undefined;
  function getEnterpriseSync() {
    if (configuredEnterpriseSync) return configuredEnterpriseSync;
    const sync = host.container.get<EnterpriseSyncService>('EnterpriseSyncService');
    sync.configure(account.createEnterpriseSession);
    return (configuredEnterpriseSync = sync);
  }
  let configuredDiagnostics: DiagnosticBundleService | undefined;
  function getDiagnostics() {
    if (configuredDiagnostics) return configuredDiagnostics;
    const diagnostics = host.container.get<DiagnosticBundleService>('DiagnosticBundleService');
    diagnostics.configureRuntimeSummary?.(() => {
      let egressRegion: 'CN' | 'GLOBAL' | 'unknown' = 'unknown';
      let catalogEdition: 'cn' | 'global' | 'unknown' = 'unknown';
      try {
        const cached = host.container.get<RegionService>('RegionService').getCachedRegion?.();
        if (cached) {
          egressRegion = cached;
          catalogEdition = getProviderCatalogEdition(cached);
        }
      } catch {
        // Region service may not be initialized or mocked in unit tests.
      }
      return {
        networkRouting: { egressRegion, catalogEdition },
        // Read CloudRuntime only if already initialized; never instantiate it eagerly.
        cloud: configuredCloud?.getDiagnosticSummary?.(),
      };
    });
    return (configuredDiagnostics = diagnostics);
  }
  configureEnterpriseSessionAdmission(account.admit);
  // Accessors resolve generation-owned singletons through the host container.
  const services = createBackendServices({
    get agent() {
      return host.container.get<MobileAgentHost>('MobileAgentHost');
    },
    get ai() {
      return host.container.get<AiService>('AiService');
    },
    cache,
    get jobRuntime() {
      return host.container.get<JobRuntime>('JobRuntime');
    },
    get mcpRuntime() {
      return host.container.get<McpRuntimeService>('McpRuntimeService');
    },
    preference,
    get webSearch() {
      return host.container.get<WebSearchService>('WebSearchService');
    },
  });
  const {
    backend,
    dataApiDependencies,
    disposeModules,
    hasPendingStorageWork,
    initializeSkills,
    resolveAgent,
  } = createBackend(services, {
    get agentHostDependencies() {
      return host.container.get<AgentHostDependencies>('AgentHostDependencies');
    },
    get resourceScopes() {
      return host.container.get<ResourceScopeCoordinator>('ResourceScopeCoordinator');
    },
    get backgroundExecution() {
      return host.container.get<KeepAliveCoordinator>('KeepAliveCoordinator');
    },
    backup,
    dbService,
    get providerAccounts() {
      return getProviderAccounts();
    },
    get documentExport() {
      return host.container.get<DocumentExportRuntime>('DocumentExportRuntime');
    },
    get desktopConnections() {
      return host.container.get<DesktopConnectionRuntime>('DesktopConnectionRuntime');
    },
    get browser() {
      return host.container.get<BrowserRuntime>('BrowserRuntime');
    },
    get ssh() {
      return getSsh();
    },
    isSshAvailable: host.container.isOverridden('SshRuntime')
      ? () => getSsh().isAvailable()
      : isSshNativeAvailable,
    get desktopStore() {
      return getDesktopStore();
    },
    get desktopConnectionManager() {
      return getDesktopConnectionManager();
    },
    get remoteAgent() {
      return getRemoteAgent();
    },
    get diagnostics() {
      return getDiagnostics();
    },
    get languageServing() {
      return resolveLanguageServing();
    },
    supportsLanguageModel: host.container.isOverridden('AgentRuntime')
      ? (provider, model) => resolveLanguageServing().supportsLanguageModel(provider, model)
      : supportsBoundRuntimeLanguageModel,
    prepareLanguageServing() {
      getProviderAccounts();
      getRuntimeAccounts().prepare();
      return resolveLanguageServing();
    },
    get screenAwake() {
      return host.container.get<ScreenAwakeRuntime>('ScreenAwakeRuntime');
    },
    get providerRegistryUpdater() {
      return host.container.get<ProviderRegistryUpdaterService>('ProviderRegistryUpdaterService');
    },
    get region() {
      return host.container.get<RegionService>('RegionService');
    },
    get trash() {
      return getTrash();
    },
    account,
    get teamAgent() {
      return getTeamAgent();
    },
    get cloud() {
      return getCloud();
    },
  });
  // A refused session stops spending the organization's credentials at once. Interrupted turns
  // reopen with the Agent Host and fail admission until the user signs in again.
  let { needsSignIn: isSessionRefused, isRestoringSession } = account.getState();
  const unsubscribeAccount = account.subscribe(() => {
    const current = account.getState();
    const shouldInterrupt = current.needsSignIn && !isSessionRefused && !isRestoringSession;
    isSessionRefused = current.needsSignIn;
    isRestoringSession = current.isRestoringSession;
    // If the first restore failed, admission was already blocked and no turn needs interrupting.
    if (shouldInterrupt)
      void resolveAgent()
        .interrupt(new AccountError('rejected'))
        .catch((error: unknown) =>
          loggerService
            .withContext('Account')
            .warn('Could not interrupt Agent work after the session was refused', error as Error),
        );
  });
  const unsubscribeStorageGate = storageMutationGate.subscribeThaw(() => {
    void services.jobRuntime.pump({ reason: 'timer' });
  });
  backup.configure(
    () =>
      resolveAgent().hasPendingStorageWork() ||
      services.jobRuntime.hasPendingStorageWork() ||
      hasPendingStorageWork() ||
      getSsh().hasPendingStorageWork() ||
      getProviderCatalog().hasPendingStorageWork() ||
      services.mcpRuntime.hasPendingStorageWork() ||
      getEnterpriseSync().hasPendingStorageWork() ||
      getCloud().hasPendingStorageWork() ||
      getTrash().hasPendingStorageWork(),
    () => {},
    () => resolveAgent().quiesce(),
  );
  let disposePromise: Promise<void> | undefined;
  const dataApi = new DataApiService(
    createLazyDataApiRoutes({
      get notifications() {
        return dataApiDependencies.notifications;
      },
      trash: createLazyServicePort(() => getTrash().entries),
      trashMutations: {
        trashAgent: (id) => getTrash().trashAgent(id),
        trashFolder: (id) => getTrash().trashFolder(id),
        delete: (kind, id) => getTrash().delete(kind, id),
        empty: () => getTrash().empty(),
        restore: (kind, id) => getTrash().restore(kind, id),
      },
      get agentAvatars() {
        return dataApiDependencies.agentAvatars;
      },
      get agents() {
        return services.agentData;
      },
      get agentGlobalSkills() {
        return services.agentGlobalSkill;
      },
      get agentToolBindings() {
        return services.agentToolBinding;
      },
      get agentSessionMessages() {
        return services.agentSessionMessage;
      },
      agentSessionMutations: backend.agent,
      get agentSessions() {
        return services.agentSession;
      },
      get aiUsageRecords() {
        return services.aiUsageRecord;
      },
      get contentSearch() {
        return services.contentSearch;
      },
      get desktopConnections() {
        return services.desktopConnection;
      },
      get sshProfiles() {
        return services.sshProfile;
      },
      desktopConnectionEndpointsChanged: (id) => getDesktopConnectionManager().refreshEndpoints(id),
      desktopConnectionNameChanged: (id) => getDesktopConnectionManager().refreshName(id),
      get entitySearch() {
        return services.entitySearch;
      },
      get files() {
        return services.fileEntry;
      },
      get jobs() {
        return services.job;
      },
      get mcpServerMutations() {
        return dataApiDependencies.mcpServerMutations;
      },
      get mcpServers() {
        return services.mcpServer;
      },
      get models() {
        return services.model;
      },
      get paintings() {
        return services.painting;
      },
      get pluginCatalog() {
        return dataApiDependencies.pluginCatalog;
      },
      pluginConnections: {
        listConnections: () => services.mcpRuntime.pluginAuthorizations.listConnections(),
      },
      get providers() {
        return services.provider;
      },
      get skillAvailability() {
        return dataApiDependencies.skillAvailability;
      },
      get skillInstructions() {
        return dataApiDependencies.skillInstructions;
      },
      providerAccounts: {
        forget: async (id) => {
          await getProviderAccounts().forget(id);
          host.container.get<VertexAuthClient>('VertexAuthClient').forget(id);
        },
      },
      get systemModelSupport() {
        return dataApiDependencies.systemModelSupport;
      },
    }),
  );

  return {
    backend,
    dataApi,
    preference: services.preference,
    dispose: () => {
      // Drain callers, diagnostic sessions, Skill writes, and voice activity before host resources.
      // Host-owned JobRuntime still settles through reverse dependency teardown.
      disposePromise ??= (async () => {
        unsubscribeStorageGate();
        unsubscribeVisibleTask();
        for (const unsubscribe of notificationSubscriptions) unsubscribe();
        unsubscribeAccount();
        configuredTeamAgent?.dispose();
        await Promise.all([disposeModules(), configuredEnterpriseSync?.stop()]);
        // The expected-host check runs inside Application's serialized
        // transition, closing the replacement/dispose race. Calling the host
        // directly afterwards also covers a runtime disposed before install;
        // disposal is idempotent when Application already handled it.
        await application.uninstall(host);
        await host.dispose();
      })();
      return disposePromise;
    },
    initialize: async (options) => {
      // Runs the Gate phase — cache, then database, then preferences — ordered
      // by the dependency graph rather than by the order written here.
      const logger = loggerService.withContext('Backup');
      const unsubscribeMigration = options?.onMigrationProgress
        ? dbService.subscribeMigrationProgress?.(options.onMigrationProgress)
        : undefined;
      let { restoring } = getStorageBoot();
      try {
        if (restoring) {
          try {
            const {
              validateRestoringStorage,
            }: typeof import('@/backend/services/backup/restoreStartup') =
              // eslint-disable-next-line @typescript-eslint/no-require-imports -- validate only when a restore is pending
              require('@/backend/services/backup/restoreStartup');
            await validateRestoringStorage();
          } catch (error) {
            // Validation only opens its own connections, so nothing holds the candidate yet
            // and this process can continue on the current generation.
            logger.warn('Rejected a restored storage generation', error as Error);
            rejectStorageCandidate();
            restoring = false;
          }
        }
        if (getStorageBoot().resetCaches) {
          cache.resetForRestore();
          frontendCache.resetForRestore();
          resetFilePreviewsForRestore();
          resetFileTextCacheForRestore();
          resetStorageGenerationCaches();
        }
        // Install the Gate services' ports before their lifecycle hooks run.
        getProviderAccounts();
        getDesktopConnectionManager();
        await measureStartupStage('startup.host', () => application.install(host));
        if (disposePromise) return;
        // An enterprise profile opens offline from its last sync; only the very first sync blocks,
        // and only for resources. Skill packages download after startup reconciles Skill storage.
        if (isEnterpriseProfile()) {
          const sync = getEnterpriseSync();
          if (!(await sync.hasSynced()) && !disposePromise)
            await measureStartupStage('startup.enterprise', () => sync.syncResources());
        }
        if (disposePromise) return;
        if (restoring) {
          services.sshProfile.initialize();
        }
        options?.onGateReady?.();
        await initializeAppRuntime(services);
        commitStorageBoot();
      } catch (error) {
        if (restoring) {
          try {
            failStorageBoot();
          } catch (failure) {
            logger.error('Could not record restore rollback', failure as Error);
          }
        }
        if (restoring || (error instanceof BackupError && error.code === 'restart-required')) {
          // Validation may fail before preferences and translations have initialized.
          if (!i18n.isInitialized) await initI18n();
          throw new BackupError('restart-required');
        }
        throw error;
      } finally {
        unsubscribeMigration?.();
      }
    },
    runPostReadyTasks: async () => {
      if (disposePromise || host.state !== 'ready') return;
      // Configure before initialization can recover sessions or publish callbacks.
      for (const resolve of [getRemoteAgent, resolveAgent, getCloud, getEnterpriseSync]) {
        try {
          resolve();
        } catch (error) {
          loggerService
            .withContext('AppBootstrap')
            .warn('Post-ready service wiring failed', error as Error);
        }
      }
      host.runPostReady();

      await yieldToMain();
      if (disposePromise || host.state !== 'ready') return;
      try {
        cleanupStorageAfterBoot();
      } catch (error) {
        loggerService
          .withContext('Backup')
          .warn('Could not clean previous backup staging files', error as Error);
      }
      const results = await Promise.allSettled([
        Promise.resolve().then(() => account.verify()),
        measureStartupStage('startup.skills', initializeSkills),
        Promise.resolve().then(() =>
          host.container.get<RegionService>('RegionService').getRegion(),
        ),
        Promise.resolve().then(() => getProviderCatalog().ensureReady()),
      ]);
      if (disposePromise || host.state !== 'ready') return;
      for (const result of results) {
        if (result.status === 'rejected') {
          loggerService
            .withContext('AppBootstrap')
            .warn('Post-ready background initialization failed', result.reason);
        }
      }
    },
  };
}
