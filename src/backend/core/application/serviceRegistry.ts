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
import type { AnalyticsService } from '@/backend/services/analytics';
import type { AndroidBackgroundActivityRuntime } from '@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type { BackgroundActivityManager } from '@/backend/services/backgroundActivity/BackgroundActivityManager';
import type { BackgroundReplyRuntime } from '@/backend/services/backgroundReply';
import type { BackupRuntime } from '@/backend/services/backup';
import type { CloudRuntime } from '@/backend/services/cloud';
import type { DesktopConnectionManager } from '@/backend/services/desktopConnections/DesktopConnectionManager';
import type { DesktopConnectionRuntime } from '@/backend/services/desktopConnections/DesktopConnectionRuntime';
import type { RemoteConnectionNotificationRuntime } from '@/backend/services/desktopConnections/RemoteConnectionNotificationRuntime';
import type { DiagnosticBundleService } from '@/backend/services/diagnostics';
import type { DocumentExportRuntime } from '@/backend/services/documentExport';
import type { EnterpriseSyncService } from '@/backend/services/enterprise';
import type { JobHandlerRegistry } from '@/backend/services/jobs/JobHandlerRegistry';
import type { JobRuntime } from '@/backend/services/jobs/JobRuntime';
import type { IosBackgroundExecutionSource } from '@/backend/services/keepAlive/IosBackgroundExecutionSource';
import type { KeepAliveCoordinator } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import type { ProviderAccountRuntime } from '@/backend/services/providers/account';
import type { ProviderCatalogRuntime } from '@/backend/services/providers/ProviderCatalogRuntime';
import type { ProviderRegistryUpdaterService } from '@/backend/services/providers/ProviderRegistryUpdaterService';
import type { VertexAuthClient } from '@/backend/services/providers/vertex';
import type { RegionService } from '@/backend/services/region';
import type { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
import type { ScreenAwakeRuntime } from '@/backend/services/screenAwake';
import type { SshRuntime } from '@/backend/services/ssh';
import type { TrashRuntime } from '@/backend/services/trash';
import type { WebSearchService } from '@/backend/services/webSearch/WebSearchService';

import { BaseService } from '../lifecycle/BaseService';
import {
  AppStatePolicy,
  DependsOn,
  ErrorHandling,
  Injectable,
  ServicePhase,
} from '../lifecycle/decorators';
import { Phase, type ServiceConstructor } from '../lifecycle/types';
import { ResourceScopeCoordinator } from '../resources/ResourceScopeCoordinator';

/** Service tokens and instance types used by application.get(). */
export type ServiceRegistry = {
  ResourceScopeCoordinator: ResourceScopeCoordinator;
  CacheService: CacheService;
  DbService: DbService;
  BackupRuntime: BackupRuntime;
  TrashRuntime: TrashRuntime;
  DesktopConnectionManager: DesktopConnectionManager;
  DesktopConnectionRuntime: DesktopConnectionRuntime;
  ProviderAccountRuntime: ProviderAccountRuntime;
  VertexAuthClient: VertexAuthClient;
  RemoteAgentRuntime: RemoteAgentRuntime;
  DocumentExportRuntime: DocumentExportRuntime;
  PreferenceService: PreferenceService;
  ScreenAwakeRuntime: ScreenAwakeRuntime;
  AnalyticsService: AnalyticsService;
  BackgroundActivityEnvironment: BackgroundActivityEnvironment;
  AndroidBackgroundActivityRuntime: AndroidBackgroundActivityRuntime;
  IosBackgroundExecutionSource: IosBackgroundExecutionSource;
  KeepAliveCoordinator: KeepAliveCoordinator;
  SshRuntime: SshRuntime;
  RemoteConnectionNotificationRuntime: RemoteConnectionNotificationRuntime;
  BackgroundActivityManager: BackgroundActivityManager;
  BackgroundReplyRuntime: BackgroundReplyRuntime;
  WebSearchService: WebSearchService;
  RegionService: RegionService;
  ProviderCatalogRuntime: ProviderCatalogRuntime;
  ProviderRegistryUpdaterService: ProviderRegistryUpdaterService;
  TraceStorageService: TraceStorageService;
  DiagnosticBundleService: DiagnosticBundleService;
  McpRuntimeService: McpRuntimeService;
  EnterpriseSyncService: EnterpriseSyncService;
  CloudRuntime: CloudRuntime;
  AiService: AiService;
  AgentSessionStore: SqliteAgentSessionStore;
  AgentRuntime: PiRuntimeService;
  AgentHostDependencies: AgentHostDependencies;
  MobileAgentHost: MobileAgentHost;
  JobHandlerRegistry: JobHandlerRegistry;
  JobRuntime: JobRuntime;
};

export const gateServices = {
  ResourceScopeCoordinator,
  CacheService,
  DbService,
  PreferenceService,
} as const;

export const gateServiceList: readonly ServiceConstructor[] = Object.values(gateServices);

@Injectable('AndroidBackgroundActivityRuntime')
@ServicePhase(Phase.PostReady)
@ErrorHandling('graceful')
@DependsOn(['BackgroundActivityEnvironment'])
@AppStatePolicy('background-presentation')
class NoopAndroidBackgroundActivityRuntime extends BaseService {
  acquire() {
    return { release: () => {} };
  }
}

@Injectable('IosBackgroundExecutionSource')
@ServicePhase(Phase.PostReady)
@ErrorHandling('graceful')
@DependsOn(['PreferenceService'])
@AppStatePolicy('background-presentation')
class NoopIosBackgroundExecutionSource extends BaseService {
  acquire() {
    return { release: () => {} };
  }
}

/** Resolve concrete constructors only when this host needs them. */
export function createPostReadyServiceLoaders(
  platform = Platform.OS,
): Readonly<
  Record<Exclude<keyof ServiceRegistry, keyof typeof gateServices>, () => ServiceConstructor>
> {
  /* eslint-disable @typescript-eslint/no-require-imports -- keep PostReady constructors out of the first-paint module graph */
  return {
    BackupRuntime: () => require('@/backend/services/backup').BackupRuntime,
    TrashRuntime: () => require('@/backend/services/trash').TrashRuntime,
    DesktopConnectionManager: () =>
      require('@/backend/services/desktopConnections/DesktopConnectionManager')
        .DesktopConnectionManager,
    DesktopConnectionRuntime: () =>
      require('@/backend/services/desktopConnections/DesktopConnectionRuntime')
        .DesktopConnectionRuntime,
    ProviderAccountRuntime: () =>
      require('@/backend/services/providers/account').ProviderAccountRuntime,
    VertexAuthClient: () => require('@/backend/services/providers/vertex').VertexAuthClient,
    RemoteAgentRuntime: () => require('@/backend/services/remoteAgent').RemoteAgentRuntime,
    DocumentExportRuntime: () => require('@/backend/services/documentExport').DocumentExportRuntime,
    ScreenAwakeRuntime: () => require('@/backend/services/screenAwake').ScreenAwakeRuntime,
    AnalyticsService: () => require('@/backend/services/analytics').AnalyticsService,
    BackgroundActivityEnvironment: () =>
      require('@/backend/services/backgroundActivity/BackgroundActivityEnvironment')
        .BackgroundActivityEnvironment,
    AndroidBackgroundActivityRuntime: () =>
      platform === 'android'
        ? require('@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime')
            .AndroidBackgroundActivityRuntime
        : NoopAndroidBackgroundActivityRuntime,
    IosBackgroundExecutionSource: () =>
      platform === 'ios'
        ? require('@/backend/services/keepAlive/IosBackgroundExecutionSource')
            .IosBackgroundExecutionSource
        : NoopIosBackgroundExecutionSource,
    KeepAliveCoordinator: () =>
      require('@/backend/services/keepAlive/KeepAliveCoordinator').KeepAliveCoordinator,
    SshRuntime: () => require('@/backend/services/ssh').SshRuntime,
    RemoteConnectionNotificationRuntime: () =>
      require('@/backend/services/desktopConnections/RemoteConnectionNotificationRuntime')
        .RemoteConnectionNotificationRuntime,
    BackgroundActivityManager: () =>
      require('@/backend/services/backgroundActivity/BackgroundActivityManager')
        .BackgroundActivityManager,
    BackgroundReplyRuntime: () =>
      require('@/backend/services/backgroundReply').BackgroundReplyRuntime,
    WebSearchService: () =>
      require('@/backend/services/webSearch/WebSearchService').WebSearchService,
    RegionService: () => require('@/backend/services/region').RegionService,
    ProviderCatalogRuntime: () =>
      require('@/backend/services/providers/ProviderCatalogRuntime').ProviderCatalogRuntime,
    ProviderRegistryUpdaterService: () =>
      require('@/backend/services/providers/ProviderRegistryUpdaterService')
        .ProviderRegistryUpdaterService,
    TraceStorageService: () =>
      require('@/backend/ai/observability/TraceStorageService').TraceStorageService,
    DiagnosticBundleService: () =>
      require('@/backend/services/diagnostics').DiagnosticBundleService,
    McpRuntimeService: () => require('@/backend/ai/mcp').McpRuntimeService,
    EnterpriseSyncService: () => require('@/backend/services/enterprise').EnterpriseSyncService,
    CloudRuntime: () => require('@/backend/services/cloud').CloudRuntime,
    AiService: () => require('@/backend/ai/AiService').AiService,
    AgentSessionStore: () =>
      require('@/backend/ai/agent/sessionStore/SqliteAgentSessionStore').SqliteAgentSessionStore,
    AgentRuntime: () => require('@/backend/ai/agent/runtime/pi/PiRuntimeService').PiRuntimeService,
    AgentHostDependencies: () =>
      require('@/backend/ai/agent/host/AgentHostDependencies').AgentHostDependencies,
    MobileAgentHost: () => require('@/backend/ai/agent/host/MobileAgentHost').MobileAgentHost,
    JobHandlerRegistry: () =>
      require('@/backend/services/jobs/JobHandlerRegistry').JobHandlerRegistry,
    JobRuntime: () => require('@/backend/services/jobs/JobRuntime').JobRuntime,
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
}

export const postReadyServiceLoaders = createPostReadyServiceLoaders();

export function loadAllServices(): Record<keyof ServiceRegistry, ServiceConstructor> {
  const postReadyServices = Object.fromEntries(
    Object.entries(postReadyServiceLoaders).map(([name, load]) => [name, load()]),
  ) as Record<keyof typeof postReadyServiceLoaders, ServiceConstructor>;
  return { ...gateServices, ...postReadyServices };
}

export function loadAllServiceList(): readonly ServiceConstructor[] {
  return Object.values(loadAllServices());
}
