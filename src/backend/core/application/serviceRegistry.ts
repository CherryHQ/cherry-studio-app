import { Platform } from 'react-native';

import type { AgentHostDependencies } from '@/backend/ai/agent/host/AgentHostDependencies';
import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { PiRuntimeService } from '@/backend/ai/agent/runtime/pi/PiRuntimeService';
import type { SqliteAgentSessionStore } from '@/backend/ai/agent/sessionStore/SqliteAgentSessionStore';
import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { TraceStorageService } from '@/backend/ai/observability/TraceStorageService';
import { CacheService } from '@/backend/data/CacheService';
import { DbService } from '@/backend/data/db/DbService';
import { PreferenceService } from '@/backend/data/PreferenceService';
import { AgentMemoryService } from '@/backend/services/agentMemory';
import type { AnalyticsService } from '@/backend/services/analytics';
import { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import { BackgroundActivityManager } from '@/backend/services/backgroundActivity/BackgroundActivityManager';
import { BackgroundReplyRuntime } from '@/backend/services/backgroundReply';
import { BackupRuntime } from '@/backend/services/backup/BackupRuntime';
import type { CloudRuntime } from '@/backend/services/cloud';
import {
  DesktopConnectionManager,
  DesktopConnectionRuntime,
  RemoteConnectionNotificationRuntime,
} from '@/backend/services/desktopConnections';
import type { DiagnosticBundleService } from '@/backend/services/diagnostics';
import { DocumentExportRuntime } from '@/backend/services/documentExport';
import type { EnterpriseSyncService } from '@/backend/services/enterprise';
import type { JobHandlerRegistry } from '@/backend/services/jobs/JobHandlerRegistry';
import type { JobRuntime } from '@/backend/services/jobs/JobRuntime';
import { KeepAliveCoordinator } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import { ProviderAccountRuntime } from '@/backend/services/providers/account';
import { ProviderCatalogRuntime } from '@/backend/services/providers/ProviderCatalogRuntime';
import type { ProviderRegistryUpdaterService } from '@/backend/services/providers/ProviderRegistryUpdaterService';
import { VertexAuthClient } from '@/backend/services/providers/vertex';
import { RegionService } from '@/backend/services/region';
import { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
import type { ScreenAwakeRuntime } from '@/backend/services/screenAwake';
import type { SshRuntime } from '@/backend/services/ssh';
import type { TrashRuntime } from '@/backend/services/trash';
import { WebSearchService } from '@/backend/services/webSearch/WebSearchService';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { BaseService } from '../lifecycle/BaseService';
import {
  AppStatePolicy,
  DependsOn,
  ErrorHandling,
  Injectable,
  ServicePhase,
} from '../lifecycle/decorators';
import {
  type LazyServiceRegistration,
  Phase,
  type ServiceConstructor,
  type ServiceRegistration,
} from '../lifecycle/types';
import { ResourceScopeCoordinator } from '../resources/ResourceScopeCoordinator';

@Injectable('AndroidBackgroundActivityRuntime')
@ServicePhase(Phase.Gate)
@ErrorHandling('graceful')
@DependsOn(['BackgroundActivityEnvironment'])
@AppStatePolicy('background-presentation')
class NoopAndroidBackgroundActivityRuntime extends BaseService {
  acquire() {
    return { release: () => {} };
  }
}

@Injectable('IosBackgroundExecutionSource')
@ServicePhase(Phase.Gate)
@ErrorHandling('graceful')
@DependsOn(['PreferenceService'])
@AppStatePolicy('background-presentation')
class NoopIosBackgroundExecutionSource extends BaseService {
  acquire() {
    return { release: () => {} };
  }
}

function resolvePlatformBackgroundServices() {
  /* eslint-disable @typescript-eslint/no-require-imports -- load only the active platform's implementation */
  return {
    AndroidBackgroundActivityRuntime:
      Platform.OS === 'android'
        ? (
            require('@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime') as typeof import('@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime')
          ).AndroidBackgroundActivityRuntime
        : NoopAndroidBackgroundActivityRuntime,
    IosBackgroundExecutionSource:
      Platform.OS === 'ios'
        ? (
            require('@/backend/services/keepAlive/IosBackgroundExecutionSource') as typeof import('@/backend/services/keepAlive/IosBackgroundExecutionSource')
          ).IosBackgroundExecutionSource
        : NoopIosBackgroundExecutionSource,
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
}

const { AndroidBackgroundActivityRuntime, IosBackgroundExecutionSource } =
  resolvePlatformBackgroundServices();

function lazyPostReady<T>(
  name: string,
  load: () => ServiceConstructor<T>,
): LazyServiceRegistration<T> {
  return { name, phase: Phase.PostReady, load };
}

/* eslint-disable @typescript-eslint/no-require-imports -- defer PostReady service modules until post-ready phase */
const loadTrashRuntime = () =>
  (require('@/backend/services/trash') as typeof import('@/backend/services/trash')).TrashRuntime;

const loadScreenAwakeRuntime = () =>
  (require('@/backend/services/screenAwake') as typeof import('@/backend/services/screenAwake'))
    .ScreenAwakeRuntime;

const loadAnalyticsService = () =>
  (require('@/backend/services/analytics') as typeof import('@/backend/services/analytics'))
    .AnalyticsService;

const loadSshRuntime = () =>
  (require('@/backend/services/ssh') as typeof import('@/backend/services/ssh')).SshRuntime;

const loadProviderRegistryUpdaterService = () =>
  (
    require('@/backend/services/providers/ProviderRegistryUpdaterService') as typeof import('@/backend/services/providers/ProviderRegistryUpdaterService')
  ).ProviderRegistryUpdaterService;

const loadTraceStorageService = () =>
  (
    require('@/backend/ai/observability/TraceStorageService') as typeof import('@/backend/ai/observability/TraceStorageService')
  ).TraceStorageService;

const loadDiagnosticBundleService = () =>
  (require('@/backend/services/diagnostics') as typeof import('@/backend/services/diagnostics'))
    .DiagnosticBundleService;

const loadMcpRuntimeService = () =>
  (require('@/backend/ai/mcp') as typeof import('@/backend/ai/mcp')).McpRuntimeService;

const loadEnterpriseSyncService = () =>
  (require('@/backend/services/enterprise') as typeof import('@/backend/services/enterprise'))
    .EnterpriseSyncService;

const loadCloudRuntime = () =>
  (require('@/backend/services/cloud') as typeof import('@/backend/services/cloud')).CloudRuntime;

const loadAiService = () =>
  (require('@/backend/ai/AiService') as typeof import('@/backend/ai/AiService')).AiService;

const loadSqliteAgentSessionStore = () =>
  (
    require('@/backend/ai/agent/sessionStore/SqliteAgentSessionStore') as typeof import('@/backend/ai/agent/sessionStore/SqliteAgentSessionStore')
  ).SqliteAgentSessionStore;

const loadPiRuntimeService = () =>
  (
    require('@/backend/ai/agent/runtime/pi/PiRuntimeService') as typeof import('@/backend/ai/agent/runtime/pi/PiRuntimeService')
  ).PiRuntimeService;

const loadAgentHostDependencies = () =>
  (
    require('@/backend/ai/agent/host/AgentHostDependencies') as typeof import('@/backend/ai/agent/host/AgentHostDependencies')
  ).AgentHostDependencies;

const loadMobileAgentHost = () =>
  (
    require('@/backend/ai/agent/host/MobileAgentHost') as typeof import('@/backend/ai/agent/host/MobileAgentHost')
  ).MobileAgentHost;

const loadJobHandlerRegistry = () =>
  (
    require('@/backend/services/jobs/JobHandlerRegistry') as typeof import('@/backend/services/jobs/JobHandlerRegistry')
  ).JobHandlerRegistry;

const loadJobRuntime = () =>
  (
    require('@/backend/services/jobs/JobRuntime') as typeof import('@/backend/services/jobs/JobRuntime')
  ).JobRuntime;
/* eslint-enable @typescript-eslint/no-require-imports */

type ServiceConstructors = {
  ResourceScopeCoordinator: typeof ResourceScopeCoordinator;
  CacheService: typeof CacheService;
  DbService: typeof DbService;
  AgentMemoryService: typeof AgentMemoryService;
  BackupRuntime: typeof BackupRuntime;
  TrashRuntime: typeof TrashRuntime;
  DesktopConnectionManager: typeof DesktopConnectionManager;
  DesktopConnectionRuntime: typeof DesktopConnectionRuntime;
  ProviderAccountRuntime: typeof ProviderAccountRuntime;
  VertexAuthClient: typeof VertexAuthClient;
  RemoteAgentRuntime: typeof RemoteAgentRuntime;
  DocumentExportRuntime: typeof DocumentExportRuntime;
  PreferenceService: typeof PreferenceService;
  ScreenAwakeRuntime: typeof ScreenAwakeRuntime;
  AnalyticsService: typeof AnalyticsService;
  BackgroundActivityEnvironment: typeof BackgroundActivityEnvironment;
  AndroidBackgroundActivityRuntime: typeof AndroidBackgroundActivityRuntime;
  IosBackgroundExecutionSource: typeof IosBackgroundExecutionSource;
  KeepAliveCoordinator: typeof KeepAliveCoordinator;
  SshRuntime: typeof SshRuntime;
  RemoteConnectionNotificationRuntime: typeof RemoteConnectionNotificationRuntime;
  BackgroundActivityManager: typeof BackgroundActivityManager;
  BackgroundReplyRuntime: typeof BackgroundReplyRuntime;
  WebSearchService: typeof WebSearchService;
  RegionService: typeof RegionService;
  ProviderCatalogRuntime: typeof ProviderCatalogRuntime;
  ProviderRegistryUpdaterService: typeof ProviderRegistryUpdaterService;
  TraceStorageService: typeof TraceStorageService;
  DiagnosticBundleService: typeof DiagnosticBundleService;
  McpRuntimeService: typeof McpRuntimeService;
  EnterpriseSyncService: typeof EnterpriseSyncService;
  CloudRuntime: typeof CloudRuntime;
  AiService: typeof AiService;
  AgentSessionStore: typeof SqliteAgentSessionStore;
  AgentRuntime: typeof PiRuntimeService;
  AgentHostDependencies: typeof AgentHostDependencies;
  MobileAgentHost: typeof MobileAgentHost;
  JobHandlerRegistry: typeof JobHandlerRegistry;
  JobRuntime: typeof JobRuntime;
};

/**
 * The central service registry.
 *
 * Adding a service is one import plus one entry here; the `ServiceRegistry`
 * type and therefore the `application.get()` keys follow automatically. The
 * name a class passes to `@Injectable` must match its key in this object.
 *
 * `PostReady` services are exposed through lazy getters here and registered via
 * `lazyPostReady()` in `serviceList` so their module subtrees stay unevaluated
 * during `Phase.Gate` startup.
 *
 * This is the one file allowed to import concrete classes from `backend/ai`,
 * `backend/services`, and `backend/data`: registration is assembly, so the layer
 * rule is relaxed here and nowhere else.
 */
export const services: ServiceConstructors = {
  ResourceScopeCoordinator,
  CacheService,
  DbService,
  AgentMemoryService,
  BackupRuntime,
  get TrashRuntime() {
    return loadTrashRuntime();
  },
  DesktopConnectionManager,
  DesktopConnectionRuntime,
  ProviderAccountRuntime,
  VertexAuthClient,
  RemoteAgentRuntime,
  DocumentExportRuntime,
  PreferenceService,
  get ScreenAwakeRuntime() {
    return loadScreenAwakeRuntime();
  },
  get AnalyticsService() {
    return loadAnalyticsService();
  },
  BackgroundActivityEnvironment,
  AndroidBackgroundActivityRuntime,
  IosBackgroundExecutionSource,
  KeepAliveCoordinator,
  get SshRuntime() {
    return loadSshRuntime();
  },
  RemoteConnectionNotificationRuntime,
  BackgroundActivityManager,
  BackgroundReplyRuntime,
  WebSearchService,
  RegionService,
  ProviderCatalogRuntime,
  get ProviderRegistryUpdaterService() {
    return loadProviderRegistryUpdaterService();
  },
  get TraceStorageService() {
    return loadTraceStorageService();
  },
  get DiagnosticBundleService() {
    return loadDiagnosticBundleService();
  },
  get McpRuntimeService() {
    return loadMcpRuntimeService();
  },
  get EnterpriseSyncService() {
    return loadEnterpriseSyncService();
  },
  get CloudRuntime() {
    return loadCloudRuntime();
  },
  get AiService() {
    return loadAiService();
  },
  get AgentSessionStore() {
    return loadSqliteAgentSessionStore();
  },
  get AgentRuntime() {
    return loadPiRuntimeService();
  },
  get AgentHostDependencies() {
    return loadAgentHostDependencies();
  },
  get MobileAgentHost() {
    return loadMobileAgentHost();
  },
  get JobHandlerRegistry() {
    return loadJobHandlerRegistry();
  },
  get JobRuntime() {
    return loadJobRuntime();
  },
};

/** Service name to instance type, derived from `services`. */
export type ServiceRegistry = {
  [K in keyof ServiceConstructors]: InstanceType<ServiceConstructors[K]>;
};

/**
 * Pure language-model compatibility check for the bound Agent runtime.
 *
 * Avoids instantiating the `PostReady` `AgentRuntime` service (and its
 * dependencies) when model queries evaluate `isSystemSupported` before splash
 * dismissal.
 */
export function supportsBoundRuntimeLanguageModel(provider: Provider, model: Model): boolean {
  const { supportsPiLanguageModel } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep Pi runtime module loading lazy
    require('@/backend/ai/agent/runtime/pi/piLanguageBinding') as typeof import('@/backend/ai/agent/runtime/pi/piLanguageBinding');
  return supportsPiLanguageModel(provider, model);
}

/** Registrations to pass to a host, in declaration order. */
export const serviceList: readonly ServiceRegistration[] = [
  ResourceScopeCoordinator,
  CacheService,
  DbService,
  AgentMemoryService,
  BackupRuntime,
  lazyPostReady('TrashRuntime', loadTrashRuntime),
  DesktopConnectionManager,
  DesktopConnectionRuntime,
  ProviderAccountRuntime,
  VertexAuthClient,
  RemoteAgentRuntime,
  DocumentExportRuntime,
  PreferenceService,
  lazyPostReady('ScreenAwakeRuntime', loadScreenAwakeRuntime),
  lazyPostReady('AnalyticsService', loadAnalyticsService),
  BackgroundActivityEnvironment,
  AndroidBackgroundActivityRuntime,
  IosBackgroundExecutionSource,
  KeepAliveCoordinator,
  lazyPostReady('SshRuntime', loadSshRuntime),
  RemoteConnectionNotificationRuntime,
  BackgroundActivityManager,
  BackgroundReplyRuntime,
  WebSearchService,
  RegionService,
  ProviderCatalogRuntime,
  lazyPostReady('ProviderRegistryUpdaterService', loadProviderRegistryUpdaterService),
  lazyPostReady('TraceStorageService', loadTraceStorageService),
  lazyPostReady('DiagnosticBundleService', loadDiagnosticBundleService),
  lazyPostReady('McpRuntimeService', loadMcpRuntimeService),
  lazyPostReady('EnterpriseSyncService', loadEnterpriseSyncService),
  lazyPostReady('CloudRuntime', loadCloudRuntime),
  lazyPostReady('AiService', loadAiService),
  lazyPostReady('AgentSessionStore', loadSqliteAgentSessionStore),
  lazyPostReady('AgentRuntime', loadPiRuntimeService),
  lazyPostReady('AgentHostDependencies', loadAgentHostDependencies),
  lazyPostReady('MobileAgentHost', loadMobileAgentHost),
  lazyPostReady('JobHandlerRegistry', loadJobHandlerRegistry),
  lazyPostReady('JobRuntime', loadJobRuntime),
];
