import { loggerService } from '@logger';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import type { DatabaseMigrationProgress } from '@/backend/data/db/migrationRunner';
import { type AppBootstrapRuntime, createAppBootstrapRuntime } from '@/bootstrap/runtime';
import { recordSentryBreadcrumb } from '@/frontend/appShell/observability';
import { BackendProvider } from '@/frontend/data/BackendProvider';
import { cacheService } from '@/frontend/data/CacheService';
import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import { ProviderRegistryQueryBridge } from '@/frontend/data/ProviderRegistryQueryBridge';
import i18n, { initI18n } from '@/frontend/i18n/runtime';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';
import { startStartupStage } from '@/shared/core/logger/startupDiagnostics';
import type { ApiClient } from '@/shared/data/api/types';

type AppBootstrapProviderProps = PropsWithChildren<{
  /** Test seam. Production owns one in-process backend runtime. */
  createRuntime?: () => AppBootstrapRuntime;
  /** Let the root layout choose when to start PostReady tasks after launch. */
  deferPostReady?: boolean;
}>;

type AppBootstrapState =
  | {
      error?: never;
      status: 'loading';
    }
  | {
      error?: never;
      migrationProgress: DatabaseMigrationProgress;
      status: 'migrating';
    }
  | {
      error?: never;
      status: 'ready';
    }
  | {
      error: Error;
      /** Starts again with a new runtime; a host that failed to start cannot restart. */
      retry: () => void;
      status: 'error';
    };

const AppBootstrapContext = createContext<AppBootstrapState | null>(null);
const AppBootstrapPostReadyContext = createContext<(() => void) | null>(null);
const LAST_CHAT_AGENT_PREFETCH_TIMEOUT_MS = 40;
const MIGRATION_SCREEN_DELAY_MS = 300;
const MIGRATION_KEEP_AWAKE_TAG = 'cherry.databaseMigration';
const logger = loggerService.withContext('AppBootstrap');

function startPostReadyOnce(runtime: AppBootstrapRuntime, started: WeakSet<AppBootstrapRuntime>) {
  if (started.has(runtime)) return;
  started.add(runtime);
  void runtime.runPostReadyTasks();
}

async function prefetchLastChatAgent(queryClient: QueryClient, dataApi: ApiClient | undefined) {
  if (typeof dataApi?.get !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const lastAgentId = cacheService.getPersist('chat.last_agent_id');
    if (!lastAgentId) return;
    const path = `/agents/${lastAgentId}` as const;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LAST_CHAT_AGENT_PREFETCH_TIMEOUT_MS);
    });
    await Promise.race([
      queryClient.prefetchQuery({ queryKey: [path], queryFn: () => dataApi.get(path) }),
      timeout,
    ]);
  } catch {
    // The chat query can recover after bootstrap if warming its cache fails.
  } finally {
    clearTimeout(timer);
  }
}

