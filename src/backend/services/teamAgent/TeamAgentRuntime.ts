import { v4 as uuid } from 'uuid';

import { Emitter } from '@/backend/core/lifecycle/event';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  TeamAgentError,
  teamAgentDraftKey,
  teamDraftKey,
  type TeamAgentModule,
  type TeamConversation,
  type TeamConversationState,
  type TeamDirectoryState,
  type TeamMessage,
  type TeamSessionRef,
  type TeamSessionStatus,
  type TeamSubmission,
  type TeamChatView,
} from '@/shared/contracts/teamAgent';
import { deepEqual } from '@/shared/utils/deepEqual';

import type { TeamAgentAdapter, TeamAgentConnection } from './teamAgentAdapter';

const EMPTY: TeamDirectoryState = { context: null, phase: 'disabled', agents: [] };
const sessionKey = (target: TeamSessionRef) => JSON.stringify([target.agentId, target.sessionId]);
const failure = (error: unknown) =>
  error instanceof TeamAgentError ? error.code : ('offline' as const);
type PendingSubmissionState = {
  submission: TeamSubmission;
  baselineIds: ReadonlySet<string>;
  baselineTailId?: string;
  submitted: boolean;
};
type Entry = {
  target: TeamSessionRef;
  connection: TeamAgentConnection;
  state: TeamConversationState;
  changes: Emitter<void>;
  users: number;
  active: number;
  everActivated: boolean;
  revision: number;
  lifetime: AbortController;
  stream?: AbortController;
  readController?: AbortController;
  reading?: Promise<void>;
  loadingOlder?: Promise<void>;
  pending?: PendingSubmissionState;
  skipNextInitialRead?: boolean;
};

function messageText(message: TeamMessage): string {
  return message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim();
}

function hasSubmittedUserMessage(
  messages: readonly TeamMessage[],
  pending: PendingSubmissionState,
): boolean {
  if (
    messages.some(
      (message) => message.role === 'user' && message.requestId === pending.submission.requestId,
    )
  ) {
    return true;
  }
  const expected = pending.submission.input.trim();
  const tailIndex = pending.baselineTailId
    ? messages.findLastIndex((message) => message.id === pending.baselineTailId)
    : -1;
  const candidates = tailIndex >= 0 ? messages.slice(tailIndex + 1) : messages;
  return candidates.some(
    (message) =>
      message.role === 'user' &&
      message.requestId === undefined &&
      !pending.baselineIds.has(message.id) &&
      messageText(message) === expected,
  );
}

function draftAgentId(key: string): string | undefined {
  try {
    const value: unknown = JSON.parse(key);
    if (!Array.isArray(value)) return undefined;
    if (value.length === 3 && value[1] === 'agent' && typeof value[2] === 'string') return value[2];
    if (value.length === 2 && typeof value[1] === 'string') {
      const session: unknown = JSON.parse(value[1]);
      if (Array.isArray(session) && session.length === 2 && typeof session[0] === 'string') {
        return session[0];
      }
    }
  } catch {
    // Non-agent/session context keys do not encode an agent id.
  }
  return undefined;
}

export function stripRestoredTeamDraft(current: string, input: string): string {
  const expected = input.trim();
  if (!expected) return current;
  if (current.trim() === expected) return '';
  if (current.startsWith(`${input}\n`)) return current.slice(input.length + 1);
  if (current.startsWith(`${expected}\n`)) return current.slice(expected.length + 1);
  const newline = current.indexOf('\n');
  if (newline >= 0 && current.slice(0, newline).trim() === expected) {
    return current.slice(newline + 1);
  }
  return current;
}

const FRESH_SESSION_VIEW: TeamChatView = {
  messages: [],
  run: null,
  pending: [],
  canSend: true,
  canStop: false,
  canRespond: false,
};

function sessionStatus(view?: TeamChatView | null): TeamSessionStatus | undefined {
  if (view?.run?.state === 'failed') return 'failed';
  if (view?.run?.state !== 'running') return undefined;
  const pending = view.pending[0];
  return pending
    ? pending.kind === 'approval'
      ? 'awaiting-approval'
      : 'awaiting-input'
    : 'running';
}

