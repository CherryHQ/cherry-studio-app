import {
  createPostReadyServiceLoaders,
  gateServiceList,
  loadAllServiceList,
  loadAllServices,
  type ServiceRegistry,
} from '@/backend/core/application/serviceRegistry';
import {
  getAppStatePolicy,
  getDependencies,
  getErrorStrategy,
  getPhase,
  getServiceName,
  isInjectable,
} from '@/backend/core/lifecycle/decorators';
import { DependencyResolver } from '@/backend/core/lifecycle/DependencyResolver';
import { LifecycleManager } from '@/backend/core/lifecycle/LifecycleManager';
import { ServiceContainer } from '@/backend/core/lifecycle/ServiceContainer';
import { Phase, type ServiceConstructor } from '@/backend/core/lifecycle/types';

// Throw when the inactive implementation is evaluated, including through a barrel.
let mockRejectIosLoad = false;
let mockRejectAndroidLoad = true;
jest.mock('@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime', () => {
  if (mockRejectAndroidLoad) throw new Error('Android implementation was evaluated on iOS');
  return jest.requireActual(
    '@/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime',
  );
});
jest.mock('@/backend/services/keepAlive/IosBackgroundExecutionSource', () => {
  if (mockRejectIosLoad) throw new Error('iOS implementation was evaluated on Android');
  return jest.requireActual('@/backend/services/keepAlive/IosBackgroundExecutionSource');
});

// Registry metadata does not depend on native authorization; DevicePermissions tests own it.
jest.mock('@/backend/services/permissions', () => ({
  devicePermissions: {
    getStatuses: jest.fn(),
    openSystemSettings: jest.fn(),
    request: jest.fn(),
  },
}));

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(),
  deactivateKeepAwake: jest.fn(),
}));

jest.mock('expo-linking', () => ({
  ...jest.requireActual('expo-linking'),
  resolveScheme: () => 'cherrystudio-dev',
}));

/**
 * Guards the registry itself rather than any one service.
 *
 * Dependencies are declared as strings, so the failure mode is a typo that
 * survives typecheck and only surfaces as a boot crash on a device. These
 * assertions are cheap and grow automatically as Stage B registers more
 * services.
 */
const services = loadAllServices();
const serviceList = loadAllServiceList();
const entries = Object.entries(services) as [string, ServiceConstructor][];

