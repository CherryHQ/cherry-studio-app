import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';

import {
  AppStatePolicy,
  BaseService,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { raceAbort } from '@/backend/utils/raceAbort';
import type {
  BrowserActivity,
  BrowserModule,
  BrowserStep,
  BrowserViewport,
} from '@/shared/contracts/browser';
import { getActiveProfile } from '@/shared/data/activeProfile';

import { getBrowserDriver, type BrowserDriver } from '../../../../modules/agent-browser';
import {
  BrowserRuntimeError,
  classifyNativeBrowserOpenError,
  isNativeIsolationUnsupportedError,
  type BrowserErrorCode,
  type BrowserErrorSourceCode,
} from './errors';
import { browserUrl, pageResult, pageScript, type BrowserAction, type BrowserPage } from './page';
import {
  observePage,
  PAGE_SETTLE_MS,
  type BlockedPage,
  type ObservedPage,
} from './pageObservation';

const loadTimeout = 12_000;
const temporaryUnavailable = new Set(['covered', 'disabled', 'moving', 'hidden']);

type View = { page: BrowserPage; full: boolean; viewport?: BrowserViewport };
type PageRead = ObservedPage & { tab: number; tabs: number };

const logger = loggerService.withContext('BrowserRuntime');
// Native stores require a UUID. Enterprise profiles already have one. Reserve a stable
// identifier for the local profile without creating a second registry.
function browserProfile() {
  const { id } = getActiveProfile();
  return id === 'local' ? 'f902a89b-9727-42d0-9fb7-16cedb00b1fe' : id;
}

type Scope = { sessionId: string; turnId: string; signal: AbortSignal };
type Task = {
  state: BrowserActivity;
  sharedSites: Set<string>;
  tabSites: Map<string, string>;
  epoch: number;
  view?: View;
  handbackViewport?: BrowserViewport;
  busy: boolean;
  driver: BrowserDriver;
  lifetime: AbortController;
};

/** Task identity is the live turn. A durable transcript never owns a live tab or permission. */
@Injectable('BrowserRuntime')
@ServicePhase(Phase.PostReady)
@AppStatePolicy('foreground-only')
export class BrowserRuntime extends BaseService implements BrowserModule {
  private clearing = false;
  private readonly tasks = new Map<string, Task>();
  private readonly stopped = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  protected override onInit() {
    this.registerAppStateListener((state) => {
      if (state === 'active') return;
      for (const task of this.tasks.values()) {
        if (task.state.control === 'agent') this.interrupt(task, 'paused');
      }
    });
  }

  protected override async onStop() {
    await Promise.all([...this.tasks.keys()].map((key) => this.close(key)));
    this.listeners.clear();
    this.stopped.clear();
  }

  isAvailable() {
    return !!getBrowserDriver();
  }
  activity(sessionId: string) {
    return this.tasks.get(sessionId)?.state ?? null;
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  private update(task: Task, patch: Partial<BrowserActivity>) {
    task.state = { ...task.state, ...patch };
    this.notify();
  }

  private interrupt(task: Task, control: BrowserActivity['control']) {
    task.epoch++;
    task.view = undefined;
    this.update(task, { control });
  }

  async control(
    session: string,
    turn: string,
    action: Parameters<BrowserModule['control']>[2],
    viewport?: BrowserViewport,
  ) {
    const task = this.tasks.get(session);
    if (!task || task.state.turnId !== turn) return;
    if (action === 'stop') {
      this.stopped.set(session, turn);
      await this.close(
        session,
        new BrowserRuntimeError('browser_stopped', 'Browser stopped by user.', {
          retryable: false,
          sourceCode: 'stopped_by_user',
        }),
      );
      return;
    }
    const epoch = ++task.epoch;
    task.view = undefined;
    const control = action === 'take' ? 'user' : action === 'pause' ? 'paused' : 'agent';
    // Revoke agent access synchronously. Only a successful native handback unlocks reads.
    if (control !== 'agent') this.update(task, { control });
    await task.driver.manual(task.state.tabId, control === 'user');
    if (epoch === task.epoch && control === 'agent' && AppState.currentState === 'active') {
      task.handbackViewport = viewport;
      this.update(task, { control });
    }
  }

  finish(session: string, turn: string) {
    if (this.stopped.get(session) === turn) this.stopped.delete(session);
    if (this.tasks.get(session)?.state.turnId === turn) void this.close(session);
  }

  async closeSession(session: string) {
    this.stopped.delete(session);
    await this.close(session);
  }

  async clearData() {
    if (this.tasks.size || this.clearing) return 'busy' as const;
    const driver = getBrowserDriver();
    if (!driver) {
      throw new BrowserRuntimeError('browser_unavailable', 'Browser not installed.', {
        retryable: false,
        sourceCode: 'native_module_missing',
      });
    }
    this.clearing = true;
    try {
      await driver.clearData(browserProfile());
      return 'cleared' as const;
    } catch (error) {
      if (isNativeIsolationUnsupportedError(error)) return 'unavailable' as const;
      throw error;
    } finally {
      this.clearing = false;
    }
  }

  private async close(session: string, reason?: unknown) {
    const task = this.tasks.get(session);
    if (!task) return;
    this.tasks.delete(session);
    task.lifetime.abort(reason);
    this.interrupt(task, 'paused');
    await Promise.all(
      task.state.tabIds.map((id) =>
        task.driver.close(id).catch(() => {
          logger.warn('Browser page cleanup failed');
        }),
      ),
    );
  }

  private validate({ sessionId, turnId, signal }: Scope) {
    signal.throwIfAborted();
    if (this.stopped.get(sessionId) === turnId) {
      throw new BrowserRuntimeError('browser_stopped', 'Browser stopped by user.', {
        retryable: false,
        sourceCode: 'stopped_by_user',
      });
    }
    if (AppState.currentState !== 'active') {
      throw new BrowserRuntimeError('browser_backgrounded', 'Browser is paused in background.', {
        retryable: true,
        sourceCode: 'app_backgrounded',
      });
    }
  }

  private async ready(scope: Scope, task: Task) {
    if (task.state.control !== 'agent') {
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          if (
            this.tasks.get(scope.sessionId) === task &&
            task.state.control !== 'agent' &&
            !scope.signal.aborted
          )
            return;
          unsubscribe();
          scope.signal.removeEventListener('abort', wake);
          if (scope.signal.aborted) {
            reject(
              new BrowserRuntimeError('browser_interrupted', 'Cancelled', {
                retryable: false,
                sourceCode: 'interrupted',
              }),
            );
          } else resolve();
        };
        const unsubscribe = this.subscribe(wake);
        scope.signal.addEventListener('abort', wake, { once: true });
        wake();
      });
    }
    this.validate(scope);
    if (this.tasks.get(scope.sessionId) !== task || scope.turnId !== task.state.turnId) {
      throw new BrowserRuntimeError('browser_unavailable', 'Browser closed.', {
        retryable: false,
        sourceCode: 'browser_closed',
      });
    }
    const epoch = task.epoch;
    return () => {
      this.validate(scope);
      if (
        epoch !== task.epoch ||
        task.state.control !== 'agent' ||
        this.tasks.get(scope.sessionId) !== task
      ) {
        throw new BrowserRuntimeError(
          'browser_interrupted',
          'Control changed. Outcome unknown. Read again; do not repeat the last action.',
          { retryable: true, sourceCode: 'control_changed' },
        );
      }
    };
  }

  private async run<T>(
    scope: Scope,
    step: BrowserStep,
    execute: (task: Task, check: () => void) => Promise<T>,
  ) {
    const task = this.tasks.get(scope.sessionId);
    if (!task || task.state.turnId !== scope.turnId) {
      throw new BrowserRuntimeError('browser_unavailable', 'Open the website first.', {
        retryable: false,
        sourceCode: 'no_active_browser',
      });
    }
    if (task.busy) {
      throw new BrowserRuntimeError(
        'browser_access_blocked',
        'Wait for the current browser operation.',
        { retryable: true, sourceCode: 'busy' },
      );
    }
    task.busy = true;
    const cancel = () => this.finish(scope.sessionId, scope.turnId);
    scope.signal.addEventListener('abort', cancel, { once: true });
    try {
      const check = await this.ready(scope, task);
      check();
      this.update(task, { step });
      return await raceAbort(execute(task, check), task.lifetime.signal);
    } finally {
      task.busy = false;
      scope.signal.removeEventListener('abort', cancel);
    }
  }

  private resolveOpen(
    sessionId: string,
    turnId: string,
    address: string,
  ):
    | { url: URL; task: Task | undefined }
    | {
        block: string;
        code: BrowserErrorCode;
        sourceCode: BrowserErrorSourceCode;
        retryable: boolean;
      } {
    if (this.clearing) {
      return {
        block: 'Clearing browser data.',
        code: 'browser_access_blocked',
        sourceCode: 'clearing_data',
        retryable: true,
      };
    }
    if (this.stopped.get(sessionId) === turnId) {
      return {
        block: 'Browser stopped by user. Do not reopen.',
        code: 'browser_stopped',
        sourceCode: 'stopped_by_user',
        retryable: false,
      };
    }
    const url = browserUrl(address);
    if (!url) {
      return {
        block: 'Use a public HTTPS website without embedded credentials.',
        code: 'browser_access_blocked',
        sourceCode: 'invalid_url',
        retryable: false,
      };
    }
    const task = this.tasks.get(sessionId);
    if (task) {
      if (task.state.turnId !== turnId) {
        return {
          block: 'Another turn owns the browser.',
          code: 'browser_access_blocked',
          sourceCode: 'turn_mismatch',
          retryable: false,
        };
      }
      if (task.state.tabIds.length >= 4) {
        return {
          block: 'Four tabs are already open. Switch to an existing tab.',
          code: 'browser_access_blocked',
          sourceCode: 'tab_limit_reached',
          retryable: false,
        };
      }
      if (task.busy || task.state.control !== 'agent') {
        return {
          block: 'Wait for the current browser operation or user handback.',
          code: 'browser_access_blocked',
          sourceCode: 'busy',
          retryable: true,
        };
      }
    }
    return { url, task };
  }

  checkOpenAccess(sessionId: string, turnId: string, address: string) {
    const result = this.resolveOpen(sessionId, turnId, address);
    if ('block' in result) return { block: result.block };
    // Each origin requires its own approval until a tab at that origin has returned a shareable page.
    return result.task?.sharedSites.has(result.url.origin) ? ('granted' as const) : undefined;
  }

  async open(scope: Scope, address: string, purpose?: string) {
    this.validate(scope);
    const { sessionId, turnId } = scope;
    const result = this.resolveOpen(sessionId, turnId, address);
    if ('block' in result) {
      throw new BrowserRuntimeError(result.code, result.block, {
        retryable: result.retryable,
        sourceCode: result.sourceCode,
      });
    }
    const { url } = result;
    let task = result.task;
    if (!task) {
      const driver = getBrowserDriver();
      if (!driver) {
        throw new BrowserRuntimeError('browser_unavailable', 'Browser not installed.', {
          retryable: false,
          sourceCode: 'native_module_missing',
        });
      }
      task = {
        driver,
        sharedSites: new Set(),
        tabSites: new Map(),
        lifetime: new AbortController(),
        epoch: 0,
        busy: false,
        state: {
          turnId,
          purpose,
          control: 'agent',
          step: 'open',
          site: url.origin,
          tabId: '',
          tabIds: [],
        },
      };
      this.tasks.set(sessionId, task);
    }
    return this.run(scope, 'open', async (current, check) => {
      const first = !current.state.tabIds.length;
      const id = randomUUID();
      try {
        check();
        await current.driver.open(id, url.href, browserProfile());
        check();
      } catch (error) {
        await current.driver.close(id).catch(() => {});
        if (scope.signal.aborted || current.lifetime.signal.aborted) {
          if (first && this.tasks.get(sessionId) === current) await this.close(sessionId);
          throw error;
        }
        const normalized = classifyNativeBrowserOpenError(error);
        logger.warn('Browser open failed', { operation: 'browser.open', error: normalized });
        if (first && this.tasks.get(sessionId) === current) {
          await this.close(sessionId, normalized);
        }
        throw normalized;
      }
      current.view = undefined;
      current.tabSites.set(id, url.origin);
      this.update(current, {
        site: url.origin,
        tabId: id,
        tabIds: [...current.state.tabIds, id],
      });
      return this.interact(scope, current, { action: 'read' }, check);
    });
  }

  async use(scope: Scope, command: BrowserAction) {
    return this.run(scope, command.action, async (task, check) => {
      if (command.action === 'switch') {
        const id = task.state.tabIds[command.tab - 1];
        const site = id ? task.tabSites.get(id) : undefined;
        if (!id || !site) {
          throw new BrowserRuntimeError('browser_access_blocked', 'Unknown tab.', {
            retryable: false,
            sourceCode: 'unknown_tab',
          });
        }
        task.view = undefined;
        this.update(task, { tabId: id, site });
        return this.interact(scope, task, { action: 'read' }, check);
      }
      return this.interact(scope, task, command, check);
    });
  }

  private async interact(scope: Scope, task: Task, command: BrowserAction, check: () => void) {
    let login = command.action === 'handover' && command.reason === 'login';
    if (command.action !== 'handover') {
      const result = await this.inspect(task, command, check);
      check();
      login = result.kind === 'login';
      if (!login && result.kind !== 'manual') return result;
    }
    // A sign-in can have multiple steps. Every additional read requires another explicit
    // handback. Never reuse the previous page or infer that authentication succeeded.
    for (;;) {
      if (login) this.update(task, { step: 'login' });
      this.interrupt(task, 'waiting');
      const afterHandback = await this.ready(scope, task);
      afterHandback();
      this.update(task, { step: 'read' });
      const page = await this.inspect(
        task,
        { action: 'read' },
        afterHandback,
        task.handbackViewport,
      );
      afterHandback();
      if (page.kind === 'login') {
        login = true;
        continue;
      }
      if (page.kind !== 'page') {
        throw new BrowserRuntimeError('browser_interrupted', 'No shareable page after handback.', {
          retryable: true,
          sourceCode: 'no_shareable_page',
        });
      }
      this.update(task, { step: login ? 'read' : 'answering' });
      return { ...page, handover: login ? ('login' as const) : ('completed' as const) };
    }
  }

  /** Keep the operation lock through target checks, a single dispatch and observation. */
  private async inspect(
    task: Task,
    command: BrowserAction,
    check: () => void,
    viewport?: BrowserViewport,
  ): Promise<PageRead | BlockedPage> {
    const previous = task.view;
    const targeted = 'ref' in command && command.ref !== undefined;
    if (targeted) {
      if (!previous || previous.page.revision !== command.revision) return { kind: 'stale' };
      const element = previous.page.elements.find(({ ref }) => ref === command.ref);
      if (!element) return { kind: 'stale' };
      if (!element.actions.includes(command.action)) {
        const reason =
          element.reason === 'cross_origin' && command.action !== 'click'
            ? 'unsupported'
            : (element.reason ?? 'unsupported');
        return {
          kind: 'unavailable',
          reason,
          actions: element.actions,
        };
      }
    }
    const scoped =
      command.action === 'find' ||
      command.action === 'wait' ||
      (command.action === 'read' && targeted);
    if (scoped) viewport ??= previous?.viewport;
    task.view = undefined;
    const full = !scoped && !viewport;
    const before = full && previous?.full ? previous.page : undefined;
    const { site, tabId, tabIds } = task.state;
    const deadline = Date.now() + loadTimeout;
    const evaluate = async (action: BrowserAction) => {
      const revision = randomUUID();
      const script = pageScript(site, action, revision, viewport);
      const targetDeadline = Date.now() + PAGE_SETTLE_MS;
      for (;;) {
        check();
        const raw = await task.driver.evaluate(tabId, script);
        check();
        if (raw !== '{"loading":true}') {
          const result = pageResult.parse(JSON.parse(raw));
          if (result.kind === 'page' && result.revision !== revision)
            return { kind: 'stale' } as const;
          // Only the original, offered target can be temporarily unavailable.
          // A dispatch, navigation, lost response or control change is never retried.
          if (
            result.kind === 'unavailable' &&
            temporaryUnavailable.has(result.reason) &&
            targeted &&
            action === command &&
            Date.now() < targetDeadline
          ) {
            await new Promise((resolve) =>
              setTimeout(resolve, result.reason === 'moving' ? 40 : 120),
            );
            continue;
          }
          return result;
        }
        if (Date.now() >= deadline || !['read', 'find', 'wait'].includes(action.action)) {
          throw new BrowserRuntimeError('browser_interrupted', 'Page loading. Read again.', {
            retryable: true,
            sourceCode: 'load_timeout',
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    };

    const initial = await evaluate(command);
    check();
    const read = command.action === 'wait' ? command : { action: 'read' as const };
    const result = await observePage(command, initial, before, () => evaluate(read), deadline);
    check();
    if (result.kind !== 'page') return result;
    task.sharedSites.add(site);
    task.view = { page: result, full, viewport };
    return { ...result, tab: tabIds.indexOf(tabId) + 1, tabs: tabIds.length };
  }

  async capture(scope: Scope) {
    return this.run(scope, 'capture', async (task, check) => {
      const page = await this.inspect(task, { action: 'read' }, check);
      check();
      // The private preflight snapshot was never offered to the model.
      task.view = undefined;
      if (page.kind !== 'page') {
        throw new BrowserRuntimeError(
          'browser_access_blocked',
          'Capture blocked. Check page manually.',
          { retryable: false, sourceCode: 'capture_blocked' },
        );
      }
      const image = await task.driver.capture(task.state.tabId);
      check();
      if (!image) {
        throw new BrowserRuntimeError('browser_unavailable', 'Capture unavailable.', {
          retryable: true,
          sourceCode: 'capture_unavailable',
        });
      }
      return image;
    });
  }
}