/** Observes remote execution; it never executes a model/tool or writes local conversation data. */
export class TeamAgentRuntime implements TeamAgentModule {
  private state: TeamDirectoryState = EMPTY;
  private readonly changes = new Emitter<void>();
  private readonly sessionChanges = new Emitter<string | undefined>();
  private readonly entries = new Map<string, Entry>();
  private readonly freshSessions = new Set<string>();
  private readonly sessionStatusListeners = new Map<string, Set<() => void>>();
  private readonly drafts = new Map<string, string>();
  private readonly draftVersions = new Map<string, number>();
  private readonly draftListeners = new Map<string, Set<() => void>>();
  private readonly deletedDraftKeys = new Set<string>();
  private readonly portraits = new Map<string, { key: string; uri: string }>();
  private readonly portraitInFlight = new Map<
    string,
    { key: string; promise: Promise<string | undefined> }
  >();
  private readonly sessionSlots = createConcurrencySlots(4);
  private readonly portraitSlots = createConcurrencySlots(2);
  private connection: TeamAgentConnection | null = null;
  private lifetime = new AbortController();
  private loading?: Promise<void>;
  private disposed = false;
  private readonly unsubscribers: (() => void)[];

  constructor(private readonly adapters: readonly TeamAgentAdapter[]) {
    this.unsubscribers = adapters.map((adapter) => adapter.subscribe(() => this.selectContext()));
    this.selectContext();
  }
  readonly getState = () => this.state;
  readonly subscribe = (listener: () => void) => {
    const subscription = this.changes.event(listener);
    return () => subscription.dispose();
  };
  readonly subscribeSessions = (listener: (agentId?: string) => void) => {
    const subscription = this.sessionChanges.event(listener);
    return () => subscription.dispose();
  };
  readonly getSessionStatus = (target: TeamSessionRef) =>
    sessionStatus(this.entries.get(sessionKey(target))?.state.view);
  readonly subscribeSessionStatus = (target: TeamSessionRef, listener: () => void) => {
    const key = sessionKey(target);
    const listeners = this.sessionStatusListeners.get(key) ?? new Set();
    listeners.add(listener);
    this.sessionStatusListeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && this.sessionStatusListeners.get(key) === listeners)
        this.sessionStatusListeners.delete(key);
    };
  };
  private notifySessionStatus(key: string) {
    for (const listener of this.sessionStatusListeners.get(key) ?? []) listener();
  }
  private selectContext() {
    if (this.disposed) return;
    const connection = this.adapters.map((adapter) => adapter.current()).find(Boolean) ?? null;
    if (connection?.context.key === this.connection?.context.key) return;
    this.lifetime.abort();
    for (const entry of this.entries.values()) this.retireEntry(entry);
    this.freshSessions.clear();
    this.clearAllDrafts();
    this.deletedDraftKeys.clear();
    this.portraits.clear();
    this.portraitInFlight.clear();
    this.loading = undefined;
    this.lifetime = new AbortController();
    this.connection = connection;
    this.state = connection ? { context: connection.context, phase: 'loading', agents: [] } : EMPTY;
    this.changes.fire();
  }
  private current(connection = this.connection) {
    this.selectContext();
    if (!connection || connection !== this.connection || this.lifetime.signal.aborted)
      throw new TeamAgentError('retired');
    return connection;
  }
  readonly refresh = (): Promise<void> => {
    this.selectContext();
    const connection = this.connection;
    if (!connection) return Promise.resolve();
    if (!this.loading) {
      const signal = this.lifetime.signal;
      const attempt = connection
        .listAgents(signal)
        .then(
          (agents) => {
            this.current(connection);
            const portraitKeys = new Map(agents.map((agent) => [agent.id, agent.portraitKey]));
            const withdrawn = new Set(
              this.state.agents.map((agent) => agent.id).filter((id) => !portraitKeys.has(id)),
            );
            if (withdrawn.size) this.clearAgentDrafts(connection.context.key, withdrawn);
            for (const entry of this.entries.values()) {
              if (!portraitKeys.has(entry.target.agentId)) this.retireEntry(entry, 'not-visible');
            }
            for (const key of this.freshSessions) {
              const [agentId] = JSON.parse(key) as [string, string];
              if (!portraitKeys.has(agentId)) this.freshSessions.delete(key);
            }
            for (const [id, { key }] of this.portraits)
              if (portraitKeys.get(id) !== key) this.portraits.delete(id);
            for (const [id, { key }] of this.portraitInFlight)
              if (portraitKeys.get(id) !== key) this.portraitInFlight.delete(id);
            this.state = {
              context: connection.context,
              phase: 'ready',
              agents: agents.map((agent) => {
                const uri = this.portraits.get(agent.id)?.uri;
                return uri ? { ...agent, avatarUri: uri } : agent;
              }),
            };
            this.changes.fire();
            for (const { id, portraitKey } of agents) {
              if (typeof portraitKey === 'string' && !this.portraits.has(id))
                void this.loadPortrait(connection, id, portraitKey, signal).catch(() => {});
            }
          },
          (error: unknown) => {
            if (!signal.aborted) {
              const code = failure(error);
              if (code === 'not-visible') {
                for (const entry of this.entries.values()) this.retireEntry(entry, code);
                this.freshSessions.clear();
                this.clearAllDrafts();
                this.deletedDraftKeys.clear();
                this.portraits.clear();
                this.portraitInFlight.clear();
              }
              this.state = {
                ...this.state,
                phase: 'error',
                failure: code,
                ...(code === 'not-visible' && this.state.agents.length ? { agents: [] } : {}),
              };
              this.changes.fire();
            }
            throw error;
          },
        )
        .finally(() => {
          if (this.loading === attempt) this.loading = undefined;
        });
      this.loading = attempt;
    }
    return this.loading;
  };
  readonly listSessions = async (agentId: string, signal: AbortSignal) => {
    const connection = this.current();
    const linked = linkAbortSignals([signal, this.lifetime.signal]);
    let release: (() => void) | undefined;
    try {
      release = await this.sessionSlots.acquire(linked.signal);
      const sessions = await connection.listSessions(agentId, linked.signal);
      this.current(connection);
      linked.signal.throwIfAborted();
      return sessions;
    } finally {
      release?.();
      linked.dispose();
    }
  };
  readonly createSession = async (agentId: string) => {
    const connection = this.current();
    if (!this.state.agents.find((agent) => agent.id === agentId)?.canCreateSession)
      throw new TeamAgentError('unavailable');
    const session = await connection.createSession(agentId, this.lifetime.signal);
    this.current(connection);
    if (session.canSendInitial) this.freshSessions.add(sessionKey(session));
    this.sessionChanges.fire(agentId);
    return session;
  };
  readonly deleteSession = async (target: TeamSessionRef) => {
    const connection = this.current();
    const sessions = await this.listSessions(target.agentId, this.lifetime.signal);
    if (!sessions.find((session) => session.sessionId === target.sessionId)?.canDelete)
      throw new TeamAgentError('unsupported');
    await connection.deleteSession(target, this.lifetime.signal);
    this.current(connection);
    this.freshSessions.delete(sessionKey(target));
    const deletedKey = teamDraftKey(connection.context.key, target);
    this.deletedDraftKeys.add(deletedKey);
    this.setDraftEntry(deletedKey, '');
    const entry = this.entries.get(sessionKey(target));
    if (entry) this.retireEntry(entry);
    this.sessionChanges.fire(target.agentId);
  };
  readonly readDetail = async (agentId: string, signal: AbortSignal) => {
    const connection = this.current();
    const linked = linkAbortSignals([signal, this.lifetime.signal]);
    try {
      const detail = await connection.readDetail(agentId, linked.signal);
      this.current(connection);
      linked.signal.throwIfAborted();
      return detail;
    } finally {
      linked.dispose();
    }
  };
  readonly readPortrait = async (agentId: string, signal: AbortSignal) => {
    const connection = this.current();
    signal.throwIfAborted();
    const portraitKey = this.state.agents.find((agent) => agent.id === agentId)?.portraitKey;
    if (portraitKey === null || this.state.failure === 'not-visible') return undefined;
    const lifetime = this.lifetime.signal;
    if (portraitKey !== undefined) {
      const portrait = this.portraits.get(agentId);
      if (portrait?.key === portraitKey) return portrait.uri;
      return raceAbort(this.loadPortrait(connection, agentId, portraitKey, lifetime), signal);
    }
    const linked = linkAbortSignals([signal, lifetime]);
    try {
      const portrait = await connection.readPortrait(agentId, linked.signal);
      this.current(connection);
      linked.signal.throwIfAborted();
      return portrait;
    } finally {
      linked.dispose();
    }
  };
  private loadPortrait(
    connection: TeamAgentConnection,
    id: string,
    key: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const pending = this.portraitInFlight.get(id);
    if (pending?.key === key) return pending.promise;
    const promise: Promise<string | undefined> = this.portraitSlots
      .acquire(signal)
      .then(async (release) => {
        try {
          if (this.portraitInFlight.get(id)?.promise !== promise) return undefined;
          const uri = await connection.readPortrait(id, signal);
          this.current(connection);
          signal.throwIfAborted();
          if (this.portraitInFlight.get(id)?.promise !== promise) return undefined;
          if (uri) {
            this.portraits.set(id, { key, uri });
            this.state = {
              ...this.state,
              agents: this.state.agents.map((agent) =>
                agent.id === id && agent.portraitKey === key ? { ...agent, avatarUri: uri } : agent,
              ),
            };
            this.changes.fire();
          }
          return uri;
        } finally {
          release();
        }
      })
      .finally(() => {
        if (this.portraitInFlight.get(id)?.promise === promise) this.portraitInFlight.delete(id);
      });
    this.portraitInFlight.set(id, { key, promise });
    return promise;
  }
  readonly readDraft = (key: string) => (this.ownsDraft(key) ? (this.drafts.get(key) ?? '') : '');
  readonly writeDraft = (key: string, text: string) => {
    if (!this.ownsDraft(key)) return;
    this.setDraftEntry(key, text);
  };
  readonly subscribeDraft = (key: string, listener: () => void) => {
    const listeners = this.draftListeners.get(key) ?? new Set();
    listeners.add(listener);
    this.draftListeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && this.draftListeners.get(key) === listeners) {
        this.draftListeners.delete(key);
      }
    };
  };
  private setDraftEntry(key: string, text: string) {
    const previous = this.drafts.get(key) ?? '';
    if (previous === text) return;
    if (text) this.drafts.set(key, text);
    else this.drafts.delete(key);
    this.draftVersions.set(key, (this.draftVersions.get(key) ?? 0) + 1);
    for (const listener of this.draftListeners.get(key) ?? []) listener();
  }
  private clearAllDrafts() {
    const keys = new Set([...this.drafts.keys(), ...this.draftListeners.keys()]);
    this.drafts.clear();
    this.draftVersions.clear();
    for (const key of keys) {
      for (const listener of this.draftListeners.get(key) ?? []) listener();
    }
  }
  private ownsDraft(key: string) {
    try {
      const value: unknown = JSON.parse(key);
      if (!this.state.context || !Array.isArray(value) || value[0] !== this.state.context.key)
        return false;
      if (this.deletedDraftKeys.has(key)) return false;
      if (this.state.phase === 'ready' || this.state.failure === 'not-visible') {
        const agentId = draftAgentId(key);
        if (agentId && !this.state.agents.some((agent) => agent.id === agentId)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  private clearAgentDrafts(contextKey: string, agentIds: ReadonlySet<string>) {
    for (const id of agentIds) this.setDraftEntry(teamAgentDraftKey(contextKey, id), '');
    for (const key of [...this.drafts.keys()]) {
      const agentId = draftAgentId(key);
      if (agentId && agentIds.has(agentId)) this.setDraftEntry(key, '');
    }
  }
  private assertEntry(entry: Entry) {
    this.current(entry.connection);
    entry.lifetime.signal.throwIfAborted();
  }
  private publish(entry: Entry, patch: Partial<TeamConversationState>) {
    this.assertEntry(entry);
    const previous = sessionStatus(entry.state.view);
    entry.state = { ...entry.state, ...patch };
    entry.changes.fire();
    if (previous !== sessionStatus(entry.state.view))
      this.notifySessionStatus(sessionKey(entry.target));
  }
  private installView(entry: Entry, view: TeamChatView, options?: { fromHistoryPage?: boolean }) {
    const previous = new Map(entry.state.view?.messages.map((message) => [message.id, message]));
    const messages = view.messages.map((message) => {
      const old = previous.get(message.id);
      if (!old) return message;
      return old === message || deepEqual(old, message) ? old : message;
    });
    if (options?.fromHistoryPage) {
      this.publish(entry, {
        phase: 'current',
        failure: undefined,
        view: { ...view, messages },
      });
      return;
    }
    const unknown = entry.state.unknown;
    const accepted =
      unknown &&
      view.run?.id === unknown.requestId &&
      !['missing', 'unknown', 'busy'].includes(view.run.state)
        ? unknown
        : undefined;
    if (accepted) this.clearRecoveredUnknownDraft(entry, accepted.input);
    const pending = entry.pending;
    const clearPending =
      pending !== undefined &&
      (hasSubmittedUserMessage(view.messages, pending) ||
        (pending.submitted && view.run?.state !== 'running'));
    if (clearPending) entry.pending = undefined;
    this.publish(entry, {
      phase: 'current',
      failure: undefined,
      view: { ...view, messages },
      ...(clearPending ? { pendingSubmission: undefined } : {}),
      ...(accepted ? { unknown: undefined, accepted } : {}),
    });
    entry.revision++;
  }
  private clearAcceptedDraft(entry: Entry, input: string) {
    const key = teamDraftKey(entry.connection.context.key, entry.target);
    if (this.drafts.get(key)?.trim() === input.trim()) this.setDraftEntry(key, '');
  }
  private clearRecoveredUnknownDraft(entry: Entry, input: string) {
    const key = teamDraftKey(entry.connection.context.key, entry.target);
    const current = this.drafts.get(key);
    if (!current) return;
    const stripped = stripRestoredTeamDraft(current, input);
    if (stripped !== current) this.setDraftEntry(key, stripped);
  }
  private releaseEntry(entry: Entry) {
    if (entry.users || entry.state.submitting || entry.state.unknown) return;
    this.retireEntry(entry);
  }
  private stopStream(entry: Entry) {
    entry.stream?.abort();
    entry.stream = undefined;
  }
  private retireEntry(entry: Entry, failure?: TeamAgentError['code']) {
    const key = sessionKey(entry.target);
    if (this.entries.get(key) !== entry) return;
    this.entries.delete(key);
    this.freshSessions.delete(key);
    entry.pending = undefined;
    entry.skipNextInitialRead = false;
    entry.readController?.abort();
    entry.readController = undefined;
    this.stopStream(entry);
    entry.lifetime.abort();
    entry.connection.releaseSession?.(entry.target);
    const previous = sessionStatus(entry.state.view);
    entry.state = failure
      ? { phase: 'error', failure, view: null, submitting: false, loadingOlder: false }
      : { phase: 'retired', view: null, submitting: false, loadingOlder: false };
    entry.changes.fire();
    if (previous) this.notifySessionStatus(key);
  }
  private read(entry: Entry, markFreshIfInactive = false): Promise<void> {
    this.assertEntry(entry);
    entry.skipNextInitialRead = false;
    if (!entry.reading) {
      const revision = entry.revision;
      const readController = new AbortController();
      entry.readController = readController;
      const linked = linkAbortSignals([readController.signal, entry.lifetime.signal]);
      const attempt = entry.connection
        .readView(entry.target, linked.signal)
        .then(
          (view) => {
            this.assertEntry(entry);
            if (!readController.signal.aborted && entry.revision === revision) {
              this.installView(entry, view);
              if (markFreshIfInactive && !entry.everActivated && entry.active === 0) {
                entry.skipNextInitialRead = true;
              }
            }
          },
          (error: unknown) => {
            const code = failure(error);
            if (!readController.signal.aborted && !entry.lifetime.signal.aborted) {
              if (code === 'not-visible') {
                entry.pending = undefined;
                this.stopStream(entry);
                this.publish(entry, {
                  phase: 'error',
                  failure: code,
                  view: null,
                  pendingSubmission: undefined,
                });
              } else if (entry.revision === revision) {
                this.publish(entry, { phase: 'error', failure: code });
              }
            }
            throw error;
          },
        )
        .finally(() => {
          linked.dispose();
          if (entry.readController === readController) entry.readController = undefined;
          if (entry.reading === attempt) entry.reading = undefined;
          this.watch(entry);
        });
      entry.reading = attempt;
    }
    return entry.reading;
  }
  private loadOlder(entry: Entry): Promise<void> {
    this.assertEntry(entry);
    if (!entry.connection.loadOlder || !entry.state.view?.hasOlderMessages)
      return Promise.resolve();
    if (!entry.loadingOlder) {
      this.publish(entry, { loadingOlder: true });
      const attempt = entry.connection
        .loadOlder(entry.target, entry.lifetime.signal)
        .then(
          (view) => {
            this.assertEntry(entry);
            if (view) this.installView(entry, view, { fromHistoryPage: true });
          },
          (error: unknown) => {
            const code = failure(error);
            if (!entry.lifetime.signal.aborted && code === 'not-visible') {
              this.stopStream(entry);
              this.publish(entry, { phase: 'error', failure: code, view: null });
            }
            throw error;
          },
        )
        .finally(() => {
          if (entry.loadingOlder === attempt) entry.loadingOlder = undefined;
          if (
            !this.disposed &&
            !entry.lifetime.signal.aborted &&
            this.entries.get(sessionKey(entry.target)) === entry
          )
            this.publish(entry, { loadingOlder: false });
        });
      entry.loadingOlder = attempt;
    }
    return entry.loadingOlder;
  }
  private watch(entry: Entry) {
    if (
      !entry.active ||
      entry.stream ||
      entry.lifetime.signal.aborted ||
      entry.state.view?.run?.state !== 'running'
    )
      return;
    const stream = new AbortController();
    entry.stream = stream;
    const { signal, dispose } = linkAbortSignals([stream.signal, entry.lifetime.signal]);
    void (async () => {
      let delay = 1000;
      while (!signal.aborted && entry.active && entry.state.view?.run?.state === 'running') {
        const startedAt = Date.now();
        let failed = false;
        let streamDone = false;
        try {
          streamDone = await entry.connection.watch(entry.target, signal, (view) => {
            if (!signal.aborted) this.installView(entry, view);
            delay = 1000;
          });
        } catch (error) {
          failed = true;
          if (signal.aborted) break;
          this.publish(entry, {
            phase: 'error',
            failure: failure(error),
            ...(failure(error) === 'not-visible' ? { view: null } : {}),
          });
          if (
            error instanceof TeamAgentError &&
            ['not-visible', 'unavailable', 'unsupported', 'signed-out', 'retired'].includes(
              error.code,
            )
          )
            break;
        }
        if (signal.aborted) break;
        if (entry.state.view?.run?.state !== 'running') {
          if (streamDone) break;
          // An in-flight read may predate the last stream update and be discarded by read().
          if (entry.reading) await entry.reading.catch(() => {});
          if (!signal.aborted) await this.read(entry).catch(() => {});
          continue;
        }
        if (!failed && Date.now() - startedAt >= 10_000) delay = 1000;
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
          };
          const timer = setTimeout(finish, delay);
          signal.addEventListener('abort', finish, { once: true });
        });
        if (signal.aborted) break;
        delay = Math.min(delay * 2, 30_000);
        await this.read(entry).catch(() => {});
      }
    })()
      .catch(() => {})
      .finally(() => {
        dispose();
        if (entry.stream === stream) entry.stream = undefined;
      });
  }
  readonly observe = (target: TeamSessionRef): TeamConversation => {
    const connection = this.current();
    const key = sessionKey(target);
    let entry = this.entries.get(key);
    if (!entry) {
      const fresh = this.freshSessions.delete(key);
      entry = {
        target,
        connection,
        state: fresh
          ? {
              phase: 'current',
              view: FRESH_SESSION_VIEW,
              submitting: false,
              loadingOlder: false,
            }
          : { phase: 'loading', view: null, submitting: false, loadingOlder: false },
        changes: new Emitter(),
        users: 0,
        active: 0,
        everActivated: false,
        revision: 0,
        lifetime: new AbortController(),
      };
      this.entries.set(key, entry);
    }
    const own = entry;
    own.users++;
    let disposed = false;
    let active = false;
    const assertCurrent = () => {
      if (disposed) throw new TeamAgentError('retired');
      this.assertEntry(own);
    };
    return {
      getState: () => own.state,
      subscribe: (listener) => {
        const subscription = own.changes.event(listener);
        return () => subscription.dispose();
      },
      refresh: () => {
        assertCurrent();
        return this.read(own);
      },
      loadOlder: () => {
        assertCurrent();
        return this.loadOlder(own);
      },
      readPartContent: async (ref, signal) => {
        assertCurrent();
        if (!own.connection.readPartContent) throw new TeamAgentError('unsupported');
        const linked = linkAbortSignals([signal, own.lifetime.signal]);
        try {
          const content = await own.connection.readPartContent(target, ref, linked.signal);
          assertCurrent();
          linked.signal.throwIfAborted();
          return content;
        } finally {
          linked.dispose();
        }
      },
      setActive: (next) => {
        if (disposed || own.lifetime.signal.aborted || next === active) return;
        active = next;
        own.active += next ? 1 : -1;
        if (!own.active) {
          own.skipNextInitialRead = false;
          this.stopStream(own);
        } else {
          const skipRead = !own.everActivated && own.skipNextInitialRead;
          own.everActivated = true;
          own.skipNextInitialRead = false;
          if (skipRead) this.watch(own);
          else void this.read(own).catch(() => {});
        }
      },
      send: async (input, confirmDuplicate = false, requestId = uuid()) => {
        assertCurrent();
        if (own.state.submitting || own.state.phase !== 'current' || !own.state.view?.canSend)
          throw new TeamAgentError('busy');
        if (own.state.unknown && !confirmDuplicate) return 'unknown';
        const submission = { requestId, input };
        const draftKey = teamDraftKey(own.connection.context.key, own.target);
        const draftVersionAtSend = this.draftVersions.get(draftKey) ?? 0;
        const currentMessages = own.state.view.messages;
        own.pending = {
          submission,
          baselineIds: new Set(currentMessages.map((message) => message.id)),
          baselineTailId: currentMessages.at(-1)?.id,
          submitted: false,
        };
        this.publish(own, { submitting: true, pendingSubmission: submission });
        let accepted = false;
        try {
          const result = await connection.submit(target, submission, own.lifetime.signal);
          this.assertEntry(own);
          if (result === 'accepted') {
            accepted = true;
            if (own.pending?.submission.requestId === submission.requestId) {
              own.pending.submitted = true;
            }
            own.revision++;
            own.readController?.abort();
            own.readController = undefined;
            own.reading = undefined;
            if ((this.draftVersions.get(draftKey) ?? 0) === draftVersionAtSend) {
              this.clearAcceptedDraft(own, input);
            }
            this.publish(own, {
              unknown: undefined,
              accepted: submission,
              pendingSubmission: own.pending?.submission,
            });
          } else if (result === 'unknown') {
            own.pending = undefined;
            this.publish(own, { unknown: submission, pendingSubmission: undefined });
          } else {
            own.pending = undefined;
            this.publish(own, { pendingSubmission: undefined });
          }
          if (result === 'accepted' || result === 'unknown')
            this.sessionChanges.fire(target.agentId);
          return result;
        } catch (error) {
          if (
            !own.lifetime.signal.aborted &&
            own.pending?.submission.requestId === submission.requestId
          ) {
            own.pending = undefined;
            this.publish(own, { pendingSubmission: undefined });
          }
          throw error;
        } finally {
          if (!own.lifetime.signal.aborted) {
            this.publish(own, { submitting: false });
            this.releaseEntry(own);
            if (!own.lifetime.signal.aborted) {
              void this.read(own, accepted && !own.everActivated && own.active === 0).catch(
                () => {},
              );
            }
          }
        }
      },
      stop: async () => {
        assertCurrent();
        const view = own.state.view;
        if (own.state.phase !== 'current' || !view?.canStop || !view.run)
          throw new TeamAgentError('unavailable');
        await connection.stop(target, view.run.id, this.lifetime.signal);
        assertCurrent();
        await this.read(own);
      },
      respond: async (pendingId, requestId, reply) => {
        assertCurrent();
        if (
          own.state.phase !== 'current' ||
          !own.state.view?.canRespond ||
          !own.state.view.pending.some(
            (pending) => pending.id === pendingId && pending.requestId === requestId,
          )
        )
          throw new TeamAgentError('not-visible');
        await connection.respond(target, pendingId, requestId, reply, this.lifetime.signal);
        assertCurrent();
        await this.read(own);
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        own.users--;
        if (active) own.active--;
        if (!own.active) this.stopStream(own);
        this.releaseEntry(own);
      },
    };
  };
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.lifetime.abort();
    for (const entry of this.entries.values()) this.retireEntry(entry);
    this.freshSessions.clear();
    this.sessionStatusListeners.clear();
    this.clearAllDrafts();
    this.draftListeners.clear();
    this.deletedDraftKeys.clear();
    this.portraits.clear();
    this.portraitInFlight.clear();
    this.connection = null;
    this.state = EMPTY;
    this.changes.fire();
    this.changes.dispose();
    this.sessionChanges.dispose();
  }
}
