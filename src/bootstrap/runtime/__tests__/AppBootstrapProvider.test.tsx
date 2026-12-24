import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactElement, useLayoutEffect } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AppBootstrapRuntime } from '@/bootstrap/runtime';
import { cacheService } from '@/frontend/data/CacheService';
import { useAgentApiById } from '@/frontend/hooks/agent/useAgents';
import type { Backend } from '@/shared/contracts';
import type { ApiClient } from '@/shared/data/api/types';
import type { PreferenceClient } from '@/shared/data/preference';

import { AppBootstrapGate } from '../../components/AppBootstrapGate';
import {
  AppBootstrapPostReady,
  AppBootstrapProvider,
  useAppBootstrapState,
} from '../../components/AppBootstrapProvider';

// Jest normally skips the production React Compiler. Exercise the provider after
// compilation so a cached runtime factory cannot silently break startup retry.
jest.mock('../../components/AppBootstrapProvider', () => {
  const { readFileSync } = jest.requireActual<typeof import('node:fs')>('node:fs');
  const { createRequire } = jest.requireActual<typeof import('node:module')>('node:module');
  const load = createRequire(require.resolve('babel-preset-expo'));
  const filename = require.resolve('../../components/AppBootstrapProvider');
  const { code } = load('@babel/core').transformSync(readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    plugins: [[load('babel-plugin-react-compiler'), { target: '19' }]],
    presets: [[require.resolve('babel-preset-expo'), { reactCompiler: false }]],
  });
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', code)(require, compiled, compiled.exports);
  return compiled.exports;
});

const mockHideAsync = jest.fn(async () => undefined);
const mockActivateKeepAwakeAsync = jest.fn(async (..._args: unknown[]) => undefined);
const mockDeactivateKeepAwake = jest.fn(async (..._args: unknown[]) => undefined);
let mockLastFailureError: Error | undefined;

jest.mock('expo-splash-screen', () => ({
  hideAsync: () => mockHideAsync(),
}));

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: (...args: unknown[]) => mockActivateKeepAwakeAsync(...args),
  deactivateKeepAwake: (...args: unknown[]) => mockDeactivateKeepAwake(...args),
}));

jest.mock('@/frontend/appShell/observability', () => ({ recordSentryBreadcrumb: jest.fn() }));
// The restart screen's startup reporter pulls in native animation modules.
jest.mock('@/frontend/appShell/backup', () => ({ RestoreRestartScreen: () => null }));
jest.mock('@/frontend/appShell/recovery', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    StartupFailureScreen: ({ error, onRetry }: { error?: Error; onRetry: () => void }) => {
      mockLastFailureError = error;
      return <Text onPress={onRetry}>startup-failed</Text>;
    },
    StartupMigrationScreen: ({ progress }: { progress: { completed: number; total: number } }) => (
      <Text>{`migrating:${progress.completed}/${progress.total}`}</Text>
    ),
  };
});

// The injected runtime keeps native SQLite and the concrete backend graph out
// of this provider-level test.
jest.mock('@/bootstrap/runtime', () => ({
  createAppBootstrapRuntime: jest.fn(),
}));

function makeRuntime(
  initializeImplementation: AppBootstrapRuntime['initialize'],
  dataApi: Partial<ApiClient> = {},
): {
  dispose: jest.Mock;
  initialize: jest.Mock;
  runPostReadyTasks: jest.Mock;
  runtime: AppBootstrapRuntime;
} {
  const dispose = jest.fn(async () => undefined);
  const initialize = jest.fn(initializeImplementation);
  const runPostReadyTasks = jest.fn(async () => undefined);
  const backupState = { phase: 'idle', completed: 0, total: 0 };

  return {
    dispose,
    initialize,
    runPostReadyTasks,
    runtime: {
      backend: {
        providers: { subscribeRegistryUpdates: () => () => {} },
        skills: { subscribeChanges: () => () => {} },
        backup: { getState: () => backupState, subscribe: () => () => {} },
      } as unknown as Backend,
      dataApi: dataApi as ApiClient,
      preference: {} as PreferenceClient,
      dispose,
      initialize,
      runPostReadyTasks,
    },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function hasText(renderer: ReactTestRenderer, value: string) {
  return renderer.root.findAllByType(Text).some((node) => node.props.children === value);
}

function StatusProbe() {
  const state = useAppBootstrapState();
  return <Text>{`status:${state.status}`}</Text>;
}

function withQueryClient(children: ReactElement) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  mockHideAsync.mockClear();
  mockActivateKeepAwakeAsync.mockClear();
  mockDeactivateKeepAwake.mockClear();
  mockLastFailureError = undefined;
});

