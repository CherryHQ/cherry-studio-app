import { Platform } from 'react-native';

import { application } from '@/backend/core/application/Application';
import type { BackgroundActivityEnvironmentConfig } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import { createAppBootstrapRuntime } from '@/bootstrap/runtime/createAppBootstrapRuntime';

const mockBackend = { kind: 'backend' };
const mockAgentHostDependencies = { configureVoice: jest.fn() };
const mockDataApiDependencies = { kind: 'data-api-dependencies' };
const mockDataApi = { kind: 'data-api' };
const mockDataApiHandlers = { kind: 'handlers' };
const mockAgent = {
  kind: 'agent',
  quiesce: jest.fn(),
  interrupt: jest.fn(async (_reason: Error) => {}),
  hasPendingStorageWork: () => false,
};
const mockAgentRuntime = { kind: 'agent-runtime' };
const mockAi = { kind: 'ai' };
const mockTraces = { kind: 'traces' };
const mockCache = { kind: 'cache', resetForRestore: jest.fn() };
const mockDb = { kind: 'db' };
const mockTrash = { entries: {}, hasPendingStorageWork: () => false };
const mockBackup = { configure: jest.fn() };
const mockCloud = {
  configure: jest.fn(),
  hasPendingStorageWork: jest.fn(() => false),
};
const mockEnterpriseSync = {
  configure: jest.fn(),
  hasPendingStorageWork: jest.fn(() => false),
  stop: jest.fn(async () => {}),
};
const mockAccountState = { isEnterprise: true, needsSignIn: false };
const mockAccountListeners = new Set<() => void>();
const mockEnterpriseAccount = {
  kind: 'enterprise-account',
  verify: jest.fn(async () => {}),
  admit: jest.fn(async () => {}),
  createEnterpriseSession: jest.fn(),
  getCommunityIdentity: jest.fn(() => null),
  getCommunityTokens: jest.fn(async () => ({ accessToken: 'access', idToken: 'identity' })),
  refreshCommunityServices: jest.fn(async () => {}),
  getState: () => mockAccountState,
  subscribe: (listener: () => void) => {
    mockAccountListeners.add(listener);
    return () => mockAccountListeners.delete(listener);
  },
};
const mockStorageBoot = jest.fn(() => ({ restoring: false, resetCaches: false }));
const mockCommitStorageBoot = jest.fn();
const mockFailStorageBoot = jest.fn();
const mockRejectStorageCandidate = jest.fn();
const mockValidateRestoringStorage = jest.fn(async () => {});
const mockDocumentExport = { kind: 'document-export' };
const mockRemoteAgent = { kind: 'agent-controller' };
const mockDesktopConnections = { kind: 'desktop-connections' };
const mockSsh = { kind: 'ssh', hasPendingStorageWork: () => false };
const mockDiagnostics = { kind: 'diagnostics' };
const mockJobRuntime = { kind: 'job-runtime', hasPendingStorageWork: () => false };
const mockScreenAwake = { acquire: jest.fn() };
const mockMcpRuntime = { kind: 'mcp-runtime', hasPendingStorageWork: jest.fn(() => false) };
const mockPreference = {
  kind: 'preference',
  readCached: jest.fn(() => false),
  subscribeChange: jest.fn((_key: string) => (_listener: () => void) => () => {}),
};
const mockDesktopConnectionManager = { kind: 'desktop-connection-manager' };
const mockProviderAccounts = { kind: 'provider-accounts' };
const mockProviderRegistryUpdater = { kind: 'provider-registry-updater' };
const mockRegion = { getRegion: jest.fn(async () => 'GLOBAL') };
const mockProviderCatalog = {
  hasPendingStorageWork: jest.fn(() => false),
  ensureReady: jest.fn(async () => {}),
};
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
const mockDisposeDeepseekImport = jest.fn(async () => {});
const mockHasPendingDeepseekImport = jest.fn(() => false);
const mockInitializeSkills = jest.fn(async () => undefined);
const mockCleanupStorageAfterBoot = jest.fn();
const mockCreateBackendServices = jest.fn((_infrastructure: unknown) => mockServices);
const mockCreateBackend = jest.fn((_services: unknown, _dependencies: unknown) => ({
  backend: mockBackend,
  initializeSkills: mockInitializeSkills,
  hasPendingSkillStorageWork: () => false,
  hasPendingDeepseekImport: mockHasPendingDeepseekImport,
  disposeDeepseekImport: mockDisposeDeepseekImport,
  dataApiDependencies: mockDataApiDependencies,
  disposeSystemEntry: mockDisposeSystemEntry,
  disposeSkills: mockDisposeSkills,
  disposeVoice: mockDisposeVoice,
  disposeAppUpdate: mockDisposeAppUpdate,
  disposeAgentTemplates: mockDisposeAgentTemplates,
  disposeUuRemote: mockDisposeUuRemote,
  disposeDiagnostics: mockDisposeDiagnostics,
}));