export function AppBootstrapProvider({
  children,
  createRuntime,
  deferPostReady = false,
}: AppBootstrapProviderProps) {
  const queryClient = useQueryClient();
  // Runtime identity is owned state, not a memoization guarantee. The Compiler
  // can cache a factory call independently of an unused retry counter.
  const [attempt, setAttempt] = useState(() => ({
    createRuntime,
    runtime: (createRuntime ?? createAppBootstrapRuntime)(),
  }));
  let { runtime } = attempt;
  if (attempt.createRuntime !== createRuntime) {
    runtime = (createRuntime ?? createAppBootstrapRuntime)();
    setAttempt({ createRuntime, runtime });
  }
  const [state, setState] = useState<AppBootstrapState>({ status: 'loading' });
  const [postReadyRuntime, setPostReadyRuntime] = useState<AppBootstrapRuntime | null>(null);
  const activeRuntimeRef = useRef<AppBootstrapRuntime | null>(null);
  const readyRuntimeRef = useRef<AppBootstrapRuntime | null>(null);
  const startedPostReadyRef = useRef(new WeakSet<AppBootstrapRuntime>());
  const deferPostReadyRef = useRef(deferPostReady);

  useEffect(() => {
    deferPostReadyRef.current = deferPostReady;
    if (
      !deferPostReady &&
      readyRuntimeRef.current &&
      readyRuntimeRef.current === activeRuntimeRef.current
    ) {
      setPostReadyRuntime(readyRuntimeRef.current);
    }
  }, [deferPostReady]);

  const startPostReady = useCallback(() => {
    const current = readyRuntimeRef.current;
    if (current && current === activeRuntimeRef.current) {
      setPostReadyRuntime(current);
    }
  }, []);

  useEffect(() => {
    if (postReadyRuntime && postReadyRuntime === activeRuntimeRef.current) {
      startPostReadyOnce(postReadyRuntime, startedPostReadyRef.current);
    }
  }, [postReadyRuntime]);

  useEffect(() => {
    let disposed = false;
    let stopMigrationTracking: (() => void) | undefined;
    activeRuntimeRef.current = runtime;
    readyRuntimeRef.current = null;

    void initializeApp({
      isDisposed: () => disposed,
      onReady: () => {
        readyRuntimeRef.current = runtime;
        if (!deferPostReadyRef.current) {
          setPostReadyRuntime(runtime);
        }
      },
      queryClient,
      registerMigrationCleanup: (fn) => {
        stopMigrationTracking = fn;
      },
      retry: () => {
        // Ignore repeated taps before the next attempt commits.
        if (disposed) return;
        disposed = true;
        stopMigrationTracking?.();
        setState({ status: 'loading' });
        setAttempt({ createRuntime, runtime: (createRuntime ?? createAppBootstrapRuntime)() });
      },
      runtime,
      setState,
    });

    return () => {
      disposed = true;
      stopMigrationTracking?.();
      if (activeRuntimeRef.current === runtime) activeRuntimeRef.current = null;
      if (readyRuntimeRef.current === runtime) readyRuntimeRef.current = null;
      void runtime.dispose();
    };
  }, [createRuntime, queryClient, runtime]);

  return (
    <BackendProvider backend={runtime.backend}>
      <DataApiProvider
        dataApi={runtime.dataApi}
        skills={postReadyRuntime === runtime ? runtime.backend.skills : undefined}
      >
        {postReadyRuntime === runtime && <ProviderRegistryQueryBridge />}
        <PreferenceProvider preference={runtime.preference}>
          <AppBootstrapContext value={state}>
            <AppBootstrapPostReadyContext value={startPostReady}>
              {children}
            </AppBootstrapPostReadyContext>
          </AppBootstrapContext>
        </PreferenceProvider>
      </DataApiProvider>
    </BackendProvider>
  );
}

/** Triggers deferred PostReady initialization when bootstrap and the caller are ready. */
export function AppBootstrapPostReady({ ready }: { ready: boolean }) {
  const state = useAppBootstrapState();
  const startPostReady = use(AppBootstrapPostReadyContext);

  useEffect(() => {
    if (!ready || state.status !== 'ready' || !startPostReady) {
      return;
    }

    const frame = requestAnimationFrame(startPostReady);
    return () => cancelAnimationFrame(frame);
  }, [ready, startPostReady, state.status]);

  return null;
}