describe('AppBootstrapProvider startup gate', () => {
  test('holds the gate closed (renders null) while the runtime initializes', async () => {
    // Initialization state is this provider's only startup responsibility.
    const { runtime } = makeRuntime(() => new Promise<void>(() => {}));
    let renderer: ReactTestRenderer | undefined;

    await act(async () => {
      renderer = create(
        withQueryClient(
          <AppBootstrapProvider createRuntime={() => runtime}>
            <AppBootstrapGate>
              <Text>gate-open</Text>
            </AppBootstrapGate>
          </AppBootstrapProvider>,
        ),
      );
    });

    expect(renderer && hasText(renderer, 'gate-open')).toBe(false);
    expect(mockHideAsync).not.toHaveBeenCalled();

    await act(async () => renderer?.unmount());
  });

  test('opens the gate and fires post-ready tasks without owning the native splash', async () => {
    const { dispose, initialize, runPostReadyTasks, runtime } = makeRuntime(async () => undefined);
    let renderer: ReactTestRenderer | undefined;

    await act(async () => {
      renderer = create(
        withQueryClient(
          <AppBootstrapProvider createRuntime={() => runtime}>
            <AppBootstrapGate>
              <Text>gate-open</Text>
            </AppBootstrapGate>
          </AppBootstrapProvider>,
        ),
      );
    });
    await flush();

    expect(renderer && hasText(renderer, 'gate-open')).toBe(true);
    expect(mockHideAsync).not.toHaveBeenCalled();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(runPostReadyTasks).toHaveBeenCalledTimes(1);
    // Post-ready work runs after initialization, never before the gate opens.
    expect(initialize.mock.invocationCallOrder[0]).toBeLessThan(
      runPostReadyTasks.mock.invocationCallOrder[0],
    );

    await act(async () => renderer?.unmount());
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test('surfaces the error without hiding the splash or running post-ready tasks', async () => {
    const { runPostReadyTasks, runtime } = makeRuntime(async () => {
      throw new Error('init failed');
    });
    let renderer: ReactTestRenderer | undefined;

    await act(async () => {
      renderer = create(
        withQueryClient(
          <AppBootstrapProvider createRuntime={() => runtime}>
            <StatusProbe />
          </AppBootstrapProvider>,
        ),
      );
    });
    await flush();

    expect(renderer && hasText(renderer, 'status:error')).toBe(true);
    expect(mockHideAsync).not.toHaveBeenCalled();
    expect(runPostReadyTasks).not.toHaveBeenCalled();

    await act(async () => renderer?.unmount());
  });

  test('shows the startup failure screen instead of throwing, and retry starts a new runtime', async () => {
    const failed = makeRuntime(async () => {
      throw new Error('migration failed');
    });
    const next = makeRuntime(async () => undefined);
    const createRuntime = jest
      .fn<AppBootstrapRuntime, []>()
      .mockReturnValueOnce(failed.runtime)
      .mockReturnValueOnce(next.runtime);
    let renderer: ReactTestRenderer | undefined;

    await act(async () => {
      renderer = create(
        withQueryClient(
          <AppBootstrapProvider createRuntime={createRuntime}>
            <AppBootstrapGate>
              <Text>gate-open</Text>
            </AppBootstrapGate>
          </AppBootstrapProvider>,
        ),
      );
    });
    await flush();

    expect(renderer && hasText(renderer, 'startup-failed')).toBe(true);
    expect(mockLastFailureError?.message).toBe('migration failed');
    expect(failed.runPostReadyTasks).not.toHaveBeenCalled();

    const retry = renderer!.root
      .findAllByType(Text)
      .find((node) => node.props.children === 'startup-failed');
    await act(async () => {
      retry?.props.onPress();
      retry?.props.onPress();
    });
    expect(createRuntime).toHaveBeenCalledTimes(2);
    await flush();

    // The failed host cannot start again: it is disposed and a new runtime initializes.
    expect(failed.dispose).toHaveBeenCalledTimes(1);
    expect(failed.initialize).toHaveBeenCalledTimes(1);
    expect(next.initialize).toHaveBeenCalledTimes(1);
    expect(next.runPostReadyTasks).toHaveBeenCalledTimes(1);
    expect(renderer && hasText(renderer, 'gate-open')).toBe(true);

    await act(async () => renderer?.unmount());
    expect(next.dispose).toHaveBeenCalledTimes(1);
  });

  test('hides fast migrations under the delay threshold and surfaces slow migrations with progress', async () => {
    jest.useFakeTimers();
    try {
      // Fast migration (< 300ms): never transitions to migrating.
      const fastInit = Promise.withResolvers<void>();
      const fast = makeRuntime(async (options) => {
        options?.onMigrationProgress?.({ completed: 0, total: 0 });
        await fastInit.promise;
        options?.onGateReady?.();
      });
      let renderer: ReactTestRenderer | undefined;
      await act(async () => {
        renderer = create(
          withQueryClient(
            <AppBootstrapProvider createRuntime={() => fast.runtime}>
              <StatusProbe />
              <AppBootstrapGate>
                <Text>gate-open</Text>
              </AppBootstrapGate>
            </AppBootstrapProvider>,
          ),
        );
      });
      await act(async () => jest.advanceTimersByTimeAsync(150));
      expect(hasText(renderer!, 'status:loading')).toBe(true);
      await act(async () => fastInit.resolve());
      expect(hasText(renderer!, 'status:ready')).toBe(true);
      expect(hasText(renderer!, 'gate-open')).toBe(true);
      expect(mockActivateKeepAwakeAsync).toHaveBeenCalledTimes(1);
      expect(mockDeactivateKeepAwake).toHaveBeenCalledTimes(1);
      await act(async () => renderer?.unmount());

      // Slow migration (>= 300ms): shows StartupMigrationScreen and updates progress until ready.
      mockActivateKeepAwakeAsync.mockClear();
      mockDeactivateKeepAwake.mockClear();
      const slowInit = Promise.withResolvers<void>();
      let emitProgress: ((progress: { completed: number; total: number }) => void) | undefined;
      let fireGateReady: (() => void) | undefined;
      const slow = makeRuntime(async (options) => {
        emitProgress = options?.onMigrationProgress;
        fireGateReady = options?.onGateReady;
        emitProgress?.({ completed: 0, total: 0 });
        await slowInit.promise;
      });

      await act(async () => {
        renderer = create(
          withQueryClient(
            <AppBootstrapProvider createRuntime={() => slow.runtime}>
              <StatusProbe />
              <AppBootstrapGate>
                <Text>gate-open</Text>
              </AppBootstrapGate>
            </AppBootstrapProvider>,
          ),
        );
      });
      await act(async () => jest.advanceTimersByTimeAsync(300));
      expect(hasText(renderer!, 'status:migrating')).toBe(true);
      expect(hasText(renderer!, 'migrating:0/0')).toBe(true);

      await act(async () => {
        emitProgress?.({ completed: 420, total: 1000 });
      });
      expect(hasText(renderer!, 'migrating:420/1000')).toBe(true);

      await act(async () => {
        fireGateReady?.();
        slowInit.resolve();
      });
      expect(hasText(renderer!, 'status:ready')).toBe(true);
      expect(hasText(renderer!, 'gate-open')).toBe(true);
      expect(mockDeactivateKeepAwake).toHaveBeenCalledTimes(1);
      await act(async () => renderer?.unmount());

      // Fast SQL migration (< 300ms) followed by a slow post-migration step never flashes the migration screen.
      mockActivateKeepAwakeAsync.mockClear();
      mockDeactivateKeepAwake.mockClear();
      const postMigrateHold = Promise.withResolvers<void>();
      const afterFastMigrate = makeRuntime(async (options) => {
        options?.onMigrationProgress?.({ completed: 0, total: 0 });
        options?.onMigrationProgress?.({ completed: 1, total: 1, done: true });
        await postMigrateHold.promise;
        options?.onGateReady?.();
      });
      await act(async () => {
        renderer = create(
          withQueryClient(
            <AppBootstrapProvider createRuntime={() => afterFastMigrate.runtime}>
              <StatusProbe />
              <AppBootstrapGate>
                <Text>gate-open</Text>
              </AppBootstrapGate>
            </AppBootstrapProvider>,
          ),
        );
      });
      expect(mockDeactivateKeepAwake).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTimeAsync(500));
      expect(hasText(renderer!, 'status:migrating')).toBe(false);
      expect(hasText(renderer!, 'status:loading')).toBe(true);
      await act(async () => postMigrateHold.resolve());
      expect(hasText(renderer!, 'status:ready')).toBe(true);
      await act(async () => renderer?.unmount());

      // Unmounting during pending migration cancels the timer and handles deactivateKeepAwake rejections.
      mockActivateKeepAwakeAsync.mockClear();
      mockDeactivateKeepAwake.mockClear();
      mockDeactivateKeepAwake.mockRejectedValueOnce(new Error('Missing current activity'));
      const pendingMigration = makeRuntime(async (options) => {
        options?.onMigrationProgress?.({ completed: 0, total: 0 });
        await new Promise<void>(() => {});
      });
      await act(async () => {
        renderer = create(
          withQueryClient(
            <AppBootstrapProvider createRuntime={() => pendingMigration.runtime}>
              <StatusProbe />
            </AppBootstrapProvider>,
          ),
        );
      });
      await act(async () => renderer?.unmount());
      expect(mockDeactivateKeepAwake).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTimeAsync(500));
    } finally {
      jest.useRealTimers();
    }
  });

  test('defers post-ready tasks until AppBootstrapPostReady marks startup ready', async () => {
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancelRaf = globalThis.cancelAnimationFrame;
    const originalIdle = globalThis.requestIdleCallback;
    const originalCancelIdle = globalThis.cancelIdleCallback;
    globalThis.requestIdleCallback = jest.fn(() => 1);
    globalThis.cancelIdleCallback = jest.fn();
    const queuedFrames = new Map<number, FrameRequestCallback>();
    const runFrames = () => {
      const callbacks = [...queuedFrames.values()];
      queuedFrames.clear();
      for (const callback of callbacks) callback(0);
    };
    let nextFrameId = 1;
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      queuedFrames.set(id, callback);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      queuedFrames.delete(id);
    }) as typeof cancelAnimationFrame;

    try {
      const { runPostReadyTasks, runtime } = makeRuntime(async () => undefined);
      let renderer: ReactTestRenderer | undefined;
      const tree = (ready: boolean) =>
        withQueryClient(
          <AppBootstrapProvider createRuntime={() => runtime} deferPostReady>
            <AppBootstrapPostReady ready={ready} />
            <AppBootstrapGate>
              <Text>gate-open</Text>
            </AppBootstrapGate>
          </AppBootstrapProvider>,
        );

      await act(async () => {
        renderer = create(tree(false));
      });
      await flush();

      expect(renderer && hasText(renderer, 'gate-open')).toBe(true);
      expect(runPostReadyTasks).not.toHaveBeenCalled();

      await act(async () => {
        renderer?.update(tree(true));
      });
      expect(runPostReadyTasks).not.toHaveBeenCalled();

      await act(async () => renderer?.update(tree(false)));
      expect(queuedFrames.size).toBe(0);

      await act(async () => renderer?.update(tree(true)));
      await act(async () => runFrames());
      expect(runPostReadyTasks).toHaveBeenCalledTimes(1);

      await act(async () => renderer?.unmount());
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancelRaf;
      globalThis.requestIdleCallback = originalIdle;
      globalThis.cancelIdleCallback = originalCancelIdle;
    }
  });
});

