import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import * as z from 'zod';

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
import { profileScopedName } from '@/shared/data/activeProfile';

import { getBrowserDriver, type BrowserDriver } from './native';
import { browserUrl, pageResult, pageScript, type BrowserAction } from './page';

const logger = loggerService.withContext('BrowserRuntime');
const profiles = z.record(z.string(), z.uuid());
const storageKey = (session: string) => profileScopedName('web-profiles.' + session);
type Scope = { sessionId: string; turnId: string; signal: AbortSignal };
type Task = {
  state: BrowserActivity;
  profile: string;
  epoch: number;
  revision?: string;
  handbackViewport?: BrowserViewport;
  busy: boolean;
  driver: BrowserDriver;
  lifetime: AbortController;
};

async function savedProfiles(session: string) {
  return profiles.parse(JSON.parse((await SecureStore.getItemAsync(storageKey(session))) ?? '{}'));
}

/** Task identity is the live turn. A durable transcript never owns a live tab or permission. */
@Injectable('BrowserRuntime')
@ServicePhase(Phase.PostReady)
@AppStatePolicy('foreground-only')
export class BrowserRuntime extends BaseService implements BrowserModule {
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

  private recordStep(task: Task, step: BrowserStep) {
    this.update(task, { step, history: [...task.state.history.slice(-19), step] });
  }

