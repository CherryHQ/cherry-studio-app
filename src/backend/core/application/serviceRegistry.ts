import { Platform } from 'react-native';

import { CacheService } from '@/backend/data/CacheService';
import { DbService } from '@/backend/data/db/DbService';
import { PreferenceService } from '@/backend/data/PreferenceService';
import { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import { BackgroundActivityManager } from '@/backend/services/backgroundActivity/BackgroundActivityManager';
import { BackgroundReplyRuntime } from '@/backend/services/backgroundReply';
import { BackupRuntime } from '@/backend/services/backup/BackupRuntime';
import {
  DesktopConnectionManager,
  DesktopConnectionRuntime,
  RemoteConnectionNotificationRuntime,
} from '@/backend/services/desktopConnections';
import { DocumentExportRuntime } from '@/backend/services/documentExport';
import { KeepAliveCoordinator } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import { ProviderAccountRuntime } from '@/backend/services/providers/account';
import { ProviderCatalogRuntime } from '@/backend/services/providers/ProviderCatalogRuntime';
import { VertexAuthClient } from '@/backend/services/providers/vertex';
import { RegionService } from '@/backend/services/region';
import { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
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

const loadBrowserRuntime = () =>
  (require('@/backend/services/browser') as typeof import('@/backend/services/browser'))
    .BrowserRuntime;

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

type GateServiceDefinition<T extends ServiceConstructor = ServiceConstructor> = {
  readonly phase: typeof Phase.Gate;
  readonly ctor: T;
};

type PostReadyServiceDefinition<T extends ServiceConstructor = ServiceConstructor> = {
  readonly phase: typeof Phase.PostReady;
  readonly load: () => T;
};

type ServiceDefinition = GateServiceDefinition | PostReadyServiceDefinition;

function gateService<T extends ServiceConstructor>(ctor: T): GateServiceDefinition<T> {
  return { phase: Phase.Gate, ctor };
}

function postReadyService<T extends ServiceConstructor>(
  load: () => T,
): PostReadyServiceDefinition<T> {
  return { phase: Phase.PostReady, load };
}

/**
 * The central service registry.
 *
 * Adding a service is one import plus one entry in `SERVICE_DEFINITIONS`; the
 * `ServiceConstructors`, `ServiceRegistry`, lazy `services` view, and
 * `serviceList` registrations all follow in declaration order. The name a class
 * passes to `@Injectable` must match its key here.
 *
 * `PostReady` entries expose lazy getters on `services` and register via
 * `lazyPostReady()` in `serviceList` so their module subtrees stay unevaluated
 * during `Phase.Gate` startup.
 *
 * This is the one file allowed to import concrete classes from `backend/ai`,
 * `backend/services`, and `backend/data`: registration is assembly, so the layer
 * rule is relaxed here and nowhere else.
 */
const SERVICE_DEFINITIONS = {
  ResourceScopeCoordinator: gateService(ResourceScopeCoordinator),
  CacheService: gateService(CacheService),
  DbService: gateService(DbService),
  BackupRuntime: gateService(BackupRuntime),
  TrashRuntime: postReadyService(loadTrashRuntime),
  DesktopConnectionManager: gateService(DesktopConnectionManager),
  DesktopConnectionRuntime: gateService(DesktopConnectionRuntime),
  ProviderAccountRuntime: gateService(ProviderAccountRuntime),
  VertexAuthClient: gateService(VertexAuthClient),
  RemoteAgentRuntime: gateService(RemoteAgentRuntime),
  DocumentExportRuntime: gateService(DocumentExportRuntime),
  PreferenceService: gateService(PreferenceService),
  ScreenAwakeRuntime: postReadyService(loadScreenAwakeRuntime),
  AnalyticsService: postReadyService(loadAnalyticsService),
  BackgroundActivityEnvironment: gateService(BackgroundActivityEnvironment),
  AndroidBackgroundActivityRuntime: gateService(AndroidBackgroundActivityRuntime),
  IosBackgroundExecutionSource: gateService(IosBackgroundExecutionSource),
  KeepAliveCoordinator: gateService(KeepAliveCoordinator),
  BrowserRuntime: postReadyService(loadBrowserRuntime),
  SshRuntime: postReadyService(loadSshRuntime),
  RemoteConnectionNotificationRuntime: gateService(RemoteConnectionNotificationRuntime),
  BackgroundActivityManager: gateService(BackgroundActivityManager),
  BackgroundReplyRuntime: gateService(BackgroundReplyRuntime),
  WebSearchService: gateService(WebSearchService),
  RegionService: gateService(RegionService),
  ProviderCatalogRuntime: gateService(ProviderCatalogRuntime),
  ProviderRegistryUpdaterService: postReadyService(loadProviderRegistryUpdaterService),
  TraceStorageService: postReadyService(loadTraceStorageService),
  DiagnosticBundleService: postReadyService(loadDiagnosticBundleService),
  McpRuntimeService: postReadyService(loadMcpRuntimeService),
  EnterpriseSyncService: postReadyService(loadEnterpriseSyncService),
  CloudRuntime: postReadyService(loadCloudRuntime),
  AiService: postReadyService(loadAiService),
  AgentSessionStore: postReadyService(loadSqliteAgentSessionStore),
  AgentRuntime: postReadyService(loadPiRuntimeService),
  AgentHostDependencies: postReadyService(loadAgentHostDependencies),
  MobileAgentHost: postReadyService(loadMobileAgentHost),
  JobHandlerRegistry: postReadyService(loadJobHandlerRegistry),
  JobRuntime: postReadyService(loadJobRuntime),
} as const satisfies Record<string, ServiceDefinition>;

type ServiceConstructorOf<D> =
  D extends GateServiceDefinition<infer T>
    ? T
    : D extends PostReadyServiceDefinition<infer T>
      ? T
      : never;

type ServiceConstructors = {
  [K in keyof typeof SERVICE_DEFINITIONS]: ServiceConstructorOf<(typeof SERVICE_DEFINITIONS)[K]>;
};

const servicesObject = {} as ServiceConstructors;
for (const [name, definition] of Object.entries(SERVICE_DEFINITIONS) as [
  keyof typeof SERVICE_DEFINITIONS,
  ServiceDefinition,
][]) {
  if (definition.phase === Phase.Gate) {
    Object.defineProperty(servicesObject, name, {
      enumerable: true,
      configurable: false,
      value: definition.ctor,
    });
  } else {
    Object.defineProperty(servicesObject, name, {
      enumerable: true,
      configurable: false,
      get: () => definition.load(),
    });
  }
}

export const services: ServiceConstructors = servicesObject;

/** Service name to instance type, derived from `SERVICE_DEFINITIONS`. */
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
export const serviceList: readonly ServiceRegistration[] = (
  Object.entries(SERVICE_DEFINITIONS) as [string, ServiceDefinition][]
).map(([name, definition]) =>
  definition.phase === Phase.Gate ? definition.ctor : lazyPostReady(name, definition.load),
);
