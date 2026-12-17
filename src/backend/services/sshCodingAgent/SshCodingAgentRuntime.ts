import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import type {
  BackgroundReplyLifecycle,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply/backgroundReplyTypes';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { sshCodingAgentDraftKey } from '@/shared/contracts/sshCodingAgent';
import type {
  SshCodingAgentConversation,
  SshCodingAgentConversationState,
  SshCodingAgentEngineId,
  SshCodingAgentHostProbeReport,
  SshCodingAgentHostSnapshot,
  SshCodingAgentInteractionResponse,
  SshCodingAgentLifecycleState,
  SshCodingAgentModule,
  SshCodingAgentPermissionMode,
  SshCodingAgentReasoningEffort,
  SshCodingAgentSendMode,
  SshCodingAgentSessionStatus,
  SshCodingAgentSessionSummary,
  SshCodingAgentStartSessionInput,
  SshCodingAgentSupervisorKind,
} from '@/shared/contracts/sshCodingAgent';
import {
  SshError,
  type SshCommandInput,
  type SshCommandResult,
  type SshOutput,
  type SshProfile,
  type SshReference,
} from '@/shared/data/types/ssh';

import {
  isActiveLifecycleState,
  startBackgroundReplyTurn,
  syncBackgroundReplyTurn,
  toSessionStatus,
} from './backgroundTurnSync';
import {
  buildBridgeDeleteSessionCommand,
  buildBridgeDispatchTurnCommand,
  buildBridgeInitSessionCommand,
  buildBridgeListSessionsCommand,
  buildBridgePollCommand,
  buildBridgeSendControlCommand,
  buildBridgeStopCommand,
  buildBridgeUpdateSettingsCommand,
  POLL_BYTES,
  parseBridgeListSessionsOutput,
  parseBridgePollOutput,
} from './bridgeSupervisor';
import { getEngineDescriptor, listEngineSummaries, validatePermissionMode } from './engineCatalog';
import { buildHostProbeCommand, parseHostProbeOutput } from './hostProbe';
import {
  applyNormalizedEnvelope,
  createInitialSessionProjection,
  type SessionProjection,
} from './sessionReducer';
import {
  tokenizeCommandArgv,
  validateCustomAcpArgv,
  validatePosixWorkingDirectory,
} from './shellEscape';

const logger = loggerService.withContext('SshCodingAgentRuntime');

const ACTIVE_POLL_INTERVAL_MS = 1_200;
const WAITING_POLL_INTERVAL_MS = 2_500;
const BUSY_RETRY_DELAY_MS = 400;
const MAX_DRAFTS = 64;
const PROBE_TIMEOUT_SECONDS = 30;
const CONTROL_TIMEOUT_SECONDS = 30;
const POLL_TIMEOUT_SECONDS = 25;

export type SshCodingAgentTransport = {
  isAvailable(): boolean;
  execute(
    reference: SshReference,
    input: SshCommandInput,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
  ): Promise<SshCommandResult>;
};

export type SshCodingAgentProfileStore = {
  list(): Promise<SshProfile[]>;
};

export type SshCodingAgentRuntimeDependencies = {
  ssh: SshCodingAgentTransport;
  profiles: SshCodingAgentProfileStore;
  backgroundReplies?: Pick<BackgroundReplyLifecycle, 'startTurn' | 'clearSession'>;
};

type ManagedSession = {
  profileId: string;
  profileRevision: string;
  profileName: string;
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  supervisor: SshCodingAgentSupervisorKind;
  binaryPath?: string;
  customAcpArgv?: readonly string[];
  projection: SessionProjection;
  phase: SshCodingAgentConversationState['phase'];
  hydrated: boolean;
  alive: boolean;
  submitting: boolean;
  errorCode?: string;
  errorMessage?: string;
  refCount: number;
  pollTimer?: ReturnType<typeof setTimeout>;
  inFlightPoll?: Promise<boolean>;
  eventOffset: number;
  backgroundTurn?: BackgroundReplyTurn;
  listeners: Set<() => void>;
  cachedState?: SshCodingAgentConversationState;
};

const makeSafeId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
const sessionKey = (profileId: string, sessionId: string) => `${profileId}:${sessionId}`;
const formatHostLabel = (profile: SshProfile) =>
  `${profile.username}@${profile.host}:${profile.port}`;

function notifyListeners(listeners: Iterable<() => void>): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Individual observers never disrupt runtime state transitions.
    }
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SshError('cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new SshError('cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildConversationState(managed: ManagedSession): SshCodingAgentConversationState {
  if (!managed.cachedState) {
    const { projection } = managed;
    managed.cachedState = {
      phase: managed.phase,
      capabilities: getEngineDescriptor(managed.engineId).capabilities,
      profileId: managed.profileId,
      profileName: managed.profileName,
      sessionId: managed.sessionId,
      engineId: managed.engineId,
      workingDirectory: projection.workingDirectory,
      supervisor: managed.supervisor,
      permissionMode: projection.permissionMode,
      ...(projection.reasoningEffort ? { reasoningEffort: projection.reasoningEffort } : {}),
      ...(projection.modelName ? { modelName: projection.modelName } : {}),
      lifecycleState: projection.state,
      alive: managed.alive,
      lastSeq: projection.lastSeq,
      messages: projection.messages,
      pendingInteractions: projection.pendingInteractions,
      queuedPrompts: projection.queuedPrompts,
      slashCommands: projection.slashCommands,
      submitting: managed.submitting,
      ...(managed.errorCode ? { errorCode: managed.errorCode } : {}),
      exitCode: projection.lastError?.exitCode,
      ...(managed.errorMessage ? { errorMessage: managed.errorMessage } : {}),
    };
  }
  return managed.cachedState;
}

/**
 * Stateful backend runtime for external coding agents reached via SSH.
 * Composes `SshRuntime.execute` directly without duplicating transport, host-key pinning,
 * or credential storage.
 */
export class SshCodingAgentRuntime implements SshCodingAgentModule {
  private readonly lifetime = new AbortController();
  private disposed = false;
  private readonly hosts = new Map<string, SshCodingAgentHostSnapshot>();
  private readonly hostListeners = new Set<() => void>();
  private readonly profileQueues = new Map<string, Promise<unknown>>();
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly statusListeners = new Map<string, Set<() => void>>();
  private readonly drafts = new Map<string, string>();
  private readonly sessionCustomArgv = new Map<string, readonly string[]>();
  private trackedHostsSnapshot: readonly SshCodingAgentHostSnapshot[] = [];

  constructor(private readonly deps: SshCodingAgentRuntimeDependencies) {}

  listEngineCatalog = () => listEngineSummaries();

  getHostSnapshot = (profileId: string): SshCodingAgentHostSnapshot | null =>
    this.hosts.get(profileId) ?? null;

  listTrackedHosts = (): readonly SshCodingAgentHostSnapshot[] => this.trackedHostsSnapshot;

  subscribeHosts = (listener: () => void): (() => void) => {
    this.hostListeners.add(listener);
    return () => {
      this.hostListeners.delete(listener);
    };
  };

  readDraft = (draftKey: string): string => this.drafts.get(draftKey) ?? '';

  writeDraft = (draftKey: string, text: string): void => {
    this.drafts.delete(draftKey);
    if (!text) return;
    if (this.drafts.size >= MAX_DRAFTS) {
      const oldest = this.drafts.keys().next().value;
      if (oldest !== undefined) this.drafts.delete(oldest);
    }
    this.drafts.set(draftKey, text);
  };

  clearDraft = (draftKey: string): void => {
    this.drafts.delete(draftKey);
  };

  getSessionStatus = (
    profileId: string,
    sessionId: string,
  ): SshCodingAgentSessionStatus | undefined => {
    const managed = this.sessions.get(sessionKey(profileId, sessionId));
    if (managed) return toSessionStatus(managed.projection.state);
    const summary = this.hosts
      .get(profileId)
      ?.sessions.find((item) => item.sessionId === sessionId);
    return summary ? toSessionStatus(summary.state) : undefined;
  };

  subscribeSessionStatus = (
    profileId: string,
    sessionId: string,
    listener: () => void,
  ): (() => void) => {
    const key = sessionKey(profileId, sessionId);
    let listeners = this.statusListeners.get(key);
    if (!listeners) {
      listeners = new Set();
      this.statusListeners.set(key, listeners);
    }
    listeners.add(listener);
    return () => {
      const set = this.statusListeners.get(key);
      if (!set) return;
      set.delete(listener);
      if (set.size === 0) this.statusListeners.delete(key);
    };
  };

  probeHost = async (
    profileId: string,
    options?: { workingDirectory?: string; customAcpCommand?: string },
    signal?: AbortSignal,
  ): Promise<SshCodingAgentHostProbeReport> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    const workingDirectory = validatePosixWorkingDirectory(
      options?.workingDirectory?.trim() || profile.remoteDirectory || '.',
    );
    const customAcpBinary = options?.customAcpCommand?.trim()
      ? tokenizeCommandArgv(options.customAcpCommand)[0]
      : undefined;

    this.upsertHostSnapshot(profile, { probeState: 'probing', errorCode: undefined });
    try {
      const result = await this.runSshCommand(
        profile,
        {
          command: buildHostProbeCommand({ workingDirectory, customAcpBinary }),
          cwd: workingDirectory,
          timeout_seconds: PROBE_TIMEOUT_SECONDS,
        },
        { signal },
      );
      const report = parseHostProbeOutput(result.stdout, {
        fallbackWorkingDirectory: workingDirectory,
      });
      let sessions = this.hosts.get(profileId)?.sessions ?? [];
      try {
        sessions = await this.fetchSessionsForProfile(profile, signal);
      } catch (listError) {
        logger.warn(
          'Could not list remote coding-agent sessions during probe',
          listError as Error,
          {
            profileId,
          },
        );
      }
      this.upsertHostSnapshot(profile, {
        probeState: 'ready',
        report,
        sessions,
        errorCode: undefined,
      });
      return report;
    } catch (error) {
      this.upsertHostSnapshot(profile, {
        probeState: 'error',
        errorCode: error instanceof SshError ? error.code : 'connection',
      });
      throw error;
    }
  };

  listSessions = async (
    profileId: string,
    signal?: AbortSignal,
  ): Promise<readonly SshCodingAgentSessionSummary[]> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    const sessions = await this.fetchSessionsForProfile(profile, signal);
    this.upsertHostSnapshot(profile, { sessions });
    return sessions;
  };

  startSession = async (
    input: SshCodingAgentStartSessionInput,
    signal?: AbortSignal,
  ): Promise<SshCodingAgentSessionSummary> => {
    const profile = await this.resolveVerifiedProfile(input.profileId);
    const workingDirectory = validatePosixWorkingDirectory(
      input.workingDirectory?.trim() || profile.remoteDirectory || '.',
    );
    const descriptor = getEngineDescriptor(input.engineId);
    const permissionMode = validatePermissionMode(
      input.engineId,
      input.permissionMode ?? descriptor.capabilities.permissionModes[0],
    );
    const customAcpArgv =
      input.engineId === 'acp'
        ? validateCustomAcpArgv(tokenizeCommandArgv(input.customAcpCommand ?? ''))
        : undefined;
    const sessionId = makeSafeId('ca');
    const createdAt = new Date().toISOString();
    const title =
      input.title?.trim() || `${getEngineDescriptor(input.engineId).displayName} · ${profile.name}`;

    const result = await this.runSshCommand(
      profile,
      {
        command: buildBridgeInitSessionCommand({
          sessionId,
          engineId: input.engineId,
          workingDirectory,
          permissionMode,
          reasoningEffort: input.reasoningEffort,
          customAcpArgv,
          title,
          createdAt,
        }),
        cwd: workingDirectory,
        timeout_seconds: CONTROL_TIMEOUT_SECONDS,
      },
      { signal },
    );

    const summary: SshCodingAgentSessionSummary = {
      profileId: profile.id,
      sessionId,
      engineId: input.engineId,
      workingDirectory,
      supervisor: result.stdout.includes('SUPERVISOR|tmux') ? 'tmux' : 'nohup',
      state: 'idle',
      permissionMode,
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      lastSeq: 1,
      createdAt,
      updatedAt: createdAt,
      title,
    };

    if (customAcpArgv) {
      this.sessionCustomArgv.set(sessionKey(profile.id, sessionId), customAcpArgv);
    }

    const existingSessions = this.hosts.get(profile.id)?.sessions ?? [];
    this.upsertHostSnapshot(profile, {
      sessions: [summary, ...existingSessions.filter((item) => item.sessionId !== sessionId)],
    });
    return summary;
  };

  stopSession = async (profileId: string, sessionId: string, force = false): Promise<void> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    const result = await this.runSshCommand(profile, {
      command: buildBridgeStopCommand({ sessionId, force }),
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    if (!result.stdout.split(/\r?\n/).includes('STOPPED|1')) throw new SshError('command');
    const managed = this.sessions.get(sessionKey(profileId, sessionId));
    const nextState: SshCodingAgentLifecycleState = force ? 'stopped' : 'idle';
    if (managed) {
      this.clearPollTimer(managed);
      managed.alive = false;
      managed.projection = {
        ...managed.projection,
        state: nextState,
        activeTurnId: null,
        pendingInteractions: [],
        queuedPrompts: [],
      };
      this.finishBackgroundTurn(managed, 'cancelled');
      this.emitSessionUpdate(managed);
      this.schedulePoll(managed, 0);
    }
    this.patchHostSessionSummary(profileId, sessionId, {
      state: nextState,
      updatedAt: new Date().toISOString(),
    });
  };

  deleteSession = async (profileId: string, sessionId: string): Promise<void> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    await this.runSshCommand(profile, {
      command: buildBridgeDeleteSessionCommand({ sessionId }),
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    const key = sessionKey(profileId, sessionId);
    const managed = this.sessions.get(key);
    if (managed) {
      this.retireManagedSession(managed);
      this.sessions.delete(key);
    }
    this.sessionCustomArgv.delete(key);
    this.drafts.delete(sshCodingAgentDraftKey(profileId, sessionId));
    const host = this.hosts.get(profileId);
    if (host) {
      this.setHostSnapshot({
        ...host,
        sessions: host.sessions.filter((item) => item.sessionId !== sessionId),
      });
    }
  };

  openConversation = (profileId: string, sessionId: string): SshCodingAgentConversation => {
    const key = sessionKey(profileId, sessionId);
    let managed = this.sessions.get(key);
    if (!managed) {
      const host = this.hosts.get(profileId);
      const summary = host?.sessions.find((item) => item.sessionId === sessionId);
      const engineId = summary?.engineId ?? 'claude-code';
      const workingDirectory = summary?.workingDirectory ?? '.';
      managed = {
        profileId,
        profileRevision: host?.profileRevision ?? '',
        profileName: host?.profileName ?? profileId,
        sessionId,
        engineId,
        workingDirectory,
        supervisor: summary?.supervisor ?? 'nohup',
        binaryPath:
          host?.report?.engines.find((item) => item.engineId === engineId)?.binaryPath ?? undefined,
        customAcpArgv: this.sessionCustomArgv.get(key),
        projection: createInitialSessionProjection({
          sessionId,
          engineId,
          workingDirectory,
          permissionMode: summary?.permissionMode ?? 'ask',
          reasoningEffort: summary?.reasoningEffort,
          externalSessionId: summary?.externalSessionId,
        }),
        phase: 'loading',
        hydrated: Boolean(summary),
        eventOffset: 0,
        alive: false,
        submitting: false,
        refCount: 0,
        listeners: new Set(),
      };
      this.sessions.set(key, managed);
    }

    managed.refCount++;
    const sessionRef = managed;
    let released = false;
    void this.pollSession(sessionRef).catch(() => {});

    return {
      profileId,
      sessionId,
      getState: () => buildConversationState(sessionRef),
      subscribe: (listener) => {
        sessionRef.listeners.add(listener);
        return () => {
          sessionRef.listeners.delete(listener);
        };
      },
      refresh: () => this.pollSession(sessionRef),
      send: (text, mode = 'send') => this.sendPrompt(sessionRef, text, mode),
      cancel: () => this.cancelTurn(sessionRef),
      respond: (interactionId, response) =>
        this.respondInteraction(sessionRef, interactionId, response),
      setPermissionMode: (mode) => this.updateSessionSetting(sessionRef, { permissionMode: mode }),
      setReasoningEffort: (effort) =>
        this.updateSessionSetting(sessionRef, { reasoningEffort: effort }),
      dispose: () => {
        if (released) return;
        released = true;
        sessionRef.refCount = Math.max(0, sessionRef.refCount - 1);
        if (sessionRef.refCount === 0 && !isActiveLifecycleState(sessionRef.projection.state)) {
          this.clearPollTimer(sessionRef);
        }
      },
    };
  };

  dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    this.lifetime.abort();
    for (const managed of this.sessions.values()) {
      this.retireManagedSession(managed, true);
    }
    this.sessions.clear();
    this.hosts.clear();
    this.trackedHostsSnapshot = [];
    this.hostListeners.clear();
    this.statusListeners.clear();
    this.drafts.clear();
    this.sessionCustomArgv.clear();
  };

  private async resolveVerifiedProfile(profileId: string): Promise<SshProfile> {
    if (this.disposed) throw new SshError('cancelled');
    if (!this.deps.ssh.isAvailable()) throw new SshError('unavailable');
    const profile = (await this.deps.profiles.list()).find((item) => item.id === profileId);
    if (!profile) {
      this.retireProfile(profileId);
      throw new SshError('not-found');
    }
    if (!profile.isEnabled) {
      this.retireProfile(profileId);
      throw new SshError('disabled');
    }
    if (!profile.fingerprint) {
      this.retireProfile(profileId);
      throw new SshError('host-key');
    }
    const existingHost = this.hosts.get(profileId);
    if (existingHost && existingHost.profileRevision !== profile.revision) {
      this.retireProfileSessions(profileId);
    }
    return profile;
  }

  private retireProfile(profileId: string): void {
    this.retireProfileSessions(profileId);
    if (this.hosts.delete(profileId)) this.publishHosts();
  }

  private retireProfileSessions(profileId: string): void {
    for (const [key, managed] of this.sessions) {
      if (managed.profileId !== profileId) continue;
      this.retireManagedSession(managed);
      this.sessions.delete(key);
    }
  }

  private retireManagedSession(managed: ManagedSession, clearListeners = false): void {
    this.clearPollTimer(managed);
    managed.backgroundTurn?.retire();
    managed.backgroundTurn = undefined;
    managed.alive = false;
    managed.phase = 'retired';
    this.emitSessionUpdate(managed);
    if (clearListeners) managed.listeners.clear();
  }

  private upsertHostSnapshot(
    profile: SshProfile,
    patch: Partial<
      Pick<SshCodingAgentHostSnapshot, 'probeState' | 'report' | 'sessions' | 'errorCode'>
    >,
  ): void {
    const existing = this.hosts.get(profile.id);
    const previous = existing?.profileRevision === profile.revision ? existing : undefined;
    const errorCode = 'errorCode' in patch ? patch.errorCode : previous?.errorCode;
    this.setHostSnapshot({
      profileId: profile.id,
      profileRevision: profile.revision,
      profileName: profile.name,
      hostLabel: formatHostLabel(profile),
      probeState: patch.probeState ?? previous?.probeState ?? 'idle',
      report: 'report' in patch ? (patch.report ?? null) : (previous?.report ?? null),
      sessions: patch.sessions ?? previous?.sessions ?? [],
      ...(errorCode ? { errorCode } : {}),
    });
  }

  private setHostSnapshot(snapshot: SshCodingAgentHostSnapshot): void {
    this.hosts.set(snapshot.profileId, snapshot);
    this.publishHosts();
  }

  private publishHosts(): void {
    this.trackedHostsSnapshot = [...this.hosts.values()];
    notifyListeners(this.hostListeners);
  }

  private patchHostSessionSummary(
    profileId: string,
    sessionId: string,
    patch: Partial<SshCodingAgentSessionSummary>,
  ): void {
    const host = this.hosts.get(profileId);
    if (!host) return;
    let changed = false;
    const sessions = host.sessions.map((item) => {
      if (item.sessionId !== sessionId) return item;
      changed = true;
      return { ...item, ...patch };
    });
    if (changed) this.setHostSnapshot({ ...host, sessions });
  }

  private emitSessionUpdate(managed: ManagedSession): void {
    managed.cachedState = undefined;
    notifyListeners(managed.listeners);
    const statusSet = this.statusListeners.get(sessionKey(managed.profileId, managed.sessionId));
    if (statusSet) notifyListeners(statusSet);
  }

  private async executeSerialized(
    profile: SshProfile,
    input: SshCommandInput,
    callerSignal?: AbortSignal,
  ): Promise<SshCommandResult> {
    const previous = this.profileQueues.get(profile.id) ?? Promise.resolve();
    const run = previous
      .catch(() => {})
      .then(async () => {
        if (this.disposed || callerSignal?.aborted) throw new SshError('cancelled');
        const linked = callerSignal
          ? linkAbortSignals([callerSignal, this.lifetime.signal])
          : undefined;
        const combined = linked?.signal ?? this.lifetime.signal;
        const reference: SshReference = { id: profile.id, revision: profile.revision };
        try {
          try {
            return await this.deps.ssh.execute(reference, input, combined);
          } catch (error) {
            if (error instanceof SshError && error.code === 'busy' && !combined.aborted) {
              await delay(BUSY_RETRY_DELAY_MS, combined);
              return await this.deps.ssh.execute(reference, input, combined);
            }
            throw error;
          }
        } finally {
          linked?.dispose();
        }
      });
    this.profileQueues.set(profile.id, run);
    const clearQueue = () => {
      if (this.profileQueues.get(profile.id) === run) this.profileQueues.delete(profile.id);
    };
    void run.then(clearQueue, clearQueue);
    return run;
  }

  private async runSshCommand(
    profile: SshProfile,
    input: SshCommandInput,
    options?: {
      signal?: AbortSignal;
      allowTruncated?: boolean;
      fallbackError?: 'command' | 'connection';
    },
  ): Promise<SshCommandResult> {
    const result = await this.executeSerialized(profile, input, options?.signal);
    if (
      result.state !== 'exited' ||
      result.error ||
      result.exitCode !== 0 ||
      (result.truncated && !options?.allowTruncated)
    ) {
      throw new SshError(result.error ?? options?.fallbackError ?? 'command');
    }
    return result;
  }

  private async fetchSessionsForProfile(
    profile: SshProfile,
    signal?: AbortSignal,
  ): Promise<readonly SshCodingAgentSessionSummary[]> {
    const result = await this.runSshCommand(
      profile,
      { command: buildBridgeListSessionsCommand(), timeout_seconds: POLL_TIMEOUT_SECONDS },
      { signal },
    );
    return parseBridgeListSessionsOutput(result.stdout).map((entry) => {
      if (entry.customAcpArgv) {
        this.sessionCustomArgv.set(sessionKey(profile.id, entry.sessionId), entry.customAcpArgv);
      }
      const { customAcpArgv: _ignored, ...rest } = entry;
      return { ...rest, profileId: profile.id };
    });
  }

  private async sendPrompt(
    managed: ManagedSession,
    rawText: string,
    mode: SshCodingAgentSendMode,
  ): Promise<void> {
    const text = rawText.trim();
    if (!text) return;
    if (managed.phase !== 'current' || managed.submitting || mode === 'steer') {
      throw new SshError('command');
    }
    if (isActiveLifecycleState(managed.projection.state)) {
      if (mode !== 'queue') throw new SshError('busy');
      managed.projection = {
        ...managed.projection,
        queuedPrompts: [...managed.projection.queuedPrompts, text],
      };
      this.emitSessionUpdate(managed);
      return;
    }
    managed.submitting = true;
    this.emitSessionUpdate(managed);
    try {
      const profile = await this.resolveVerifiedProfile(managed.profileId);
      if (profile.revision !== managed.profileRevision) throw new SshError('cancelled');
      const turnId = makeSafeId('turn');
      const dispatch = buildBridgeDispatchTurnCommand({
        sessionId: managed.sessionId,
        turnId,
        engineId: managed.engineId,
        workingDirectory: managed.projection.workingDirectory,
        prompt: text,
        permissionMode: managed.projection.permissionMode,
        reasoningEffort: managed.projection.reasoningEffort,
        externalSessionId: managed.projection.externalSessionId,
        binaryPath: managed.binaryPath,
        customAcpArgv: managed.customAcpArgv,
      });

      await this.runSshCommand(profile, {
        command: dispatch.command,
        stdin: dispatch.stdin,
        cwd: managed.projection.workingDirectory,
        timeout_seconds: CONTROL_TIMEOUT_SECONDS,
      });

      managed.phase = 'current';
      managed.alive = true;
      managed.submitting = false;
      managed.errorCode = undefined;
      managed.errorMessage = undefined;
      managed.projection = {
        ...managed.projection,
        state: 'running',
        activeTurnId: turnId,
        lastError: null,
      };
      managed.backgroundTurn = startBackgroundReplyTurn({
        replies: this.deps.backgroundReplies,
        previousTurn: managed.backgroundTurn,
        profileId: managed.profileId,
        profileName: managed.profileName,
        engineId: managed.engineId,
        sessionId: managed.sessionId,
        promptTitle: text,
        onInterrupt: () => {
          void this.cancelTurn(managed).catch(() => {});
        },
      });
      this.patchHostSessionSummary(managed.profileId, managed.sessionId, {
        state: 'running',
        updatedAt: new Date().toISOString(),
      });
      this.emitSessionUpdate(managed);
      this.schedulePoll(managed, 250);
    } catch (error) {
      managed.submitting = false;
      managed.errorCode = error instanceof SshError ? error.code : 'connection';
      managed.errorMessage = error instanceof Error ? error.message : undefined;
      this.emitSessionUpdate(managed);
      throw error;
    }
  }

  private async cancelTurn(managed: ManagedSession): Promise<void> {
    await this.stopSession(managed.profileId, managed.sessionId, false);
  }

  private async respondInteraction(
    managed: ManagedSession,
    interactionId: string,
    response: SshCodingAgentInteractionResponse,
  ): Promise<void> {
    if (
      managed.phase !== 'current' ||
      !getEngineDescriptor(managed.engineId).capabilities.approvals ||
      response.kind === 'answer' ||
      !managed.projection.pendingInteractions.some(
        (item) => item.id === interactionId && item.kind === 'approval',
      )
    ) {
      throw new SshError('command');
    }
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    if (profile.revision !== managed.profileRevision) throw new SshError('cancelled');
    const control = buildBridgeSendControlCommand({
      sessionId: managed.sessionId,
      interactionId,
      decision: response.kind,
    });
    const result = await this.runSshCommand(profile, {
      ...control,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    if (!result.stdout.split(/\r?\n/).includes(`CONTROL_ACCEPTED|${interactionId}`)) {
      throw new SshError('command');
    }
    // Only the coordinator's interaction.resolved event retires the request, including on replay.
    await this.pollSession(managed);
  }

  private async updateSessionSetting(
    managed: ManagedSession,
    patch:
      | { permissionMode: SshCodingAgentPermissionMode }
      | { reasoningEffort: SshCodingAgentReasoningEffort },
  ): Promise<void> {
    if (
      managed.phase !== 'current' ||
      managed.submitting ||
      isActiveLifecycleState(managed.projection.state)
    ) {
      throw new SshError('busy');
    }
    const { capabilities } = getEngineDescriptor(managed.engineId);
    if ('permissionMode' in patch) {
      validatePermissionMode(managed.engineId, patch.permissionMode);
    } else if (!capabilities.reasoningEfforts.includes(patch.reasoningEffort)) {
      throw new SshError('command');
    }
    managed.submitting = true;
    this.emitSessionUpdate(managed);
    try {
      const profile = await this.resolveVerifiedProfile(managed.profileId);
      if (profile.revision !== managed.profileRevision) throw new SshError('cancelled');
      await this.runSshCommand(profile, {
        command: buildBridgeUpdateSettingsCommand({
          sessionId: managed.sessionId,
          permissionMode: managed.projection.permissionMode,
          patch,
        }),
        timeout_seconds: CONTROL_TIMEOUT_SECONDS,
      });
      managed.projection = { ...managed.projection, ...patch };
      this.patchHostSessionSummary(managed.profileId, managed.sessionId, patch);
    } finally {
      managed.submitting = false;
      this.emitSessionUpdate(managed);
    }
  }

  private async hydrateColdSession(profile: SshProfile, managed: ManagedSession): Promise<void> {
    if (managed.hydrated) return;
    const discovered = await this.fetchSessionsForProfile(profile);
    this.upsertHostSnapshot(profile, { sessions: discovered });
    const match = discovered.find((item) => item.sessionId === managed.sessionId);
    if (!match) throw new SshError('not-found');
    managed.hydrated = true;
    managed.engineId = match.engineId;
    managed.supervisor = match.supervisor;
    managed.workingDirectory = match.workingDirectory;
    managed.customAcpArgv =
      this.sessionCustomArgv.get(sessionKey(managed.profileId, managed.sessionId)) ??
      managed.customAcpArgv;
    managed.projection = {
      ...managed.projection,
      engineId: match.engineId,
      workingDirectory: match.workingDirectory,
      permissionMode: match.permissionMode,
      slashCommands: getEngineDescriptor(match.engineId).capabilities.slashCommands,
      ...(match.reasoningEffort ? { reasoningEffort: match.reasoningEffort } : {}),
      ...(match.externalSessionId ? { externalSessionId: match.externalSessionId } : {}),
    };
  }

  private pollSession(managed: ManagedSession): Promise<boolean> {
    if (this.disposed || managed.phase === 'retired') return Promise.resolve(false);
    if (managed.inFlightPoll) return managed.inFlightPoll;
    const run = this.runPollSession(managed).finally(() => {
      if (managed.inFlightPoll === run) managed.inFlightPoll = undefined;
    });
    managed.inFlightPoll = run;
    return run;
  }

  private async runPollSession(managed: ManagedSession): Promise<boolean> {
    this.clearPollTimer(managed);
    try {
      const profile = await this.resolveVerifiedProfile(managed.profileId);
      managed.profileRevision = profile.revision;
      managed.profileName = profile.name;
      await this.hydrateColdSession(profile, managed);

      const initial = managed.projection;
      const previousState = initial.state;
      let nextProjection = initial;
      let offset = managed.eventOffset;
      let remainder: Uint8Array | undefined;
      let maxBytes = POLL_BYTES;
      // Drain the snapshot seen on the first page. New output belongs to the next refresh.
      let snapshot: ReturnType<typeof parseBridgePollOutput> | undefined;
      for (;;) {
        const result = await this.runSshCommand(
          profile,
          {
            command: buildBridgePollCommand({ sessionId: managed.sessionId, offset, maxBytes }),
            timeout_seconds: POLL_TIMEOUT_SECONDS,
          },
          { fallbackError: 'connection', allowTruncated: true },
        );
        if (this.disposed || managed.phase === 'retired') return false;
        if (result.truncated) {
          if (maxBytes <= 1024) throw new SshError('command');
          maxBytes = Math.floor(maxBytes / 2);
          continue;
        }
        const page = parseBridgePollOutput(result.stdout, {
          sessionId: managed.sessionId,
          engineId: managed.engineId,
          afterSeq: nextProjection.lastSeq,
          offset,
          maxBytes,
          remainder,
        });
        snapshot ??= page;
        for (const envelope of page.envelopes) {
          nextProjection = applyNormalizedEnvelope(nextProjection, envelope);
        }
        nextProjection = { ...nextProjection, lastSeq: page.lastSeq };
        offset += page.bytesRead;
        remainder = page.remainder;
        if (offset >= snapshot.totalBytes) break;
        if (!page.bytesRead) throw new SshError('command');
        maxBytes = Math.min(maxBytes, snapshot.totalBytes - offset);
      }
      if (
        managed.projection.activeTurnId !== initial.activeTurnId ||
        managed.projection.state !== initial.state
      ) {
        return false;
      }
      // Commit complete lines only. An incomplete tail is re-read on the next refresh.
      if (remainder.length && !isActiveLifecycleState(snapshot.state))
        throw new SshError('command');
      if (isActiveLifecycleState(snapshot.state)) {
        if (!isActiveLifecycleState(nextProjection.state))
          nextProjection = { ...nextProjection, state: snapshot.state };
      } else {
        nextProjection = {
          ...nextProjection,
          state: snapshot.state === 'idle' && nextProjection.lastError ? 'failed' : snapshot.state,
          activeTurnId: null,
          pendingInteractions: [],
        };
      }
      managed.eventOffset = offset - remainder.length;
      managed.projection = {
        ...nextProjection,
        permissionMode: managed.projection.permissionMode,
        reasoningEffort: managed.projection.reasoningEffort,
        queuedPrompts: managed.projection.queuedPrompts,
      };
      managed.alive = snapshot.alive;
      if (snapshot.supervisor) managed.supervisor = snapshot.supervisor;
      managed.phase = 'current';
      managed.errorCode =
        nextProjection.lastError?.code ??
        (nextProjection.state === 'failed' ? 'command' : undefined);
      managed.errorMessage = nextProjection.lastError?.message;

      syncBackgroundReplyTurn({
        turn: managed.backgroundTurn,
        projection: managed.projection,
        previousState,
        onApprovalDecision: (interactionId, decision) =>
          this.respondInteraction(managed, interactionId, { kind: decision }),
        onFinish: (outcome) => this.finishBackgroundTurn(managed, outcome),
      });
      this.patchHostSessionSummary(managed.profileId, managed.sessionId, {
        state: managed.projection.state,
        lastSeq: managed.projection.lastSeq,
        ...(managed.projection.externalSessionId
          ? { externalSessionId: managed.projection.externalSessionId }
          : {}),
        updatedAt: new Date().toISOString(),
      });
      this.emitSessionUpdate(managed);

      if (
        managed.projection.state === 'idle' &&
        managed.projection.queuedPrompts.length > 0 &&
        !managed.submitting
      ) {
        const [nextPrompt, ...remaining] = managed.projection.queuedPrompts;
        managed.projection = { ...managed.projection, queuedPrompts: remaining };
        this.emitSessionUpdate(managed);
        void this.sendPrompt(managed, nextPrompt, 'send').catch(() => {});
        return true;
      }

      if (isActiveLifecycleState(managed.projection.state)) {
        const waiting =
          managed.projection.state === 'awaiting-approval' ||
          managed.projection.state === 'awaiting-input';
        this.schedulePoll(managed, waiting ? WAITING_POLL_INTERVAL_MS : ACTIVE_POLL_INTERVAL_MS);
      }
      return !managed.errorCode;
    } catch (error) {
      if (this.disposed || managed.phase === 'retired') return false;
      managed.errorCode = error instanceof SshError ? error.code : 'connection';
      managed.errorMessage =
        managed.projection.lastError?.message ??
        (error instanceof Error ? error.message : undefined);
      if (managed.phase === 'loading') managed.phase = 'error';
      this.emitSessionUpdate(managed);
      return false;
    }
  }

  private schedulePoll(managed: ManagedSession, delayMs: number): void {
    if (this.disposed || managed.phase === 'retired') return;
    if (managed.refCount === 0 && !isActiveLifecycleState(managed.projection.state)) return;
    this.clearPollTimer(managed);
    managed.pollTimer = setTimeout(() => {
      managed.pollTimer = undefined;
      void this.pollSession(managed).catch(() => {});
    }, delayMs);
  }

  private clearPollTimer(managed: ManagedSession): void {
    if (!managed.pollTimer) return;
    clearTimeout(managed.pollTimer);
    managed.pollTimer = undefined;
  }

  private finishBackgroundTurn(
    managed: ManagedSession,
    outcome: 'completed' | 'failed' | 'cancelled',
  ): void {
    const turn = managed.backgroundTurn;
    if (!turn) return;
    managed.backgroundTurn = undefined;
    void turn.finish(outcome);
  }
}