jest.mock('@/backend/data/DataApiService', () => ({
  DataApiService: jest.fn(() => mockDataApi),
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
jest.mock('@/backend/services/file/filePreviewStorage', () => ({
  resetFilePreviewsForRestore: jest.fn(),
}));
jest.mock('@/backend/services/file/fileTextCache', () => ({
  resetFileTextCacheForRestore: jest.fn(),
}));
jest.mock('@/backend/data/api/handlers/apiHandlers', () => ({
  createDataApiHandlers: jest.fn(() => mockDataApiHandlers),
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
jest.mock('@/bootstrap/composition/createBackendServices', () => ({
  createBackendServices: (infrastructure: unknown) => mockCreateBackendServices(infrastructure),
}));
jest.mock('@/bootstrap/composition/createBackend', () => ({
  createBackend: (services: unknown, dependencies: unknown) =>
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
jest.mock('@/frontend/appShell/backgroundActivity/AssistantActivity/AssistantActivity', () => ({
  __esModule: true,
  default: { getInstances: jest.fn(() => []), start: jest.fn() },
}));
jest.mock('@/frontend/appShell/backgroundActivity/PaintingActivity/PaintingActivity', () => ({
  __esModule: true,
  default: { getInstances: jest.fn(() => []), start: jest.fn() },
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
  mockProviderCatalog.hasPendingStorageWork.mockReturnValue(false);
  mockHasPendingDeepseekImport.mockReturnValue(false);
  mockStorageBoot.mockReturnValue({ restoring: false, resetCaches: false });
});

afterEach(async () => {
  await application.uninstall();
});

describe('createAppBootstrapRuntime', () => {
  test('includes a pending DeepSeek import in backup admission', async () => {
    const runtime = createRuntime();
    try {
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockHasPendingDeepseekImport.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockHasPendingDeepseekImport.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('drains DeepSeek import before uninstalling its database host', async () => {
    let finish!: () => void;
    mockDisposeDeepseekImport.mockImplementationOnce(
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
      const hasActiveWork = mockBackup.configure.mock.calls.at(-1)![0] as () => boolean;
      expect(hasActiveWork()).toBe(false);
      mockEnterpriseSync.hasPendingStorageWork.mockReturnValue(true);
      expect(hasActiveWork()).toBe(true);
    } finally {
      mockEnterpriseSync.hasPendingStorageWork.mockReturnValue(false);
      await runtime.dispose();
    }
  });

  test('drains first enterprise sync before uninstalling its host', async () => {
    let finish!: () => void;
    mockEnterpriseSync.stop.mockImplementationOnce(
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
    expect(mockInitializeAppRuntime).toHaveBeenCalledTimes(1);
    expect(mockFailStorageBoot).not.toHaveBeenCalled();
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
      isReplyCompletionNotificationEnabled: expect.any(Function),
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
      remoteBackground: {
        replies: mockBackgroundReply,
        keepAlive: mockKeepAlive,
        translate: expect.any(Function),
      },
      backup: mockBackup,
      dbService: mockDb,
      desktopConnections: mockDesktopConnections,
      ssh: mockSsh,
      remoteAgent: mockRemoteAgent,
      desktopConnectionManager: mockDesktopConnectionManager,
      diagnostics: mockDiagnostics,
      documentExport: mockDocumentExport,
      account: mockEnterpriseAccount,
      cloud: mockCloud,
      languageServing: mockAgentRuntime,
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
        getGuestCatalogOrigin: expect.any(Function),
        getTokens: mockEnterpriseAccount.getCommunityTokens,
        refreshServices: mockEnterpriseAccount.refreshCommunityServices,
        subscribe: mockEnterpriseAccount.subscribe,
      },
      expect.any(String),
    );
    expect(runtime.backend).toBe(mockBackend);
    expect(runtime.dataApi).toBe(mockDataApi);
    expect(runtime.preference).toBe(mockPreference);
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

  test('applies the shared presentation switch only to iOS Live Activities', () => {
    const originalPlatform = Platform.OS;
    const runtime = createRuntime();
    const config = mockBackgroundActivityEnvironment.configure.mock
      .calls[0]![0] as BackgroundActivityEnvironmentConfig;
    try {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
      expect(config.isPresentationEnabled?.()).toBe(false);
      expect(mockPreference.readCached).toHaveBeenCalledWith('chat.background_reply.enabled');
      mockPreference.readCached.mockReturnValueOnce(true);
      expect(config.isPresentationEnabled?.()).toBe(true);
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      expect(config.isPresentationEnabled?.()).toBe(true);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
    }
    return runtime.dispose();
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