  private interrupt(task: Task, control: BrowserActivity['control']) {
    task.epoch++;
    task.revision = undefined;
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
    if (action === 'stop' || action === 'forget') {
      this.stopped.set(session, turn);
      await this.close(session);
      if (action === 'forget' && task.state.remembered) {
        await task.driver.forget(task.profile);
        const saved = await savedProfiles(session);
        delete saved[task.state.site];
        await SecureStore.setItemAsync(storageKey(session), JSON.stringify(saved));
      }
      return;
    }
    const epoch = ++task.epoch;
    task.revision = undefined;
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

  async forgetSession(session: string) {
    this.stopped.delete(session);
    await this.close(session);
    const driver = getBrowserDriver();
    if (!driver) return;
    const saved = await savedProfiles(session);
    for (const profile of Object.values(saved)) await driver.forget(profile);
    if (Object.keys(saved).length) await SecureStore.deleteItemAsync(storageKey(session));
  }

  private async close(session: string) {
    const task = this.tasks.get(session);
    if (!task) return;
    this.tasks.delete(session);
    task.lifetime.abort();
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
    if (this.stopped.get(sessionId) === turnId) throw new Error('Browser stopped by user.');
    if (AppState.currentState !== 'active') throw new Error('Browser is paused in background.');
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
          if (scope.signal.aborted) reject(new Error('Cancelled'));
          else resolve();
        };
        const unsubscribe = this.subscribe(wake);
        scope.signal.addEventListener('abort', wake, { once: true });
        wake();
      });
    }
    this.validate(scope);
    if (this.tasks.get(scope.sessionId) !== task || scope.turnId !== task.state.turnId)
      throw new Error('Browser closed.');
    const epoch = task.epoch;
    return () => {
      this.validate(scope);
      if (
        epoch !== task.epoch ||
        task.state.control !== 'agent' ||
        this.tasks.get(scope.sessionId) !== task
      ) {
        throw new Error(
          'Control changed. Outcome unknown. Read again; do not repeat the last action.',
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
    if (!task || task.state.turnId !== scope.turnId) throw new Error('Open the website first.');
    if (task.busy) throw new Error('Wait for the current browser operation.');
    task.busy = true;
    const cancel = () => this.finish(scope.sessionId, scope.turnId);
    scope.signal.addEventListener('abort', cancel, { once: true });
    try {
      const check = await this.ready(scope, task);
      check();
      this.recordStep(task, step);
      return await raceAbort(execute(task, check), task.lifetime.signal);
    } finally {
      task.busy = false;
      scope.signal.removeEventListener('abort', cancel);
    }
  }

  async open(scope: Scope, address: string, remember: boolean) {
    this.validate(scope);
    const url = browserUrl(address);
    const { sessionId, turnId } = scope;
    let task = this.tasks.get(sessionId);
    if (!task) {
      const driver = getBrowserDriver();
      if (!driver) throw new Error('Browser not installed.');
      task = {
        driver,
        lifetime: new AbortController(),
        profile: randomUUID(),
        epoch: 0,
        busy: false,
        state: {
          turnId,
          control: 'agent',
          step: 'open',
          site: url.origin,
          tabId: '',
          tabIds: [],
          remembered: remember,
          history: [],
        },
      };
      this.tasks.set(sessionId, task);
    }
    if (task.state.site !== url.origin || task.state.remembered !== remember)
      throw new Error('Keep the approved site and storage mode for this turn.');
    if (task.state.tabIds.length >= 4)
      throw new Error('Four tabs are already open. Switch to an existing tab.');
    return this.run(scope, 'open', async (current, check) => {
      const first = !current.state.tabIds.length;
      const id = randomUUID();
      try {
        if (first && remember) {
          const saved = await savedProfiles(sessionId);
          check();
          current.profile = saved[url.origin] ?? current.profile;
          await SecureStore.setItemAsync(
            storageKey(sessionId),
            JSON.stringify({ ...saved, [url.origin]: current.profile }),
          );
        }
        check();
        await current.driver.open(id, url.href, current.profile, remember);
        check();
      } catch (error) {
        await current.driver.close(id).catch(() => {});
        if (first && this.tasks.get(sessionId) === current) await this.close(sessionId);
        throw error;
      }
      this.update(current, { tabId: id, tabIds: [...current.state.tabIds, id] });
      return this.interact(scope, current, { action: 'read' }, check);
    });
  }

  async use(scope: Scope, command: BrowserAction) {
    return this.run(scope, command.action, async (task, check) => {
      if (command.action === 'switch') {
        const id = task.state.tabIds[command.tab - 1];
        if (!id) throw new Error('Unknown tab.');
        this.update(task, { tabId: id });
        return this.interact(scope, task, { action: 'read' }, check);
      }
      return this.interact(scope, task, command, check);
    });
  }

  private async interact(scope: Scope, task: Task, command: BrowserAction, check: () => void) {
    if (command.action !== 'handover') {
      const result = await this.inspect(task, command, check);
      check();
      if (result.kind !== 'manual') return result;
    }
    this.interrupt(task, 'waiting');
    // The old guard was revoked at takeover. Read under the new grant only, and
    // never reuse pre-handoff content or start a second handover for a private page.
    const afterHandback = await this.ready(scope, task);
    afterHandback();
    this.recordStep(task, 'read');
    const page = await this.inspect(task, { action: 'read' }, afterHandback, task.handbackViewport);
    afterHandback();
    if (page.kind !== 'page') throw new Error('No shareable page after handback.');
    this.recordStep(task, 'answering');
    return { ...page, handover: 'completed' as const };
  }

  private async inspect(
    task: Task,
    command: BrowserAction,
    check: () => void,
    viewport?: BrowserViewport,
  ) {
    const { site, tabId, tabIds } = task.state;
    if ('revision' in command && task.revision !== command.revision)
      throw new Error('Stale reference. Read again.');
    task.revision = undefined;
    const revision = randomUUID();
    const script = pageScript(site, command, revision, viewport);
    const deadline = Date.now() + 12000;
    for (;;) {
      check();
      const raw = await task.driver.evaluate(tabId, script);
      check();
      if (raw !== '{"loading":true}') {
        const result = pageResult.parse(JSON.parse(raw));
        if (result.kind === 'page' && result.revision === revision) task.revision = revision;
        return { ...result, tab: tabIds.indexOf(tabId) + 1, tabs: tabIds.length };
      }
      if (Date.now() >= deadline || command.action !== 'read')
        throw new Error('Page loading. Read again.');
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  async capture(scope: Scope) {
    return this.run(scope, 'capture', async (task, check) => {
      const page = await this.inspect(task, { action: 'read' }, check);
      if (page.kind !== 'page') throw new Error('Capture blocked. Check page manually.');
      check();
      const image = await task.driver.capture(task.state.tabId);
      check();
      if (!image) throw new Error('Capture unavailable.');
      return image;
    });
  }
}
