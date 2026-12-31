import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { application } from '@/backend/core/application';
import { ApplicationHost } from '@/backend/core/application/host';
import { ServiceContainer } from '@/backend/core/lifecycle/ServiceContainer';
import { jobService } from '@/backend/data/services/job';
import type { BackgroundActivityEnvironmentConfig } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type { RelayGrantProvider } from '@/backend/services/cloud';
import type { DesktopConnectionManager } from '@/backend/services/desktopConnections';
import { modelService } from '@/backend/services/providers/modelData';
import { TeamAgentRuntime } from '@/backend/services/teamAgent';
import type { BackendInfrastructure } from '@/bootstrap/composition/backendServices';
import { createAppBootstrapRuntime } from '@/bootstrap/runtime';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import * as systemIntegration from '../../../../modules/system-integration';

jest.mock('@/backend/services/appUpdate/runningUpdate', () => ({
  runningUpdate: { channel: 'production-ios' },
}));

const mockBackend = { kind: 'backend' };
const mockAgentHostDependencies = {
  configureProjects: jest.fn(),
  configureVoice: jest.fn(),
  configureApplicationTools: jest.fn(),
};
const mockDataApiDependencies = { kind: 'data-api-dependencies' };
const mockDataApi = { kind: 'data-api' };
const mockDataApiHandlers = { kind: 'handlers' };
let mockAgentAccepting = false;
const mockAgentListeners = new Set<() => void>();
const mockAgent = {
  kind: 'agent',
  isAccepting: () => mockAgentAccepting,
  subscribeAccepting: (listener: () => void) => {
    mockAgentListeners.add(listener);
    return () => mockAgentListeners.delete(listener);
  },
  quiesce: jest.fn(),
  interrupt: jest.fn(async (_reason: Error) => {}),
  hasPendingStorageWork: () => false,
  configureSkills: jest.fn(),
  getSessionStatusIds: jest.fn(() => ['session']),
};
const mockAgentRuntime = { kind: 'agent-runtime' };
const mockAi = { kind: 'ai' };
const mockTraces = { kind: 'traces' };
const mockCache = { kind: 'cache', resetForRestore: jest.fn() };
const mockDb = { kind: 'db', withWriteTx: jest.fn() };
const mockTrash = { configure: jest.fn(), entries: {}, hasPendingStorageWork: () => false };
const mockBackup = { configure: jest.fn() };
const mockCloud = {
  configure: jest.fn(),
  getRelayGrant: jest.fn<ReturnType<RelayGrantProvider>, Parameters<RelayGrantProvider>>(),
  hasPendingStorageWork: jest.fn(() => false),
};
const mockEnterpriseSync = {
  configure: jest.fn(),
  hasPendingStorageWork: jest.fn(() => false),
  stop: jest.fn(async () => {}),
  hasSynced: jest.fn(async () => true),
  syncResources: jest.fn(async () => {}),
};
const mockAccountState = { isEnterprise: true, needsSignIn: false };
const mockAccountListeners = new Set<() => void>();
const mockEnterpriseAccount = {
  kind: 'enterprise-account',
  getEnterpriseContext: () => null,
  verify: jest.fn(async () => {}),
  admit: jest.fn(async () => {}),
  createEnterpriseSession: jest.fn(),
  getCommunityIdentity: jest.fn(() => null),
  getCommunityTokens: jest.fn(async () => ({ accessToken: 'access', idToken: 'identity' })),
  getState: () => mockAccountState,
  subscribe: (listener: () => void) => {
    mockAccountListeners.add(listener);
    return () => mockAccountListeners.delete(listener);
  },
};
const mockStorageBoot = jest.fn(() => ({ restoring: false, resetCaches: false }));
const mockResetStorageGenerationCaches = jest.fn();
const mockCommitStorageBoot = jest.fn();
const mockFailStorageBoot = jest.fn();
const mockRejectStorageCandidate = jest.fn();
const mockValidateRestoringStorage = jest.fn(async () => {});
const mockDocumentExport = { kind: 'document-export' };
const mockRemoteAgent = {
  kind: 'agent-controller',
  configure: jest.fn(),
  peekDispatch: jest.fn(() => ({ status: 'pending' })),
};
const mockDesktopConnections = { kind: 'desktop-connections' };
const mockBrowser = { kind: 'browser' };
const mockGetWorkspaceRunner = jest.fn((): unknown => null);
jest.mock('../../../../modules/workspace-runner', () => ({
  getWorkspaceRunner: () => mockGetWorkspaceRunner(),
}));
const mockSsh = { kind: 'ssh', hasPendingStorageWork: () => false };
const mockDiagnostics = { kind: 'diagnostics' };
const mockJobRuntime = { kind: 'job-runtime', hasPendingStorageWork: () => false };
const mockScreenAwake = { acquire: jest.fn() };
const mockMcpRuntime = { kind: 'mcp-runtime', hasPendingStorageWork: jest.fn(() => false) };
const mockPreference = {
  kind: 'preference',
  readCached: jest.fn((_key: string) => false),
  subscribeChange: jest.fn((_key: string) => (_listener: () => void) => () => {}),
};
const mockDesktopConnectionManager = {
  kind: 'desktop-connection-manager',
  configure: jest.fn(),
  configureRelayGrantProvider: jest.fn<
    void,
    Parameters<DesktopConnectionManager['configureRelayGrantProvider']>
  >(),
};
const mockProviderAccounts = { kind: 'provider-accounts', configure: jest.fn() };
const mockProviderRegistryUpdater = { kind: 'provider-registry-updater' };
const mockRegion = { getRegion: jest.fn(async () => 'GLOBAL') };
const mockProviderCatalog = {
  hasPendingStorageWork: jest.fn(() => false),
  ensureReady: jest.fn(async () => {}),
};
const mockIsEnterpriseProfile = jest.fn(() => false);
const mockLoadAssistantActivity = jest.fn();
const mockLoadPaintingActivity = jest.fn();
const mockWebSearch = { kind: 'web-search' };
const mockBackgroundActivityEnvironment = { configure: jest.fn() };
const mockKeepAlive = { acquire: jest.fn() };
const mockResourceScopes = { register: jest.fn() };
const mockBackgroundReply = { startTurn: jest.fn() };
const mockServices = {
  ai: mockAi,
  cache: mockCache,
  jobRuntime: mockJobRuntime,
  mcpRuntime: mockMcpRuntime,
  preference: mockPreference,
  sshProfile: { initialize: jest.fn() },
  webSearch: mockWebSearch,
};
const mockInitializeAppRuntime = jest.fn(async (_services: unknown) => undefined);
const mockDisposeSystemEntry = jest.fn(async () => {});
const mockDisposeSkills = jest.fn(async () => {});
const mockDisposeVoice = jest.fn(async () => {});
const mockDisposeAppUpdate = jest.fn(async () => {});
const mockDisposeAgentTemplates = jest.fn(async () => {});
const mockDisposeUuRemote = jest.fn(async () => {});
const mockDisposeDiagnostics = jest.fn(async () => {});
const mockDisposeConversationImport = jest.fn(async () => {});
const mockHasPendingConversationImport = jest.fn(() => false);
const mockInitializeSkills = jest.fn(async (): Promise<void> => undefined);
const mockCleanupStorageAfterBoot = jest.fn();
const mockCreateBackendServices = jest.fn((_infrastructure: unknown) => mockServices);
const mockCreateBackend = jest.fn((_services: unknown, _dependencies: object) => ({
  backend: mockBackend,
  resolveAgent: () => (mockCreateBackendServices.mock.lastCall?.[0] as BackendInfrastructure).agent,
  initializeSkills: mockInitializeSkills,
  moduleLifecycles: [],
  hasPendingStorageWork: () => mockHasPendingConversationImport(),
  disposeModules: async () => {
    await Promise.all([
      mockDisposeSystemEntry(),
      mockDisposeSkills(),
      mockDisposeVoice(),
      mockDisposeAppUpdate(),
      mockDisposeAgentTemplates(),
      mockDisposeUuRemote(),
      mockDisposeDiagnostics(),
      mockDisposeConversationImport(),
    ]);
  },
  dataApiDependencies: mockDataApiDependencies,
}));