// 模块级函数：try/finally 会让 React Compiler 对组件 bail out，故初始化流程放在组件体外。
async function initializeApp({
  isDisposed,
  onReady,
  queryClient,
  registerMigrationCleanup,
  retry,
  runtime,
  setState,
}: {
  isDisposed: () => boolean;
  onReady: () => void;
  queryClient: QueryClient;
  registerMigrationCleanup: (fn: () => void) => void;
  retry: () => void;
  runtime: AppBootstrapRuntime;
  setState: (state: AppBootstrapState) => void;
}) {
  const finish = startStartupStage('startup.bootstrap');
  let migrationTimer: ReturnType<typeof setTimeout> | undefined;
  let migrationVisible = false;
  let migrationEnded = false;
  let latestProgress: DatabaseMigrationProgress = { completed: 0, total: 0 };
  let lastDisplayedKey: string | undefined;
  let keepAwakeActivated = false;

  const progressKey = (progress: DatabaseMigrationProgress) =>
    progress.total > 0
      ? `pct:${Math.min(100, Math.max(0, Math.floor((progress.completed / progress.total) * 100)))}`
      : 'indeterminate';

  const showMigrationState = (progress: DatabaseMigrationProgress) => {
    const nextKey = progressKey(progress);
    if (nextKey === lastDisplayedKey) return;
    lastDisplayedKey = nextKey;
    setState({ migrationProgress: progress, status: 'migrating' });
  };

  const endMigrationTracking = () => {
    migrationEnded = true;
    if (migrationTimer !== undefined) {
      clearTimeout(migrationTimer);
      migrationTimer = undefined;
    }
    if (keepAwakeActivated) {
      keepAwakeActivated = false;
      try {
        const { deactivateKeepAwake } =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- deactivate only if migration activated keep-awake
          require('expo-keep-awake') as typeof import('expo-keep-awake');
        void deactivateKeepAwake(MIGRATION_KEEP_AWAKE_TAG).catch(() => undefined);
      } catch {
        // Ignore teardown failures in non-native environments.
      }
    }
  };
  registerMigrationCleanup(endMigrationTracking);

  const onMigrationProgress = (progress: DatabaseMigrationProgress) => {
    if (isDisposed() || migrationEnded) return;
    if (progress.done) {
      endMigrationTracking();
      return;
    }
    latestProgress = progress;

    if (!keepAwakeActivated) {
      keepAwakeActivated = true;
      try {
        const { activateKeepAwakeAsync } =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep-awake is needed only while a database migration runs
          require('expo-keep-awake') as typeof import('expo-keep-awake');
        void activateKeepAwakeAsync(MIGRATION_KEEP_AWAKE_TAG).catch(() => undefined);
      } catch {
        // Native module may be unavailable in non-native test environments.
      }
    }

    if (migrationVisible) {
      showMigrationState(progress);
      return;
    }

    if (migrationTimer === undefined) {
      migrationTimer = setTimeout(() => {
        void (async () => {
          if (isDisposed() || migrationEnded) return;
          if (!i18n.isInitialized) await initI18n().catch(() => undefined);
          if (isDisposed() || migrationEnded) return;
          migrationVisible = true;
          showMigrationState(latestProgress);
        })();
      }, MIGRATION_SCREEN_DELAY_MS);
    }
  };

  try {
    recordSentryBreadcrumb('startup.bootstrap');
    let prefetch: Promise<void> | undefined;
    await runtime.initialize({
      onGateReady: () => {
        endMigrationTracking();
        if (!isDisposed()) prefetch ??= prefetchLastChatAgent(queryClient, runtime.dataApi);
      },
      onMigrationProgress,
    });
    endMigrationTracking();
    finish(isDisposed() ? 'cancelled' : 'completed');

    if (isDisposed()) return;
    await (prefetch ?? prefetchLastChatAgent(queryClient, runtime.dataApi));
    if (isDisposed()) return;
    recordSentryBreadcrumb('startup.ready');
    setState({ status: 'ready' });
    onReady();
  } catch (error) {
    endMigrationTracking();
    finish('failed');
    if (!isDisposed()) {
      const normalized = toError(error);
      recordSentryBreadcrumb('startup.failed');
      logger.error('Application initialization failed', normalized, {
        operation: 'app.initialize',
      });
      reportAppFailure(normalized, {
        module: 'AppBootstrap',
        operation: 'app.initialize',
      });
      // The failure screen is translated; failures before the i18n step leave it uninitialized.
      if (!i18n.isInitialized) await initI18n().catch(() => undefined);
      if (!isDisposed()) setState({ error: normalized, retry, status: 'error' });
    }
  } finally {
    endMigrationTracking();
  }
}

export function useAppBootstrapState() {
  const state = use(AppBootstrapContext);

  if (!state) {
    throw new Error('useAppBootstrapState must be used within AppBootstrapProvider');
  }

  return state;
}

function toError(error: unknown) {
  if (error instanceof Error) {
    return error;
  }

  return new Error(String(error));
}