describe('last chat agent prefetch', () => {
  const agentId = 'agent-remembered';
  let renderer: ReactTestRenderer | undefined;
  let setTimer: jest.SpiedFunction<typeof setTimeout>;
  let clearTimer: jest.SpiedFunction<typeof clearTimeout>;

  function expectPrefetchTimerCleared() {
    const timerIndex = setTimer.mock.calls.findIndex(([, delay]) => delay === 40);
    expect(timerIndex).toBeGreaterThanOrEqual(0);
    expect(clearTimer).toHaveBeenCalledWith(setTimer.mock.results[timerIndex].value);
  }

  async function mount(
    get: jest.Mock,
    child = <Text>gate-open</Text>,
    initialize: AppBootstrapRuntime['initialize'] = async () => undefined,
  ) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: 30_000 } },
    });
    const { runtime, runPostReadyTasks } = makeRuntime(initialize, {
      get: get as ApiClient['get'],
    });
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <AppBootstrapProvider createRuntime={() => runtime}>
            <StatusProbe />
            <AppBootstrapGate>{child}</AppBootstrapGate>
          </AppBootstrapProvider>
        </QueryClientProvider>,
      );
    });
    return { queryClient, runPostReadyTasks };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    setTimer = jest.spyOn(globalThis, 'setTimeout');
    clearTimer = jest.spyOn(globalThis, 'clearTimeout');
    cacheService.setPersist('chat.last_agent_id', agentId);
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    cacheService.deletePersist('chat.last_agent_id');
    setTimer.mockRestore();
    clearTimer.mockRestore();
    jest.useRealTimers();
  });

  test('starts prefetch at the gate callback while app initialization is pending', async () => {
    const appInitialization = Promise.withResolvers<void>();
    const get = jest.fn(async () => ({ id: agentId }));
    const { queryClient } = await mount(get, undefined, async (options) => {
      options?.onGateReady?.();
      await appInitialization.promise;
    });

    expect(get).toHaveBeenCalledWith(`/agents/${agentId}`);
    expect(queryClient.getQueryData([`/agents/${agentId}`])).toEqual({ id: agentId });
    expect(hasText(renderer!, 'status:loading')).toBe(true);

    await act(async () => appInitialization.resolve());
    expect(hasText(renderer!, 'status:ready')).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
  });

  test('the first gated commit already has the prefetched agent for the composer', async () => {
    const response = Promise.withResolvers<{ id: string }>();
    const get = jest.fn(() => response.promise);
    const commits: (string | undefined)[] = [];

    function ComposerAgentProbe() {
      const { agent } = useAgentApiById(agentId);
      useLayoutEffect(() => {
        commits.push(agent?.id);
      }, [agent]);
      return null;
    }

    await mount(get, <ComposerAgentProbe />);
    expect(get).toHaveBeenCalledWith(`/agents/${agentId}`);
    expect(hasText(renderer!, 'status:loading')).toBe(true);
    expect(commits).toEqual([]);

    await act(async () => {
      response.resolve({ id: agentId });
    });
    expect(hasText(renderer!, 'status:ready')).toBe(true);
    expect(commits[0]).toBe(agentId);
    expect(get).toHaveBeenCalledTimes(1);
    expectPrefetchTimerCleared();
  });

  test('opens the gate at 40 ms if prefetch hangs and lets the read finish in the background', async () => {
    const response = Promise.withResolvers<{ id: string }>();
    const { queryClient } = await mount(jest.fn(() => response.promise));
    await act(async () => jest.advanceTimersByTimeAsync(39));
    expect(hasText(renderer!, 'status:loading')).toBe(true);

    await act(async () => jest.advanceTimersByTimeAsync(1));
    expect(hasText(renderer!, 'status:ready')).toBe(true);
    expect(queryClient.getQueryData([`/agents/${agentId}`])).toBeUndefined();

    await act(async () => response.resolve({ id: agentId }));
    expect(queryClient.getQueryData([`/agents/${agentId}`])).toEqual({ id: agentId });
  });

  test('reaches ready after the prefetch rejects and clears its timeout', async () => {
    const response = Promise.withResolvers<never>();
    await mount(jest.fn(() => response.promise));
    expect(hasText(renderer!, 'status:loading')).toBe(true);

    await act(async () => response.reject(new Error('agent read failed')));
    expect(hasText(renderer!, 'status:ready')).toBe(true);
    expectPrefetchTimerCleared();
  });

  test('skips the prefetch when there is no saved agent ID', async () => {
    cacheService.deletePersist('chat.last_agent_id');
    const get = jest.fn();
    await mount(get);
    expect(hasText(renderer!, 'status:ready')).toBe(true);
    expect(get).not.toHaveBeenCalled();
    expect(setTimer.mock.calls.some(([, delay]) => delay === 40)).toBe(false);
  });

  test('does not start post-ready tasks when disposed while prefetching', async () => {
    const response = Promise.withResolvers<{ id: string }>();
    const { runPostReadyTasks } = await mount(jest.fn(() => response.promise));
    await act(async () => renderer?.unmount());
    renderer = undefined;

    await act(async () => response.resolve({ id: agentId }));
    expect(runPostReadyTasks).not.toHaveBeenCalled();
    expectPrefetchTimerCleared();
  });
});