const mockConversationImportConstructor = jest.fn(() => ({
  hasPendingStorageWork: () => mockHasPendingConversationImport(),
  dispose: () => mockDisposeConversationImport(),
  importFromUrl: jest.fn(),
}));
jest.mock('@/backend/services/conversationImport', () => ({
  ConversationImportRuntime: function ConversationImportRuntime(...args: unknown[]) {
    return (mockConversationImportConstructor as (...a: unknown[]) => unknown)(...args);
  },
}));
jest.mock('@/backend/data/api', () => ({
  DataApiService: jest.fn(() => mockDataApi),
}));
jest.mock('@/backend/data/profile', () => ({
  ...jest.requireActual('@/backend/data/profile'),
  resetStorageGenerationCaches: () => mockResetStorageGenerationCaches(),
}));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  getStorageBoot: () => mockStorageBoot(),
  commitStorageBoot: () => mockCommitStorageBoot(),
  failStorageBoot: () => mockFailStorageBoot(),
  rejectStorageCandidate: () => mockRejectStorageCandidate(),
  cleanupStorageAfterBoot: () => mockCleanupStorageAfterBoot(),
}));
jest.mock('@/backend/services/backup/restoreStartup', () => ({
  validateRestoringStorage: () => mockValidateRestoringStorage(),
}));
jest.mock('@/backend/services/file/preview', () => ({
  resetFilePreviewsForRestore: jest.fn(),
}));
jest.mock('@/backend/services/file/textExtraction/cache', () => ({
  resetFileTextCacheForRestore: jest.fn(),
}));
jest.mock('@/backend/data/api/registry', () => ({
  createLazyDataApiRoutes: jest.fn(() => mockDataApiHandlers),
}));
jest.mock('@/bootstrap/profile/installationAccount', () => ({
  installationAccount: () => mockEnterpriseAccount,
}));
jest.mock('@/bootstrap/runtime/initializeAppRuntime', () => ({
  initializeAppRuntime: (services: unknown) => mockInitializeAppRuntime(services),
}));
jest.mock('@/frontend/appShell/backgroundActivity', () => ({
  publishForegroundActivityAttention: jest.fn(),
  subscribeVisibleBackgroundTask: jest.fn(() => jest.fn()),
}));
jest.mock('@/bootstrap/composition/backendServices', () => ({
  createBackendServices: (infrastructure: unknown) => mockCreateBackendServices(infrastructure),
}));
jest.mock('@/bootstrap/composition/workflows', () => ({
  createBackend: (services: unknown, dependencies: object) =>
    mockCreateBackend(services, dependencies),
}));
// The real registry imports device tools, but this suite only exercises runtime wiring.
jest.mock('@/backend/services/permissions', () => ({
  devicePermissions: {
    getStatuses: jest.fn(),
    openSystemSettings: jest.fn(),
    request: jest.fn(),
  },
}));
// The real layouts touch the ExpoWidgets native module at import time.
jest.mock('@/frontend/appShell/backgroundActivity/AssistantActivity', () => {
  mockLoadAssistantActivity();
  return { __esModule: true, default: { getInstances: jest.fn(() => []), start: jest.fn() } };
});
jest.mock('@/frontend/appShell/backgroundActivity/PaintingActivity', () => {
  mockLoadPaintingActivity();
  return { __esModule: true, default: { getInstances: jest.fn(() => []), start: jest.fn() } };
});
jest.mock('@/shared/data/activeProfile', () => ({
  ...jest.requireActual('@/shared/data/activeProfile'),
  isEnterpriseProfile: () => mockIsEnterpriseProfile(),
}));

/**
 * Registered services are supplied as host overrides rather than module mocks.
 * Overrides are handed out ready-made and receive no lifecycle callbacks, so
 * this file no longer asserts *when* anything initializes or tears down — the
 * dependency graph owns that now, and `serviceRegistry.test.ts` asserts the
 * graph. What is left here is the wiring this function is actually responsible
 * for: which instances reach the composition, and the disposal ordering it
 * still hand-writes for the modules stage B has not migrated yet.
 */