describe('service registry', () => {
  test('uses a no-op for the inactive platform on iOS and Android', () => {
    mockRejectIosLoad = true;
    mockRejectAndroidLoad = false;
    try {
      jest.isolateModules(() => {
        const registry =
          jest.requireActual<typeof import('../serviceRegistry')>('../serviceRegistry');
        const loaders = registry.createPostReadyServiceLoaders('android');
        const container = new ServiceContainer();
        container.registerAll(registry.gateServiceList);
        container.registerLazyMap(loaders);
        container.loadAllLazy();
        expect(container.getMetadata('IosBackgroundExecutionSource')?.phase).toBe(Phase.PostReady);
        const nodes = container.buildDependencyGraph();
        expect(new DependencyResolver().hoistGateDependencies(nodes)).toEqual([]);
        expect(new DependencyResolver().resolveLayered(nodes).flat()).toHaveLength(entries.length);
      });
    } finally {
      mockRejectIosLoad = false;
      mockRejectAndroidLoad = true;
    }
    const iosLoaders = createPostReadyServiceLoaders('ios');
    expect(getServiceName(iosLoaders.AndroidBackgroundActivityRuntime())).toBe(
      'AndroidBackgroundActivityRuntime',
    );
  });
  test('registers at least one service', () => {
    // Stage A shipped an empty registry deliberately; once it is populated an
    // accidental truncation should fail rather than silently pass every test
    // below by iterating nothing.
    expect(entries.length).toBeGreaterThan(0);
    expect(serviceList).toHaveLength(entries.length);
  });

  test.each(entries)('%s is injectable and named after its registry key', (key, target) => {
    expect(isInjectable(target)).toBe(true);
    // A mismatch here breaks `application.get()` at runtime while typechecking
    // cleanly, because the key comes from the object and the name from the
    // decorator.
    expect(getServiceName(target)).toBe(key);
  });

  test('every declared dependency is registered', () => {
    const registered = new Set(entries.map(([key]) => key));
    const missing = entries.flatMap(([key, target]) =>
      getDependencies(target)
        .filter((dependency) => !registered.has(dependency))
        .map((dependency) => `${key} -> ${dependency}`),
    );

    expect(missing).toEqual([]);
  });

  test.each([Phase.Gate, Phase.PostReady])(
    'the %s graph is acyclic and puts every dependency in an earlier layer',
    (phase) => {
      const container = new ServiceContainer();
      container.registerAll(serviceList);
      const nodes = container.buildDependencyGraph(phase);
      // Throws on a cycle, which is the other half of what this asserts.
      const layers = new DependencyResolver().resolveLayered(nodes);

      const inPhase = new Set(nodes.map((node) => node.name));
      const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));

      for (const node of nodes) {
        for (const dependency of node.dependencies) {
          // A dependency in an earlier phase is already initialized and imposes
          // no ordering on this one.
          if (!inPhase.has(dependency)) continue;
          expect(layerOf(dependency)).toBeLessThan(layerOf(node.name));
        }
      }
    },
  );

  test('declares the complete startup gate without phase promotions', () => {
    expect(gateServiceList.map(getServiceName)).toEqual([
      'ResourceScopeCoordinator',
      'CacheService',
      'DbService',
      'PreferenceService',
    ]);
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    expect(container.buildDependencyGraph(Phase.Gate).map((node) => node.name)).toEqual(
      gateServiceList.map(getServiceName),
    );
    const nodes = [
      ...container.buildDependencyGraph(Phase.Gate),
      ...container.buildDependencyGraph(Phase.PostReady),
    ];
    expect(new DependencyResolver().hoistGateDependencies(nodes)).toEqual([]);
    for (const name of [
      'BackgroundReplyRuntime',
      'KeepAliveCoordinator',
      'BackgroundActivityEnvironment',
      'AndroidBackgroundActivityRuntime',
      'BackgroundActivityManager',
      'IosBackgroundExecutionSource',
    ] as const) {
      expect(getPhase(services[name])).toBe(Phase.PostReady);
      expect(getErrorStrategy(services[name])).toBe('graceful');
    }
  });

  test('initializes conversation protection before desktop routes can recover active execution', () => {
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    new LifecycleManager(container).validatePhases();
    const layers = new DependencyResolver().resolveLayered(
      container.buildDependencyGraph(Phase.PostReady),
    );
    const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));
    expect(layerOf('BackgroundReplyRuntime')).toBeGreaterThanOrEqual(0);
    expect(layerOf('BackgroundReplyRuntime')).toBeLessThan(layerOf('RemoteAgentRuntime'));
    expect(layerOf('KeepAliveCoordinator')).toBeLessThan(layerOf('BackgroundReplyRuntime'));
  });

  test('the gate boots cache, then database, then preferences', () => {
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    const layers = new DependencyResolver().resolveLayered(
      container.buildDependencyGraph(Phase.Gate),
    );
    const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));

    // Spelled out rather than left to the generic check above, because this
    // edge is what first paint depends on: the theme and language come out of
    // preferences, which read the seeded database. Before the lifecycle
    // framework it was statement order in `createAppBootstrapRuntime`.
    expect(layerOf('DbService')).toBeGreaterThanOrEqual(0);
    expect(layerOf('DbService')).toBeLessThan(layerOf('PreferenceService'));
  });

  test('stops MobileAgentHost before retiring tool Runtime state', () => {
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    const layers = new DependencyResolver().resolveLayered(
      container.buildDependencyGraph(Phase.PostReady),
    );
    const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));
    // The Host reaches its tool Runtime owners through its ports service, so
    // the stop-order edge is declared there and inherited by the Host.
    expect(getDependencies(services.MobileAgentHost)).toEqual(
      expect.arrayContaining(['AgentHostDependencies']),
    );
    expect(getDependencies(services.AgentHostDependencies)).toEqual(
      expect.arrayContaining(['McpRuntimeService', 'WebSearchService', 'AgentRuntime']),
    );

    expect(layerOf('McpRuntimeService')).toBeGreaterThanOrEqual(0);
    expect(layerOf('McpRuntimeService')).toBeLessThan(layerOf('MobileAgentHost'));
    expect(layerOf('AgentRuntime')).toBeLessThan(layerOf('AgentHostDependencies'));
    expect(layerOf('WebSearchService')).toBeLessThan(layerOf('AgentHostDependencies'));
    expect(getPhase(services.MobileAgentHost)).toBe(Phase.PostReady);
  });

  test('a foreground chat requests system progress for its own conversation', () => {
    const lease = { release: jest.fn(), update: jest.fn() };
    const acquire = jest.fn(() => lease);
    const hostPorts = services.AgentHostDependencies;
    const container = new ServiceContainer({
      ...Object.fromEntries(getDependencies(hostPorts).map((name) => [name, {}])),
      BackgroundActivityEnvironment: { translate: (key: string) => key },
      KeepAliveCoordinator: { acquire },
    });
    container.register(hostPorts);

    const onInterrupt = jest.fn();
    const execution = container
      .get<ServiceRegistry['AgentHostDependencies']>('AgentHostDependencies')
      .executionLease(onInterrupt, 'session-1');
    expect(acquire).toHaveBeenCalledWith('agent.session', onInterrupt, {
      deepLinkUrl: 'cherrystudio-dev:///?sessionId=session-1',
      title: 'chat.backgroundReply.assistant',
      subtitle: 'chat.backgroundReply.preparing',
      completedUnitCount: 0,
      totalUnitCount: 3,
    });
    execution.update?.({ completedUnitCount: 2 });
    expect(lease.update).toHaveBeenCalledWith({
      completedUnitCount: 2,
      subtitle: 'chat.backgroundReply.responding',
    });
    execution.release();
    expect(lease.release).toHaveBeenCalledTimes(1);
  });

  test('injects the desktop Agent runtime after existing Host dependencies', () => {
    expect(getPhase(services.RemoteAgentRuntime)).toBe(Phase.PostReady);
    expect(getPhase(services.AgentHostDependencies)).toBe(Phase.PostReady);
    expect(getDependencies(services.AgentHostDependencies).slice(10)).toEqual([
      'SshRuntime',
      'ScreenAwakeRuntime',
      'RemoteAgentRuntime',
    ]);
  });

  test('declares the background policy of long-running and native-surface owners', () => {
    expect(getAppStatePolicy(services.ScreenAwakeRuntime)).toBe('foreground-only');
    expect(getAppStatePolicy(services.TraceStorageService)).toBe('continue');
    expect(getAppStatePolicy(services.JobRuntime)).toBe('continue');
    expect(getAppStatePolicy(services.BackgroundReplyRuntime)).toBe('background-presentation');
    expect(getAppStatePolicy(services.BackgroundActivityManager)).toBe('background-presentation');
    expect(getAppStatePolicy(services.KeepAliveCoordinator)).toBe('not-applicable');
    expect(getAppStatePolicy(services.IosBackgroundExecutionSource)).toBe(
      'background-presentation',
    );
    expect(getAppStatePolicy(services.AndroidBackgroundActivityRuntime)).toBe(
      'background-presentation',
    );
    expect(getAppStatePolicy(services.ProviderRegistryUpdaterService)).toBe('not-applicable');
  });

  test('registers screen awake after preferences and before generation consumer layers', () => {
    expect(services.ScreenAwakeRuntime).toBeDefined();
    expect(getPhase(services.ScreenAwakeRuntime)).toBe(Phase.PostReady);
    expect(getDependencies(services.ScreenAwakeRuntime)).toEqual(['PreferenceService']);
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    const layers = new DependencyResolver().resolveLayered(
      container.buildDependencyGraph(Phase.PostReady),
    );
    const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));
    expect(getPhase(services.PreferenceService)).toBe(Phase.Gate);
    expect(layerOf('ScreenAwakeRuntime')).toBeGreaterThanOrEqual(0);
    expect(getDependencies(services.JobHandlerRegistry)).toContain('ScreenAwakeRuntime');
    for (const consumer of [
      'AgentHostDependencies',
      'MobileAgentHost',
      'JobHandlerRegistry',
      'JobRuntime',
    ]) {
      expect(layerOf('ScreenAwakeRuntime')).toBeLessThan(layerOf(consumer));
    }
  });

  test('keeps trace storage alive until its AI producers have stopped', () => {
    const container = new ServiceContainer();
    container.registerAll(serviceList);
    const layers = new DependencyResolver().resolveLayered(
      container.buildDependencyGraph(Phase.PostReady),
    );
    const layerOf = (name: string) => layers.findIndex((layer) => layer.includes(name));
    expect(layerOf('TraceStorageService')).toBeGreaterThanOrEqual(0);
    for (const producer of ['McpRuntimeService', 'MobileAgentHost', 'DiagnosticBundleService']) {
      expect(layerOf('TraceStorageService')).toBeLessThan(layerOf(producer));
    }
  });
});