const createRuntime = () =>
  createAppBootstrapRuntime({
    AgentHostDependencies: mockAgentHostDependencies,
    AgentRuntime: mockAgentRuntime,
    AiService: mockAi,
    TraceStorageService: mockTraces,
    BackgroundActivityEnvironment: mockBackgroundActivityEnvironment,
    BackgroundReplyRuntime: mockBackgroundReply,
    KeepAliveCoordinator: mockKeepAlive,
    ResourceScopeCoordinator: mockResourceScopes,
    BackgroundActivityManager: {} as never,
    IosBackgroundExecutionSource: {} as never,
    AndroidBackgroundActivityRuntime: {} as never,
    CacheService: mockCache,
    DbService: mockDb,
    BackupRuntime: mockBackup,
    TrashRuntime: mockTrash,
    DesktopConnectionRuntime: mockDesktopConnections,
    BrowserRuntime: mockBrowser,
    SshRuntime: mockSsh,
    DesktopConnectionManager: mockDesktopConnectionManager,
    RemoteAgentRuntime: mockRemoteAgent,
    DiagnosticBundleService: mockDiagnostics,
    DocumentExportRuntime: mockDocumentExport,
    EnterpriseSyncService: mockEnterpriseSync,
    CloudRuntime: mockCloud,
    JobRuntime: mockJobRuntime,
    ScreenAwakeRuntime: mockScreenAwake,
    McpRuntimeService: mockMcpRuntime,
    MobileAgentHost: mockAgent,
    PreferenceService: mockPreference,
    ProviderAccountRuntime: mockProviderAccounts,
    ProviderRegistryUpdaterService: mockProviderRegistryUpdater,
    RegionService: mockRegion,
    ProviderCatalogRuntime: mockProviderCatalog,
    WebSearchService: mockWebSearch,
    AnalyticsService: {} as never,
    AgentSessionStore: {} as never,
    JobHandlerRegistry: {} as never,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockAccountListeners.clear();
  mockAgentListeners.clear();
  mockAgentAccepting = false;
  mockAccountState.needsSignIn = false;
  mockIsEnterpriseProfile.mockReturnValue(false);
  mockProviderCatalog.hasPendingStorageWork.mockReturnValue(false);
  mockHasPendingConversationImport.mockReturnValue(false);
  mockStorageBoot.mockReturnValue({ restoring: false, resetCaches: false });
});

afterEach(async () => {
  await application.uninstall();
  jest.restoreAllMocks();
});

describe('createAppBootstrapRuntime', () => {
  const postReadyServices = [
    'RemoteAgentRuntime',
    'AgentHostDependencies',
    'AgentRuntime',
    'AiService',
    'CloudRuntime',
    'DiagnosticBundleService',
    'EnterpriseSyncService',
    'JobRuntime',
    'McpRuntimeService',
    'MobileAgentHost',
    'ProviderRegistryUpdaterService',
    'ScreenAwakeRuntime',
    'BrowserRuntime',
    'SshRuntime',
    'TrashRuntime',
  ];

  test('constructs the three frontend ports and disposes without resolving unused PostReady services', async () => {
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    const runtime = createRuntime();
    expect(runtime.backend).toBe(mockBackend);
    expect(runtime.dataApi).toBe(mockDataApi);
    expect(runtime.preference).toBe(mockPreference);
    await runtime.dispose();

    for (const name of postReadyServices) expect(get).not.toHaveBeenCalledWith(name);
    expect(mockEnterpriseSync.stop).not.toHaveBeenCalled();
  });

  function createRuntimeWithRealComposition() {
    const realServices = jest.requireActual<
      typeof import('@/bootstrap/composition/backendServices')
    >('@/bootstrap/composition/backendServices');
    const realBackend = jest.requireActual<typeof import('@/bootstrap/composition/workflows')>(
      '@/bootstrap/composition/workflows',
    );
    mockCreateBackendServices.mockImplementationOnce(
      (infra) =>
        realServices.createBackendServices(
          infra as BackendInfrastructure,
        ) as unknown as typeof mockServices,
    );
    mockCreateBackend.mockImplementationOnce(
      (services, infra) =>
        realBackend.createBackend(
          services as Parameters<typeof realBackend.createBackend>[0],
          infra as Parameters<typeof realBackend.createBackend>[1],
        ) as unknown as ReturnType<typeof mockCreateBackend>,
    );
    return createRuntime();
  }

  test('real backend composition registers moduleLifecycles lazily without instantiating unused modules', async () => {
    const realServices = jest.requireActual<
      typeof import('@/bootstrap/composition/backendServices')
    >('@/bootstrap/composition/backendServices');
    const realBackend = jest.requireActual<typeof import('@/bootstrap/composition/workflows')>(
      '@/bootstrap/composition/workflows',
    );
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    let composition!: ReturnType<typeof realBackend.createBackend>;
    mockCreateBackendServices.mockImplementationOnce(
      (infra) =>
        realServices.createBackendServices(
          infra as BackendInfrastructure,
        ) as unknown as typeof mockServices,
    );
    mockCreateBackend.mockImplementationOnce((services, infra) => {
      composition = realBackend.createBackend(
        services as Parameters<typeof realBackend.createBackend>[0],
        infra as Parameters<typeof realBackend.createBackend>[1],
      );
      return composition as unknown as ReturnType<typeof mockCreateBackend>;
    });
    const runtime = createRuntime();
    try {
      expect(
        composition.moduleLifecycles.map((entry) => ({
          id: entry.id,
          backup: entry.backup.kind,
          dispose: entry.dispose.kind,
        })),
      ).toEqual([
        { id: 'systemEntry', backup: 'tracked', dispose: 'beforeHost' },
        { id: 'miniApps', backup: 'tracked', dispose: 'beforeHost' },
        { id: 'skills', backup: 'tracked', dispose: 'beforeHost' },
        { id: 'painting', backup: 'tracked', dispose: 'none' },
        { id: 'runtimePlugins', backup: 'tracked', dispose: 'beforeHost' },
        { id: 'voice', backup: 'none', dispose: 'beforeHost' },
        { id: 'appUpdate', backup: 'none', dispose: 'beforeHost' },
        { id: 'notifications', backup: 'none', dispose: 'beforeHost' },
        { id: 'agentTemplates', backup: 'none', dispose: 'beforeHost' },
        { id: 'uuRemote', backup: 'none', dispose: 'beforeHost' },
        { id: 'diagnostics', backup: 'none', dispose: 'beforeHost' },
        { id: 'conversationImport', backup: 'tracked', dispose: 'beforeHost' },
      ]);
      expect(composition.hasPendingStorageWork()).toBe(false);
      expect(mockConversationImportConstructor).not.toHaveBeenCalled();
      for (const name of postReadyServices) expect(get).not.toHaveBeenCalledWith(name);
    } finally {
      await runtime.dispose();
    }
    expect(mockConversationImportConstructor).not.toHaveBeenCalled();
    expect(mockDisposeConversationImport).not.toHaveBeenCalled();
    expect(mockGetWorkspaceRunner).not.toHaveBeenCalled();
  });

  test('the Agent resolves the complete linked project runner lazily without booting Linux', async () => {
    const digest = '1'.repeat(64);
    const execute = jest.fn();
    mockGetWorkspaceRunner.mockReturnValueOnce({
      configuration: () => ({
        protocol: 1,
        environmentVersion: 1,
        projectProtocol: 3,
        architecture: 'arm64',
        kernelAbi: 7,
        host: Platform.OS === 'android' ? 'android-v8' : 'ios-jsc',
        fingerprint: 'current',
        privateRoot: 'file:///private/runtime',
        bundledRoot: 'file:///assets/linux',
        bundle: { version: 'linux-1', digests: [digest] },
        catalogs: [{ tag: 'base', name: 'catalog.json', bytes: 10, sha256: digest }],
      }),
      restoreBundledAsset: jest.fn(),
      execute,
    });
    const runtime = createRuntimeWithRealComposition();
    try {
      runtime.backend.agent.getSessionStatusIds();
      expect(mockGetWorkspaceRunner).not.toHaveBeenCalled();
      const resolveProjects = mockAgentHostDependencies.configureProjects.mock.calls.at(-1)![0];
      const projects = resolveProjects();
      expect(projects.supported()).toBe(true);
      expect(projects.sharedLinux()).toBe(true);
      expect(projects.projectFiles()).toBe(true);
      expect(resolveProjects()).toBe(projects);
      const info = jest
        .spyOn(FileSystem, 'getInfoAsync')
        .mockImplementation(async (uri) => ({ exists: false, uri, isDirectory: false }));
      try {
        expect(await projects.available(new AbortController().signal)).toBe(true);
      } finally {
        info.mockRestore();
      }
      expect(mockGetWorkspaceRunner).toHaveBeenCalledTimes(1);
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
    }
  });

  test('only an explicit runtime query looks up the optional device binding', async () => {
    const runtime = createRuntimeWithRealComposition();
    try {
      const plugins = runtime.backend.runtimePlugins;
      expect(mockGetWorkspaceRunner).not.toHaveBeenCalled();
      expect(plugins.availability()).toEqual({ status: 'unavailable' });
      expect(mockGetWorkspaceRunner).toHaveBeenCalledTimes(1);
      expect(mockRegion.getRegion).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
    }
  });

  test('real backend composition blocks backup on tracked module work and drains dispose before uninstall', async () => {
    let finishDispose: (() => void) | undefined;
    mockDisposeConversationImport.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishDispose = resolve;
        }),
    );
    const runtime = createRuntimeWithRealComposition();
    const uninstall = jest.spyOn(application, 'uninstall');
    try {
      void runtime.backend.conversationImport.importFromUrl('https://example.com/export', {
        signal: new AbortController().signal,
        onProgress: jest.fn(),
      });
      expect(mockConversationImportConstructor).toHaveBeenCalledTimes(1);

      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockHasPendingConversationImport.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);

      const disposing = runtime.dispose();
      await Promise.resolve();
      expect(mockDisposeConversationImport).toHaveBeenCalledTimes(1);
      expect(uninstall).not.toHaveBeenCalled();
      finishDispose?.();
      await disposing;
      expect(uninstall).toHaveBeenCalled();
    } finally {
      mockHasPendingConversationImport.mockReturnValue(false);
      finishDispose?.();
      await runtime.dispose();
    }
  });

  test('real backend composition resolves a workflow service only when the workflow needs it', async () => {
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    const runtime = createRuntimeWithRealComposition();
    try {
      const agent = runtime.backend.agent;
      const ssh = runtime.backend.ssh;
      const cloud = runtime.backend.cloud;
      for (const name of postReadyServices) expect(get).not.toHaveBeenCalledWith(name);
      expect(cloud).toBeDefined();

      expect((ssh as unknown as typeof mockSsh).hasPendingStorageWork()).toBe(false);
      expect(get).toHaveBeenCalledWith('SshRuntime');
      expect(get).not.toHaveBeenCalledWith('MobileAgentHost');
      expect(agent.getSessionStatusIds()).toEqual(['session']);
      expect(get).toHaveBeenCalledWith('AgentRuntime');
      expect(get).toHaveBeenCalledWith('MobileAgentHost');
      expect(get).not.toHaveBeenCalledWith('McpRuntimeService');
      expect(mockRemoteAgent.configure).not.toHaveBeenCalled();
      expect(agent.getSessionStatusIds()).toEqual(['session']);
      expect(mockAgent.configureSkills).toHaveBeenCalledTimes(1);
      expect(mockAgentHostDependencies.configureVoice).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.dispose();
    }
  });

  test.each([false, true])(
    'observes Agent readiness without loading services (host ready before wiring: %s)',
    async (alreadyAccepting) => {
      const get = jest.spyOn(ServiceContainer.prototype, 'get');
      const runtime = createRuntimeWithRealComposition();
      const agent = runtime.backend.agent;
      const onAccepting = jest.fn(() => agent.isAccepting());
      const unsubscribe = agent.subscribeAccepting(onAccepting);

      try {
        expect(agent.isAccepting()).toBe(false);
        for (const name of postReadyServices) expect(get).not.toHaveBeenCalledWith(name);
        expect(mockAgent.configureSkills).not.toHaveBeenCalled();
        expect(mockAgentHostDependencies.configureVoice).not.toHaveBeenCalled();

        await runtime.initialize();
        mockAgentAccepting = alreadyAccepting;
        await runtime.runPostReadyTasks();
        expect(get).toHaveBeenCalledWith('MobileAgentHost');
        expect(agent.isAccepting()).toBe(alreadyAccepting);
        expect(onAccepting).toHaveBeenCalledTimes(alreadyAccepting ? 1 : 0);

        if (!alreadyAccepting) {
          mockAgentAccepting = true;
          for (const listener of mockAgentListeners) listener();
        }
        expect(onAccepting.mock.results.map(({ value }) => value)).toEqual([true]);
        expect(agent.isAccepting()).toBe(true);
      } finally {
        unsubscribe();
        await runtime.dispose();
      }
    },
  );

  test('captures the remote Agent port without resolving its services', async () => {
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    const runtime = createRuntimeWithRealComposition();
    try {
      const remoteAgent = runtime.backend.remoteAgent;
      expect(remoteAgent).toBe(runtime.backend.remoteAgent);
      for (const name of [
        'RemoteAgentRuntime',
        'DesktopConnectionManager',
        'BackgroundReplyRuntime',
        'KeepAliveCoordinator',
      ]) {
        expect(get).not.toHaveBeenCalledWith(name);
      }
      const result = remoteAgent.peekDispatch?.('desktop', 'draft', 'operation');
      expect(get).toHaveBeenCalledWith('RemoteAgentRuntime');
      expect(mockRemoteAgent.peekDispatch).toHaveBeenCalledWith('desktop', 'draft', 'operation');
      expect(result).toBe(mockRemoteAgent.peekDispatch.mock.results[0]?.value);
    } finally {
      await runtime.dispose();
    }
  });

  test('defers Cloud resolution until a configured Relay grant is requested', async () => {
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    const runtime = createRuntime();
    try {
      const infrastructure = mockCreateBackend.mock.lastCall![1] as {
        desktopConnectionManager: unknown;
      };
      expect(infrastructure.desktopConnectionManager).toBe(mockDesktopConnectionManager);
      expect(get).not.toHaveBeenCalledWith('CloudRuntime');

      const grant = { value: 'grant.signature', signal: new AbortController().signal };
      mockCloud.getRelayGrant.mockResolvedValueOnce(grant);
      const getGrant = mockDesktopConnectionManager.configureRelayGrantProvider.mock.lastCall![0];
      const audience = 'https://cherry-studio-relay.cherryai.com';
      await expect(getGrant(audience, 'rejected.signature')).resolves.toBe(grant);
      expect(mockCloud.configure).toHaveBeenCalledTimes(1);
      expect(mockCloud.getRelayGrant).toHaveBeenCalledWith(audience, 'rejected.signature');
    } finally {
      await runtime.dispose();
    }
  });

  test('configures Cloud on first use and finishes service wiring before PostReady hooks', async () => {
    const get = jest.spyOn(ServiceContainer.prototype, 'get');
    const runPostReady = jest.spyOn(ApplicationHost.prototype, 'runPostReady');
    const runtime = createRuntime();
    try {
      await runtime.initialize();
      for (const name of postReadyServices) expect(get).not.toHaveBeenCalledWith(name);

      const infrastructure = mockCreateBackend.mock.lastCall![1] as { cloud: unknown };
      expect(infrastructure.cloud).toBe(mockCloud);
      expect(infrastructure.cloud).toBe(mockCloud);
      expect(mockCloud.configure).toHaveBeenCalledTimes(1);
      expect(mockEnterpriseSync.configure).not.toHaveBeenCalled();

      await runtime.runPostReadyTasks();
      expect(get.mock.calls.filter(([token]) => token === 'CloudRuntime')).toHaveLength(1);
      expect(get).toHaveBeenCalledWith('MobileAgentHost');
      expect(mockRemoteAgent.configure.mock.invocationCallOrder[0]).toBeLessThan(
        runPostReady.mock.invocationCallOrder[0]!,
      );
      expect(mockEnterpriseSync.configure.mock.invocationCallOrder[0]).toBeLessThan(
        runPostReady.mock.invocationCallOrder[0]!,
      );
    } finally {
      await runtime.dispose();
    }
    expect(mockEnterpriseSync.stop).toHaveBeenCalledTimes(1);
  });

  test('cleans storage after the PostReady yield while network work is pending', async () => {
    const runtime = createRuntime();
    await runtime.initialize();
    const runPostReady = jest.spyOn(ApplicationHost.prototype, 'runPostReady');
    const skills = Promise.withResolvers<void>();
    const verification = Promise.withResolvers<void>();
    const verifying = Promise.withResolvers<void>();
    mockInitializeSkills.mockReturnValueOnce(skills.promise);
    mockEnterpriseAccount.verify.mockImplementationOnce(() => {
      verifying.resolve();
      return verification.promise;
    });

    const postReady = runtime.runPostReadyTasks();
    try {
      expect(runPostReady).toHaveBeenCalledTimes(1);
      expect(mockInitializeSkills).not.toHaveBeenCalled();
      expect(mockCleanupStorageAfterBoot).not.toHaveBeenCalled();

      await verifying.promise;
      expect(mockInitializeSkills).toHaveBeenCalledTimes(1);
      expect(mockCleanupStorageAfterBoot).toHaveBeenCalledTimes(1);
    } finally {
      skills.resolve();
      verification.resolve();
      await postReady;
      await runtime.dispose();
    }
  });

  test('skips later tiers if disposal begins after phase start', async () => {
    const runtime = createRuntime();
    await runtime.initialize();
    const postReady = runtime.runPostReadyTasks();
    await runtime.dispose();
    await postReady;
    expect(mockInitializeSkills).not.toHaveBeenCalled();
    expect(mockCleanupStorageAfterBoot).not.toHaveBeenCalled();
  });

  test('signals the gate after the enterprise sync and before app initialization', async () => {
    mockIsEnterpriseProfile.mockReturnValue(true);
    mockEnterpriseSync.hasSynced.mockResolvedValueOnce(false);
    const runtime = createRuntime();
    const onGateReady = jest.fn(() => {
      expect(application.hasHost).toBe(true);
      expect(mockEnterpriseSync.syncResources).toHaveBeenCalledTimes(1);
      expect(mockInitializeAppRuntime).not.toHaveBeenCalled();
    });

    await runtime.initialize({ onGateReady });
    expect(onGateReady).toHaveBeenCalledTimes(1);
    expect(mockInitializeAppRuntime).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  });

  test('does not start enterprise work after disposal begins during gate initialization', async () => {
    mockIsEnterpriseProfile.mockReturnValue(true);
    let releaseInstall!: () => void;
    jest.spyOn(application, 'install').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseInstall = resolve;
        }),
    );
    const runtime = createRuntime();

    const initializing = runtime.initialize();
    const disposing = runtime.dispose();
    releaseInstall();
    await Promise.all([initializing, disposing]);

    expect(mockEnterpriseSync.configure).not.toHaveBeenCalled();
    expect(mockEnterpriseSync.syncResources).not.toHaveBeenCalled();
    expect(mockInitializeAppRuntime).not.toHaveBeenCalled();
  });

  test('loads Live Activity modules when their presenter first needs them', async () => {
    const runtime = createRuntime();
    expect(mockBackgroundActivityEnvironment.configure).toHaveBeenCalledTimes(1);
    await runtime.initialize();
    await runtime.runPostReadyTasks();
    const config = mockBackgroundActivityEnvironment.configure.mock
      .calls[0]![0] as BackgroundActivityEnvironmentConfig;
    try {
      expect(mockLoadAssistantActivity).not.toHaveBeenCalled();
      expect(mockLoadPaintingActivity).not.toHaveBeenCalled();
      await config.assistantPresenter.clearOrphans();
      expect(mockLoadAssistantActivity).toHaveBeenCalledTimes(1);
      expect(mockLoadPaintingActivity).not.toHaveBeenCalled();
      await config.paintingPresenter.clearOrphans();
      expect(mockLoadPaintingActivity).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.dispose();
    }
  });

  test('checks share imports lazily and blocks backup only from acceptance through native acknowledgement', async () => {
    const runtime = createRuntimeWithRealComposition();
    const hasActiveWork = mockBackup.configure.mock.lastCall![0] as () => boolean;
    const id = '42f7f701-37d6-4731-b7a8-8e7f3040be55';
    const completing = Promise.withResolvers<void>();
    const acknowledged = Promise.withResolvers<void>();
    const native = jest.spyOn(systemIntegration, 'getSystemIntegration').mockReturnValue({
      addListener: jest.fn(),
      claimNextEntry: async () => ({
        version: 1,
        id,
        createdAt: Date.now(),
        kind: 'share.receive',
        text: 'hello',
        files: [],
      }),
      completeEntry: () => {
        completing.resolve();
        return acknowledged.promise;
      },
      releaseEntry: async () => {},
    });
    try {
      expect(hasActiveWork()).toBe(false);
      expect(native).not.toHaveBeenCalled();
      const shares = runtime.backend.systemEntry;
      await shares.claimNext();
      expect(hasActiveWork()).toBe(false);
      const accepting = shares.accept(id);
      await completing.promise;
      const busy = hasActiveWork();
      acknowledged.resolve();
      await accepting;
      expect(busy).toBe(true);
      expect(hasActiveWork()).toBe(false);
    } finally {
      acknowledged.resolve();
      await runtime.dispose();
    }
  });

  test.each(['commit', 'rollback'])(
    'blocks backup from painting admission through %s',
    async (outcome) => {
      const runtime = createRuntimeWithRealComposition();
      const hasActiveWork = mockBackup.configure.mock.lastCall![0] as () => boolean;
      const modelId = createUniqueModelId('openai', 'image-1');
      jest.spyOn(modelService, 'getById').mockResolvedValue({
        id: modelId,
        imageGeneration: { modes: { generate: { supports: {} } } },
      } as Model);
      jest.spyOn(jobService, 'findActiveByIdempotencyKeyTx').mockResolvedValue({
        id: 'job-1',
        input: { paintingId: 'painting-1', boardId: 'board-1' },
      } as JobSnapshot);
      const queued = Promise.withResolvers<void>();
      const begin = Promise.withResolvers<void>();
      mockDb.withWriteTx.mockImplementationOnce(async (operation) => {
        queued.resolve();
        await begin.promise;
        const result = await operation({});
        expect(hasActiveWork()).toBe(true);
        if (outcome === 'rollback') throw new Error('commit failed');
        return result;
      });
      try {
        expect(hasActiveWork()).toBe(false);
        const start = runtime.backend.paintings.startGeneration({
          modelId,
          modelName: 'Image',
          fileEntryIds: [],
          paramValues: {},
          prompt: 'draw',
        });
        await queued.promise;
        const busyWhileQueued = hasActiveWork();
        begin.resolve();
        if (outcome === 'rollback') await expect(start).rejects.toThrow('commit failed');
        else await expect(start).resolves.toMatchObject({ jobId: 'job-1' });
        expect(busyWhileQueued).toBe(true);
        expect(hasActiveWork()).toBe(false);
      } finally {
        begin.resolve();
        await runtime.dispose();
      }
    },
  );

  test('includes a pending DeepSeek import in backup admission', async () => {
    const runtime = createRuntime();
    try {
      const infrastructure = mockCreateBackend.mock.lastCall![1] as { backup: unknown };
      expect(infrastructure.backup).toBe(mockBackup);
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockHasPendingConversationImport.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockHasPendingConversationImport.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('drains DeepSeek import before uninstalling its database host', async () => {
    let finish!: () => void;
    mockDisposeConversationImport.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const runtime = createRuntime();
    const uninstall = jest.spyOn(application, 'uninstall');
    try {
      const disposing = runtime.dispose();
      await Promise.resolve();
      expect(uninstall).not.toHaveBeenCalled();
      finish();
      await disposing;
      expect(uninstall).toHaveBeenCalled();
    } finally {
      finish?.();
      await runtime.dispose();
      uninstall.mockRestore();
    }
  });

  test('includes initial provider seeding in backup admission', async () => {
    const runtime = createRuntime();
    try {
      const infrastructure = mockCreateBackend.mock.lastCall![1] as { backup: unknown };
      expect(infrastructure.backup).toBe(mockBackup);
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockProviderCatalog.hasPendingStorageWork.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockProviderCatalog.hasPendingStorageWork.mockReturnValue(false);
      await runtime.dispose();
    }
  });
  test('includes pending MCP authorization writes in backup admission', async () => {
    const runtime = createRuntime();
    try {
      const infrastructure = mockCreateBackend.mock.lastCall![1] as { backup: unknown };
      expect(infrastructure.backup).toBe(mockBackup);
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockMcpRuntime.hasPendingStorageWork.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockMcpRuntime.hasPendingStorageWork.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('includes pending enterprise sync in backup admission', async () => {
    const runtime = createRuntime();
    try {
      const infrastructure = mockCreateBackend.mock.lastCall![1] as { backup: unknown };
      expect(infrastructure.backup).toBe(mockBackup);
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockEnterpriseSync.hasPendingStorageWork.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockEnterpriseSync.hasPendingStorageWork.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('starts first enterprise sync within the gate and drains it before uninstalling', async () => {
    mockIsEnterpriseProfile.mockReturnValue(true);
    mockEnterpriseSync.hasSynced.mockResolvedValueOnce(false);
    let finishSync!: () => void;
    let finishStop!: () => void;
    const syncing = new Promise<void>((reachedSync) => {
      mockEnterpriseSync.syncResources.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSync = resolve;
            reachedSync();
          }),
      );
    });
    mockEnterpriseSync.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStop = resolve;
        }),
    );
    const runtime = createRuntime();
    const uninstall = jest.spyOn(application, 'uninstall');
    const initializing = runtime.initialize();
    try {
      await Promise.race([syncing, initializing]);
      expect(mockEnterpriseSync.configure).toHaveBeenCalledWith(
        mockEnterpriseAccount.createEnterpriseSession,
      );
      expect(mockInitializeAppRuntime).not.toHaveBeenCalled();
      finishSync();
      await initializing;

      const disposing = runtime.dispose();
      expect(uninstall).not.toHaveBeenCalled();
      finishStop();
      await disposing;
      expect(uninstall).toHaveBeenCalledTimes(1);
    } finally {
      finishSync?.();
      finishStop?.();
      await runtime.dispose();
    }
  });

  test('drains admitted Skill publication before uninstalling its host', async () => {
    let finish!: () => void;
    mockDisposeSkills.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const runtime = createRuntime();
    const uninstall = jest.spyOn(application, 'uninstall');
    try {
      const disposing = runtime.dispose();
      await Promise.resolve();
      expect(uninstall).not.toHaveBeenCalled();
      finish();
      await disposing;
      expect(uninstall).toHaveBeenCalledTimes(1);
    } finally {
      finish();
      uninstall.mockRestore();
    }
  });
  test('drains voice activity before uninstalling its host', async () => {
    let finish!: () => void;
    mockDisposeVoice.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const runtime = createRuntime();
    const uninstall = jest.spyOn(application, 'uninstall');
    try {
      const disposing = runtime.dispose();
      await Promise.resolve();
      expect(uninstall).not.toHaveBeenCalled();
      finish();
      await disposing;
      expect(uninstall).toHaveBeenCalledTimes(1);
    } finally {
      finish();
      uninstall.mockRestore();
    }
  });
  test('commits a restore only after candidate validation and required initialization finish', async () => {
    mockStorageBoot.mockReturnValue({ restoring: true, resetCaches: true });
    let initialized!: () => void;
    let reachedInitialization!: () => void;
    const initializing = new Promise<void>((resolve) => {
      reachedInitialization = resolve;
    });
    mockInitializeAppRuntime.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          initialized = () => resolve(undefined);
          reachedInitialization();
        }),
    );
    const runtime = createRuntime();
    const boot = runtime.initialize();
    // Wait for the owned bootstrap boundary, not an arbitrary timer.
    await Promise.race([initializing, boot]);
    expect(mockValidateRestoringStorage).toHaveBeenCalledTimes(1);
    expect(mockCache.resetForRestore).toHaveBeenCalledTimes(1);
    expect(mockResetStorageGenerationCaches).toHaveBeenCalledTimes(1);
    expect(mockServices.sshProfile.initialize).toHaveBeenCalledTimes(1);
    expect(mockCommitStorageBoot).not.toHaveBeenCalled();
    initialized();
    await boot;
    expect(mockCommitStorageBoot).toHaveBeenCalledTimes(1);
    expect(mockFailStorageBoot).not.toHaveBeenCalled();
  });

  test('skips blocking SSH initialization, skill sync, and staging cleanup until post-ready on normal launch', async () => {
    mockStorageBoot.mockReturnValue({ restoring: false, resetCaches: false });
    const runtime = createRuntime();
    try {
      await runtime.initialize();

      expect(mockResetStorageGenerationCaches).not.toHaveBeenCalled();
      expect(mockServices.sshProfile.initialize).not.toHaveBeenCalled();
      expect(mockInitializeSkills).not.toHaveBeenCalled();
      expect(mockCleanupStorageAfterBoot).not.toHaveBeenCalled();

      await runtime.runPostReadyTasks();

      expect(mockCleanupStorageAfterBoot).toHaveBeenCalledTimes(1);
      expect(mockInitializeSkills).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.dispose();
    }
  });

  test('a candidate that fails validation is rejected and startup continues on the current store', async () => {
    mockStorageBoot.mockReturnValue({ restoring: true, resetCaches: true });
    mockValidateRestoringStorage.mockRejectedValueOnce(new Error('hash mismatch'));
    mockRejectStorageCandidate.mockImplementationOnce(() =>
      mockStorageBoot.mockReturnValue({ restoring: false, resetCaches: false }),
    );
    const runtime = createRuntime();
    await runtime.initialize();
    expect(mockRejectStorageCandidate).toHaveBeenCalledTimes(1);
    // The current store's caches still describe it; only a restored store resets them.
    expect(mockCache.resetForRestore).not.toHaveBeenCalled();
    expect(mockResetStorageGenerationCaches).not.toHaveBeenCalled();
    expect(mockInitializeAppRuntime).toHaveBeenCalledTimes(1);
    expect(mockFailStorageBoot).not.toHaveBeenCalled();
    await runtime.dispose();
  });

  test('also clears derived files on the first boot after an interrupted restore', async () => {
    mockStorageBoot.mockReturnValue({ restoring: false, resetCaches: true });
    const runtime = createRuntime();
    await runtime.initialize();
    expect(mockResetStorageGenerationCaches).toHaveBeenCalledTimes(1);
    expect(mockValidateRestoringStorage).not.toHaveBeenCalled();
    await runtime.dispose();
  });

  test('does not open a restored store when clearing derived files fails', async () => {
    const install = jest.spyOn(application, 'install');
    mockStorageBoot.mockReturnValue({ restoring: true, resetCaches: true });
    mockResetStorageGenerationCaches.mockImplementationOnce(() => {
      throw new Error('Cache unavailable');
    });
    const runtime = createRuntime();
    await expect(runtime.initialize()).rejects.toMatchObject({ code: 'restart-required' });
    expect(install).not.toHaveBeenCalled();
    expect(mockCommitStorageBoot).not.toHaveBeenCalled();
    expect(mockFailStorageBoot).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  });

  test('a candidate that fails after opening requires a native restart', async () => {
    mockStorageBoot.mockReturnValue({ restoring: true, resetCaches: true });
    mockInitializeAppRuntime.mockRejectedValueOnce(new Error('seed failed'));
    const runtime = createRuntime();
    await expect(runtime.initialize()).rejects.toMatchObject({ code: 'restart-required' });
    expect(mockCommitStorageBoot).not.toHaveBeenCalled();
    expect(mockFailStorageBoot).toHaveBeenCalledTimes(1);
    expect(mockRejectStorageCandidate).not.toHaveBeenCalled();
    await runtime.dispose();
  });

  test('does not commit a restored generation when its SSH configuration cannot initialize', async () => {
    mockStorageBoot.mockReturnValue({ restoring: true, resetCaches: true });
    mockServices.sshProfile.initialize.mockImplementationOnce(() => {
      throw new Error('SSH configuration storage failed');
    });
    const runtime = createRuntime();
    await expect(runtime.initialize()).rejects.toMatchObject({ code: 'restart-required' });
    expect(mockCommitStorageBoot).not.toHaveBeenCalled();
    expect(mockFailStorageBoot).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  });

  test('composes the backend from the host-resolved infrastructure services', async () => {
    const runtime = createRuntime();

    await runtime.initialize();
    await runtime.runPostReadyTasks();

    // No `dbService`: the data services resolve it through `application`, so the
    // composition is only handed the infrastructure it cannot reach that way.
    expect(mockCreateBackendServices).toHaveBeenCalledWith({
      agent: mockAgent,
      ai: mockAi,
      cache: mockCache,
      jobRuntime: mockJobRuntime,
      mcpRuntime: mockMcpRuntime,
      preference: mockPreference,
      webSearch: mockWebSearch,
    });
    expect(mockBackgroundActivityEnvironment.configure).toHaveBeenCalledWith({
      assistantPresenter: expect.any(Object),
      getColorScheme: expect.any(Function),
      isPresentationEnabled: expect.any(Function),
      getNotificationMode: expect.any(Function),
      // The jest host runs the iOS preset, so the reply completion notifier is composed in.
      replyNotifications: expect.any(Object),
      subscribePresentationEnabled: expect.any(Function),
      subscribeActions: expect.any(Function),
      onForegroundAttention: expect.any(Function),
      paintingPresenter: expect.any(Object),
      subscribeVisibleTask: expect.any(Function),
      translate: expect.any(Function),
    });
    expect(mockCreateBackend).toHaveBeenCalledWith(mockServices, {
      agentHostDependencies: mockAgentHostDependencies,
      resourceScopes: mockResourceScopes,
      backgroundExecution: mockKeepAlive,
      backup: mockBackup,
      dbService: mockDb,
      desktopConnections: mockDesktopConnections,
      browser: mockBrowser,
      ssh: mockSsh,
      isSshAvailable: expect.any(Function),
      remoteAgent: mockRemoteAgent,
      desktopConnectionManager: mockDesktopConnectionManager,
      desktopStore: expect.any(Object),
      diagnostics: mockDiagnostics,
      documentExport: mockDocumentExport,
      account: mockEnterpriseAccount,
      teamAgent: expect.any(TeamAgentRuntime),
      cloud: mockCloud,
      languageServing: mockAgentRuntime,
      supportsLanguageModel: expect.any(Function),
      prepareLanguageServing: expect.any(Function),
      screenAwake: mockScreenAwake,
      providerAccounts: mockProviderAccounts,
      providerRegistryUpdater: mockProviderRegistryUpdater,
      region: mockRegion,
      trash: mockTrash,
    });
    expect(mockInitializeAppRuntime).toHaveBeenCalledWith(mockServices);
    expect(mockCloud.configure).toHaveBeenCalledWith(
      {
        getIdentity: mockEnterpriseAccount.getCommunityIdentity,
        isRestoring: expect.any(Function),
        getGuestCatalogOrigin: expect.any(Function),
        getTokens: mockEnterpriseAccount.getCommunityTokens,
        subscribe: mockEnterpriseAccount.subscribe,
      },
      expect.any(String),
      { distributionChannel: Platform.OS === 'ios' ? 'production-ios' : null },
    );
    expect(runtime.backend).toBe(mockBackend);
    expect(runtime.dataApi).toBe(mockDataApi);
    expect(runtime.preference).toBe(mockPreference);
    await runtime.dispose();
  });

  test('interrupts Agent work once when the enterprise session is refused', async () => {
    const runtime = createRuntime();
    const notify = () => mockAccountListeners.forEach((listener) => listener());
    mockAccountState.needsSignIn = true;
    notify();
    notify();
    expect(mockAgent.interrupt).toHaveBeenCalledTimes(1);
    expect(mockAgent.interrupt.mock.calls[0]![0]).toMatchObject({ code: 'rejected' });
    mockAccountState.needsSignIn = false;
    notify();
    await runtime.dispose();
    expect(mockAccountListeners.size).toBe(0);
    mockAccountState.needsSignIn = true;
    notify();
    expect(mockAgent.interrupt).toHaveBeenCalledTimes(1);
    mockAccountState.needsSignIn = false;
  });

  test('controls iOS Live Activities separately from Android task notifications', async () => {
    const originalPlatform = Platform.OS;
    const runtime = createRuntime();
    await runtime.initialize();
    await runtime.runPostReadyTasks();
    const config = mockBackgroundActivityEnvironment.configure.mock
      .calls[0]![0] as BackgroundActivityEnvironmentConfig;
    try {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
      expect(config.isPresentationEnabled?.()).toBe(false);
      expect(mockPreference.readCached).toHaveBeenCalledWith('chat.background_reply.enabled');
      mockPreference.readCached.mockReturnValueOnce(true);
      expect(config.isPresentationEnabled?.()).toBe(true);
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      expect(config.isPresentationEnabled?.()).toBe(false);
      expect(mockPreference.readCached).toHaveBeenLastCalledWith('chat.notifications.enabled');
      mockPreference.readCached.mockReturnValueOnce(true);
      expect(config.isPresentationEnabled?.()).toBe(true);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
    }
    return runtime.dispose();
  });

  test('reads the master, category and sound preferences at delivery without changing other choices', async () => {
    const runtime = createRuntime();
    const config = mockBackgroundActivityEnvironment.configure.mock
      .calls[0]![0] as BackgroundActivityEnvironmentConfig;
    const disabled = new Set([
      'chat.completion_notifications.enabled',
      'chat.notification_sound.enabled',
    ]);
    mockPreference.readCached.mockImplementation((key) => !disabled.has(key));
    try {
      expect(config.getNotificationMode('completed')).toBe('off');
      expect(config.getNotificationMode('failed')).toBe('silent');
      disabled.add('chat.notifications.enabled');
      expect(config.getNotificationMode('awaiting-answer')).toBe('off');
      expect(config.getNotificationMode('responding')).toBe('off');
      expect(config.isPresentationEnabled?.()).toBe(true);
      disabled.delete('chat.notifications.enabled');
      expect(config.getNotificationMode('awaiting-approval')).toBe('silent');
      disabled.delete('chat.notification_sound.enabled');
      disabled.add('chat.decision_notifications.enabled');
      expect(config.getNotificationMode('awaiting-answer')).toBe('off');
      expect(config.getNotificationMode('awaiting-approval')).toBe('off');
      expect(config.getNotificationMode('failed')).toBe('sound');
      disabled.add('chat.failure_notifications.enabled');
      expect(config.getNotificationMode('failed')).toBe('off');
      expect(config.getNotificationMode('completed')).toBe('off');
    } finally {
      mockPreference.readCached.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('installs its host so services resolve through application', async () => {
    const runtime = createRuntime();

    expect(application.hasHost).toBe(false);
    await runtime.initialize();

    expect(application.hasHost).toBe(true);
    expect(application.get('DbService')).toBe(mockDb);
  });

  test('tears the host down once and is idempotent', async () => {
    const runtime = createRuntime();
    await runtime.initialize();
    expect(application.hasHost).toBe(true);

    const firstDispose = runtime.dispose();
    const secondDispose = runtime.dispose();

    expect(secondDispose).toBe(firstDispose);
    await firstDispose;

    expect(mockDisposeSystemEntry).toHaveBeenCalledTimes(1);
    expect(mockDisposeUuRemote).toHaveBeenCalledTimes(1);
    expect(mockDisposeAgentTemplates).toHaveBeenCalledTimes(1);
    // Native consumers stop before host-owned data and runtimes are disposed.
    expect(application.hasHost).toBe(false);
  });

  test('disposal leaves a replacement host alone', async () => {
    const outgoing = createRuntime();
    await outgoing.initialize();

    const incoming = createRuntime();
    await incoming.initialize();

    // Out-of-order teardown of the runtime that was already replaced.
    await outgoing.dispose();

    expect(application.hasHost).toBe(true);
  });
});
