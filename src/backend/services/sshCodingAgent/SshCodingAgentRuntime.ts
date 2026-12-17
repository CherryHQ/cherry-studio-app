import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import type {
  BackgroundReplyLifecycle,
  BackgroundReplyMessage,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply/backgroundReplyTypes';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import {
  sshCodingAgentDraftKey,
  type SshCodingAgentConversation,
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
  buildBridgeDeleteSessionCommand,
  buildBridgeDispatchTurnCommand,
  buildBridgeInitSessionCommand,
  buildBridgeListSessionsCommand,
  buildBridgePollCommand,
  buildBridgeSendControlCommand,
  buildBridgeStopCommand,
  parseBridgeListSessionsOutput,
  parseBridgePollOutput,
} from './bridgeSupervisor';
import { getEngineDescriptor, listEngineSummaries } from './engineCatalog';
import { buildHostProbeCommand, parseHostProbeOutput } from './hostProbe';
import {
  applyNormalizedEnvelope,
  buildCancelControlPayload,
  buildInteractionControlPayload,
  buildPermissionModeControlPayload,
  buildPromptControlPayload,
  buildReasoningEffortControlPayload,
  buildSlashCommandControlPayload,
  createInitialSessionProjection,
  type SessionProjection,
} from './protocolAdapter';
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
  inFlightPoll?: Promise<void>;
  backgroundTurn?: BackgroundReplyTurn;
  listeners: Set<() => void>;
  cachedState?: SshCodingAgentConversationState;
};

function makeSafeId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function sessionKey(profileId: string, sessionId: string): string {
  return `${profileId}:${sessionId}`;
}

function toSessionStatus(
  state: SshCodingAgentLifecycleState,
): SshCodingAgentSessionStatus | undefined {
  switch (state) {
    case 'starting':
    case 'running':
      return 'running';
    case 'awaiting-approval':
      return 'awaiting-approval';
    case 'awaiting-input':
      return 'awaiting-input';
    case 'failed':
      return 'failed';
    default:
      return undefined;
  }
}

function toBackgroundReplyMessage(projection: SessionProjection): BackgroundReplyMessage {
  let latestAssistant: SessionProjection['messages'][number] | undefined;
  for (let index = projection.messages.length - 1; index >= 0; index -= 1) {
    const candidate = projection.messages[index];
    if (candidate.role === 'assistant') {
      latestAssistant = candidate;
      break;
    }
  }
  if (!latestAssistant) return { parts: [] };
  const parts: BackgroundReplyMessage['parts'] = latestAssistant.parts.flatMap((part) => {
    if (part.type === 'text') return [{ type: 'text' as const, text: part.text }];
    if (part.type === 'reasoning') return [{ type: 'reasoning' as const, text: part.text }];
    const tool = latestAssistant.tools.find((item) => item.id === part.toolId);
    if (!tool) return [];
    return [
      {
        type: 'dynamic-tool' as const,
        toolName: tool.name,
        toolCallId: tool.id,
        state:
          tool.state === 'failed'
            ? ('output-error' as const)
            : tool.state === 'completed'
              ? ('output-available' as const)
              : ('input-available' as const),
        input: tool.input,
        ...(tool.state === 'failed'
          ? { errorText: tool.errorText ?? '' }
          : tool.state === 'completed'
            ? { output: tool.output }
            : {}),
      },
    ];
  });
  return { parts };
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

function formatHostLabel(profile: SshProfile): string {
  return `${profile.username}@${profile.host}:${profile.port}`;
}

function buildConversationState(managed: ManagedSession): SshCodingAgentConversationState {
  if (!managed.cachedState) {
    managed.cachedState = {
      phase: managed.phase,
      profileId: managed.profileId,
      profileName: managed.profileName,
      sessionId: managed.sessionId,
      engineId: managed.engineId,
      workingDirectory: managed.projection.workingDirectory,
      supervisor: managed.supervisor,
      permissionMode: managed.projection.permissionMode,
      ...(managed.projection.reasoningEffort
        ? { reasoningEffort: managed.projection.reasoningEffort }
        : {}),
      ...(managed.projection.modelName ? { modelName: managed.projection.modelName } : {}),
      lifecycleState: managed.projection.state,
      alive: managed.alive,
      lastSeq: managed.projection.lastSeq,
      messages: managed.projection.messages,
      pendingInteractions: managed.projection.pendingInteractions,
      queuedPrompts: managed.projection.queuedPrompts,
      slashCommands: managed.projection.slashCommands,
      submitting: managed.submitting,
      ...(managed.errorCode ? { errorCode: managed.errorCode } : {}),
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
    if (!text) {
      this.drafts.delete(draftKey);
      return;
    }
    this.drafts.delete(draftKey);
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
    const host = this.hosts.get(profileId);
    const summary = host?.sessions.find((item) => item.sessionId === sessionId);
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
    const customArgv = options?.customAcpCommand?.trim()
      ? tokenizeCommandArgv(options.customAcpCommand)
      : [];
    const customAcpBinary = customArgv[0];

    const existing = this.hosts.get(profileId);
    this.setHostSnapshot({
      profileId: profile.id,
      profileRevision: profile.revision,
      profileName: profile.name,
      hostLabel: formatHostLabel(profile),
      probeState: 'probing',
      report: existing?.profileRevision === profile.revision ? existing.report : null,
      sessions: existing?.profileRevision === profile.revision ? existing.sessions : [],
    });

    try {
      const command = buildHostProbeCommand({ workingDirectory, customAcpBinary });
      const result = await this.executeSerialized(
        profile,
        { command, cwd: workingDirectory, timeout_seconds: PROBE_TIMEOUT_SECONDS },
        signal,
      );
      if (result.state !== 'exited' || result.error) {
        throw new SshError(result.error ?? 'command');
      }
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

      this.setHostSnapshot({
        profileId: profile.id,
        profileRevision: profile.revision,
        profileName: profile.name,
        hostLabel: formatHostLabel(profile),
        probeState: 'ready',
        report,
        sessions,
      });
      return report;
    } catch (error) {
      const errorCode = error instanceof SshError ? error.code : 'connection';
      const current = this.hosts.get(profileId);
      this.setHostSnapshot({
        profileId: profile.id,
        profileRevision: profile.revision,
        profileName: profile.name,
        hostLabel: formatHostLabel(profile),
        probeState: 'error',
        report: current?.profileRevision === profile.revision ? current.report : null,
        sessions: current?.profileRevision === profile.revision ? current.sessions : [],
        errorCode,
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
    const current = this.hosts.get(profileId);
    this.setHostSnapshot({
      profileId: profile.id,
      profileRevision: profile.revision,
      profileName: profile.name,
      hostLabel: formatHostLabel(profile),
      probeState: current?.profileRevision === profile.revision ? current.probeState : 'idle',
      report: current?.profileRevision === profile.revision ? current.report : null,
      sessions,
    });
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
    const permissionMode: SshCodingAgentPermissionMode = input.permissionMode ?? 'ask';
    const customAcpArgv =
      input.engineId === 'acp'
        ? validateCustomAcpArgv(tokenizeCommandArgv(input.customAcpCommand ?? ''))
        : undefined;
    const sessionId = makeSafeId('ca');
    const createdAt = new Date().toISOString();
    const descriptor = getEngineDescriptor(input.engineId);
    const title = input.title?.trim() || `${descriptor.displayName} · ${profile.name}`;

    const command = buildBridgeInitSessionCommand({
      sessionId,
      engineId: input.engineId,
      workingDirectory,
      permissionMode,
      reasoningEffort: input.reasoningEffort,
      customAcpArgv,
      title,
      createdAt,
    });

    const result = await this.executeSerialized(
      profile,
      { command, cwd: workingDirectory, timeout_seconds: CONTROL_TIMEOUT_SECONDS },
      signal,
    );
    if (result.state !== 'exited' || result.error || (result.exitCode ?? 0) !== 0) {
      throw new SshError(result.error ?? 'command');
    }

    const supervisor: SshCodingAgentSupervisorKind = result.stdout.includes('SUPERVISOR|tmux')
      ? 'tmux'
      : 'nohup';
    const summary: SshCodingAgentSessionSummary = {
      profileId: profile.id,
      sessionId,
      engineId: input.engineId,
      workingDirectory,
      supervisor,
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

    const current = this.hosts.get(profile.id);
    const nextSessions = [
      summary,
      ...(current?.sessions.filter((item) => item.sessionId !== sessionId) ?? []),
    ];
    this.setHostSnapshot({
      profileId: profile.id,
      profileRevision: profile.revision,
      profileName: profile.name,
      hostLabel: formatHostLabel(profile),
      probeState: current?.profileRevision === profile.revision ? current.probeState : 'idle',
      report: current?.profileRevision === profile.revision ? current.report : null,
      sessions: nextSessions,
    });
    return summary;
  };

  stopSession = async (profileId: string, sessionId: string, force = false): Promise<void> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    const command = buildBridgeStopCommand({ sessionId, force });
    await this.executeSerialized(profile, {
      command,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    const key = sessionKey(profileId, sessionId);
    const managed = this.sessions.get(key);
    if (managed) {
      managed.alive = false;
      managed.projection = {
        ...managed.projection,
        state: force ? 'stopped' : 'idle',
        activeTurnId: null,
        pendingInteractions: [],
      };
      this.finishBackgroundTurn(managed, 'cancelled');
      this.emitSessionUpdate(managed);
    }
    this.patchHostSessionSummary(profileId, sessionId, {
      state: force ? 'stopped' : 'idle',
      updatedAt: new Date().toISOString(),
    });
  };

  deleteSession = async (profileId: string, sessionId: string): Promise<void> => {
    const profile = await this.resolveVerifiedProfile(profileId);
    const command = buildBridgeDeleteSessionCommand({ sessionId });
    const result = await this.executeSerialized(profile, {
      command,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    if (result.state !== 'exited' || result.error) {
      throw new SshError(result.error ?? 'command');
    }
    const key = sessionKey(profileId, sessionId);
    const managed = this.sessions.get(key);
    if (managed) {
      this.clearPollTimer(managed);
      managed.backgroundTurn?.retire();
      managed.backgroundTurn = undefined;
      managed.alive = false;
      managed.phase = 'retired';
      this.emitSessionUpdate(managed);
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
      const permissionMode = summary?.permissionMode ?? 'ask';
      const probedEngine = host?.report?.engines.find((item) => item.engineId === engineId);
      managed = {
        profileId,
        profileRevision: host?.profileRevision ?? '',
        profileName: host?.profileName ?? profileId,
        sessionId,
        engineId,
        workingDirectory,
        supervisor: summary?.supervisor ?? 'nohup',
        binaryPath: probedEngine?.binaryPath ?? undefined,
        customAcpArgv: this.sessionCustomArgv.get(key),
        projection: createInitialSessionProjection({
          sessionId,
          engineId,
          workingDirectory,
          permissionMode,
          reasoningEffort: summary?.reasoningEffort,
          externalSessionId: summary?.externalSessionId,
        }),
        phase: 'loading',
        hydrated: Boolean(summary),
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
      setPermissionMode: (mode) => this.updatePermissionMode(sessionRef, mode),
      setReasoningEffort: (effort) => this.updateReasoningEffort(sessionRef, effort),
      dispose: () => {
        if (released) return;
        released = true;
        sessionRef.refCount = Math.max(0, sessionRef.refCount - 1);
        if (sessionRef.refCount === 0 && !this.isSessionActive(sessionRef)) {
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
      this.clearPollTimer(managed);
      managed.backgroundTurn?.retire();
      managed.backgroundTurn = undefined;
      managed.phase = 'retired';
      this.emitSessionUpdate(managed);
      managed.listeners.clear();
    }
    this.sessions.clear();
    this.hosts.clear();
    this.trackedHostsSnapshot = [];
    this.hostListeners.clear();
    this.statusListeners.clear();
    this.drafts.clear();
    this.sessionCustomArgv.clear();
  };

  private isSessionActive(managed: ManagedSession): boolean {
    const state = managed.projection.state;
    return (
      state === 'starting' ||
      state === 'running' ||
      state === 'awaiting-approval' ||
      state === 'awaiting-input'
    );
  }

  private async resolveVerifiedProfile(profileId: string): Promise<SshProfile> {
    if (this.disposed) throw new SshError('cancelled');
    if (!this.deps.ssh.isAvailable()) throw new SshError('unavailable');
    const profiles = await this.deps.profiles.list();
    const profile = profiles.find((item) => item.id === profileId);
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
    if (this.hosts.delete(profileId)) {
      this.publishHosts();
    }
  }

  private retireProfileSessions(profileId: string): void {
    for (const [key, managed] of this.sessions) {
      if (managed.profileId !== profileId) continue;
      this.clearPollTimer(managed);
      managed.backgroundTurn?.retire();
      managed.backgroundTurn = undefined;
      managed.phase = 'retired';
      this.emitSessionUpdate(managed);
      this.sessions.delete(key);
    }
  }

  private setHostSnapshot(snapshot: SshCodingAgentHostSnapshot): void {
    this.hosts.set(snapshot.profileId, snapshot);
    this.publishHosts();
  }

  private publishHosts(): void {
    this.trackedHostsSnapshot = [...this.hosts.values()];
    for (const listener of this.hostListeners) {
      try {
        listener();
      } catch {
        // Host listeners never block runtime state updates.
      }
    }
  }

  private patchHostSessionSummary(
    profileId: string,
    sessionId: string,
    patch: Partial<SshCodingAgentSessionSummary>,
  ): void {
    const host = this.hosts.get(profileId);
    if (!host) return;
    let changed = false;
    const nextSessions = host.sessions.map((item) => {
      if (item.sessionId !== sessionId) return item;
      changed = true;
      return { ...item, ...patch };
    });
    if (!changed) return;
    this.setHostSnapshot({ ...host, sessions: nextSessions });
  }

  private emitSessionUpdate(managed: ManagedSession): void {
    managed.cachedState = undefined;
    for (const listener of managed.listeners) {
      try {
        listener();
      } catch {
        // Individual UI observers cannot break session projection updates.
      }
    }
    const statusSet = this.statusListeners.get(sessionKey(managed.profileId, managed.sessionId));
    if (statusSet) {
      for (const listener of statusSet) {
        try {
          listener();
        } catch {
          // Status listeners remain isolated.
        }
      }
    }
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
    void run.finally(() => {
      if (this.profileQueues.get(profile.id) === run) {
        this.profileQueues.delete(profile.id);
      }
    });
    return run;
  }

  private async fetchSessionsForProfile(
    profile: SshProfile,
    signal?: AbortSignal,
  ): Promise<readonly SshCodingAgentSessionSummary[]> {
    const command = buildBridgeListSessionsCommand();
    const result = await this.executeSerialized(
      profile,
      { command, timeout_seconds: POLL_TIMEOUT_SECONDS },
      signal,
    );
    if (result.state !== 'exited' || result.error) {
      throw new SshError(result.error ?? 'command');
    }
    const remote = parseBridgeListSessionsOutput(result.stdout);
    return remote.map((entry) => {
      if (entry.customAcpArgv) {
        this.sessionCustomArgv.set(sessionKey(profile.id, entry.sessionId), entry.customAcpArgv);
      }
      const { customAcpArgv: _ignored, ...rest } = entry;
      return {
        ...rest,
        profileId: profile.id,
      };
    });
  }

  private async sendPrompt(
    managed: ManagedSession,
    rawText: string,
    mode: SshCodingAgentSendMode,
  ): Promise<void> {
    const text = rawText.trim();
    if (!text) return;
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    managed.profileRevision = profile.revision;
    managed.profileName = profile.name;
    managed.submitting = true;
    managed.errorCode = undefined;
    managed.errorMessage = undefined;
    this.emitSessionUpdate(managed);

    try {
      const requestId = makeSafeId('req');
      const isSlash = text.startsWith('/');
      const currentlyRunning = this.isSessionActive(managed);

      if (currentlyRunning && mode === 'queue') {
        const payload = buildPromptControlPayload({
          requestId,
          text,
          mode: 'queue',
          permissionMode: managed.projection.permissionMode,
          reasoningEffort: managed.projection.reasoningEffort,
        });
        const control = buildBridgeSendControlCommand({ sessionId: managed.sessionId, payload });
        await this.executeSerialized(profile, {
          command: control.command,
          stdin: control.stdin,
          timeout_seconds: CONTROL_TIMEOUT_SECONDS,
        });
        managed.projection = {
          ...managed.projection,
          queuedPrompts: [...managed.projection.queuedPrompts, text],
        };
        managed.submitting = false;
        this.emitSessionUpdate(managed);
        return;
      }

      if (currentlyRunning && mode === 'steer') {
        const spaceIndex = text.search(/\s/);
        const slashCommand = spaceIndex === -1 ? text : text.slice(0, spaceIndex);
        const slashArgs =
          spaceIndex === -1 ? undefined : text.slice(spaceIndex + 1).trim() || undefined;
        const payload = isSlash
          ? buildSlashCommandControlPayload(requestId, slashCommand, slashArgs)
          : buildPromptControlPayload({
              requestId,
              text,
              mode: 'steer',
              permissionMode: managed.projection.permissionMode,
              reasoningEffort: managed.projection.reasoningEffort,
            });
        const control = buildBridgeSendControlCommand({ sessionId: managed.sessionId, payload });
        await this.executeSerialized(profile, {
          command: control.command,
          stdin: control.stdin,
          timeout_seconds: CONTROL_TIMEOUT_SECONDS,
        });
        managed.submitting = false;
        this.emitSessionUpdate(managed);
        this.schedulePoll(managed, 300);
        return;
      }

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

      const result = await this.executeSerialized(profile, {
        command: dispatch.command,
        stdin: dispatch.stdin,
        cwd: managed.projection.workingDirectory,
        timeout_seconds: CONTROL_TIMEOUT_SECONDS,
      });
      if (result.state !== 'exited' || result.error || (result.exitCode ?? 0) !== 0) {
        throw new SshError(result.error ?? 'command');
      }

      managed.phase = 'current';
      managed.alive = true;
      managed.submitting = false;
      managed.projection = {
        ...managed.projection,
        state: 'running',
        activeTurnId: turnId,
      };
      this.startBackgroundTurn(managed, text);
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
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    const requestId = makeSafeId('cancel');
    const control = buildBridgeSendControlCommand({
      sessionId: managed.sessionId,
      payload: buildCancelControlPayload(requestId, 'user-cancelled'),
    });
    await this.executeSerialized(profile, {
      command: control.command,
      stdin: control.stdin,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    }).catch(() => {});
    await this.stopSession(managed.profileId, managed.sessionId, false);
  }

  private async respondInteraction(
    managed: ManagedSession,
    interactionId: string,
    response: SshCodingAgentInteractionResponse,
  ): Promise<void> {
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    const requestId = makeSafeId('resp');
    const control = buildBridgeSendControlCommand({
      sessionId: managed.sessionId,
      payload: buildInteractionControlPayload({ requestId, interactionId, response }),
    });
    const result = await this.executeSerialized(profile, {
      command: control.command,
      stdin: control.stdin,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
    if (result.state !== 'exited' || result.error) {
      throw new SshError(result.error ?? 'command');
    }
    // Remove the resolved interaction locally without advancing the remote `events.ndjson` cursor.
    const remainingInteractions = managed.projection.pendingInteractions.filter(
      (item) => item.id !== interactionId,
    );
    const nextState: SshCodingAgentLifecycleState =
      remainingInteractions.length === 0 &&
      (managed.projection.state === 'awaiting-approval' ||
        managed.projection.state === 'awaiting-input')
        ? 'running'
        : managed.projection.state;
    managed.projection = {
      ...managed.projection,
      pendingInteractions: remainingInteractions,
      state: nextState,
    };
    managed.backgroundTurn?.setInteraction(undefined);
    this.emitSessionUpdate(managed);
    this.schedulePoll(managed, 300);
  }

  private async updatePermissionMode(
    managed: ManagedSession,
    permissionMode: SshCodingAgentPermissionMode,
  ): Promise<void> {
    managed.projection = { ...managed.projection, permissionMode };
    this.patchHostSessionSummary(managed.profileId, managed.sessionId, { permissionMode });
    this.emitSessionUpdate(managed);
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    const control = buildBridgeSendControlCommand({
      sessionId: managed.sessionId,
      payload: buildPermissionModeControlPayload(makeSafeId('perm'), permissionMode),
    });
    await this.executeSerialized(profile, {
      command: control.command,
      stdin: control.stdin,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
  }

  private async updateReasoningEffort(
    managed: ManagedSession,
    reasoningEffort: SshCodingAgentReasoningEffort,
  ): Promise<void> {
    managed.projection = { ...managed.projection, reasoningEffort };
    this.patchHostSessionSummary(managed.profileId, managed.sessionId, { reasoningEffort });
    this.emitSessionUpdate(managed);
    const profile = await this.resolveVerifiedProfile(managed.profileId);
    const control = buildBridgeSendControlCommand({
      sessionId: managed.sessionId,
      payload: buildReasoningEffortControlPayload(makeSafeId('effort'), reasoningEffort),
    });
    await this.executeSerialized(profile, {
      command: control.command,
      stdin: control.stdin,
      timeout_seconds: CONTROL_TIMEOUT_SECONDS,
    });
  }

  private pollSession(managed: ManagedSession): Promise<void> {
    if (this.disposed || managed.phase === 'retired') return Promise.resolve();
    if (managed.inFlightPoll) return managed.inFlightPoll;
    const run = this.runPollSession(managed).finally(() => {
      if (managed.inFlightPoll === run) {
        managed.inFlightPoll = undefined;
      }
    });
    managed.inFlightPoll = run;
    return run;
  }

  private async runPollSession(managed: ManagedSession): Promise<void> {
    this.clearPollTimer(managed);

    try {
      const profile = await this.resolveVerifiedProfile(managed.profileId);
      managed.profileRevision = profile.revision;
      managed.profileName = profile.name;

      // Hydrate engine metadata once if opened directly from a deep link before host listing.
      if (!managed.hydrated) {
        const discovered = await this.fetchSessionsForProfile(profile).catch(() => null);
        if (discovered !== null) {
          managed.hydrated = true;
          const existingHost = this.hosts.get(profile.id);
          this.setHostSnapshot({
            profileId: profile.id,
            profileRevision: profile.revision,
            profileName: profile.name,
            hostLabel: formatHostLabel(profile),
            probeState:
              existingHost?.profileRevision === profile.revision ? existingHost.probeState : 'idle',
            report: existingHost?.profileRevision === profile.revision ? existingHost.report : null,
            sessions: discovered,
          });
          const match = discovered.find((item) => item.sessionId === managed.sessionId);
          if (match) {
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
        }
      }

      const command = buildBridgePollCommand({
        sessionId: managed.sessionId,
        afterSeq: managed.projection.lastSeq,
      });
      const result = await this.executeSerialized(profile, {
        command,
        timeout_seconds: POLL_TIMEOUT_SECONDS,
      });
      if (result.state !== 'exited' || result.error) {
        throw new SshError(result.error ?? 'connection');
      }

      const poll = parseBridgePollOutput(result.stdout, {
        sessionId: managed.sessionId,
        engineId: managed.engineId,
        afterSeq: managed.projection.lastSeq,
      });

      const previousState = managed.projection.state;
      let nextProjection = managed.projection;
      for (const envelope of poll.envelopes) {
        nextProjection = applyNormalizedEnvelope(nextProjection, envelope);
      }
      if (poll.lastSeq > nextProjection.lastSeq) {
        nextProjection = { ...nextProjection, lastSeq: poll.lastSeq };
      }
      if (poll.state === 'failed' || poll.state === 'stopped') {
        nextProjection = { ...nextProjection, state: poll.state, activeTurnId: null };
      } else if (poll.state === 'idle' && nextProjection.state === 'running' && !poll.alive) {
        nextProjection = { ...nextProjection, state: 'idle', activeTurnId: null };
      }

      managed.projection = nextProjection;
      managed.alive = poll.alive;
      if (poll.supervisor) managed.supervisor = poll.supervisor;
      managed.phase = 'current';
      managed.errorCode = undefined;
      managed.errorMessage = undefined;

      this.syncBackgroundTurn(managed, previousState);
      this.patchHostSessionSummary(managed.profileId, managed.sessionId, {
        state: managed.projection.state,
        lastSeq: managed.projection.lastSeq,
        ...(managed.projection.externalSessionId
          ? { externalSessionId: managed.projection.externalSessionId }
          : {}),
        updatedAt: new Date().toISOString(),
      });
      this.emitSessionUpdate(managed);

      // Drain queued prompts once the active turn finishes cleanly.
      if (
        managed.projection.state === 'idle' &&
        managed.projection.queuedPrompts.length > 0 &&
        !managed.submitting
      ) {
        const [nextPrompt, ...remaining] = managed.projection.queuedPrompts;
        managed.projection = { ...managed.projection, queuedPrompts: remaining };
        this.emitSessionUpdate(managed);
        void this.sendPrompt(managed, nextPrompt, 'send').catch(() => {});
        return;
      }

      if (poll.truncated) {
        this.schedulePoll(managed, 150);
      } else if (this.isSessionActive(managed)) {
        const interval =
          managed.projection.state === 'awaiting-approval' ||
          managed.projection.state === 'awaiting-input'
            ? WAITING_POLL_INTERVAL_MS
            : ACTIVE_POLL_INTERVAL_MS;
        this.schedulePoll(managed, interval);
      }
    } catch (error) {
      if (this.disposed || managed.phase === 'retired') return;
      managed.errorCode = error instanceof SshError ? error.code : 'connection';
      managed.errorMessage = error instanceof Error ? error.message : undefined;
      if (managed.phase === 'loading') {
        managed.phase = 'error';
      }
      this.emitSessionUpdate(managed);
    }
  }

  private schedulePoll(managed: ManagedSession, delayMs: number): void {
    if (this.disposed || managed.phase === 'retired') return;
    if (managed.refCount === 0 && !this.isSessionActive(managed)) return;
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

  private startBackgroundTurn(managed: ManagedSession, promptTitle: string): void {
    const replies = this.deps.backgroundReplies;
    if (!replies) return;
    managed.backgroundTurn?.retire();
    const descriptor = getEngineDescriptor(managed.engineId);
    managed.backgroundTurn = replies.startTurn({
      sshProfileId: managed.profileId,
      agentId: managed.engineId,
      agentName: `${descriptor.displayName} · ${managed.profileName}`,
      sessionId: managed.sessionId,
      sessionTitle: promptTitle.slice(0, 80),
      onInterrupt: () => {
        void this.cancelTurn(managed).catch(() => {});
      },
    });
  }

  private syncBackgroundTurn(
    managed: ManagedSession,
    previousState: SshCodingAgentLifecycleState,
  ): void {
    const turn = managed.backgroundTurn;
    if (!turn) return;
    const state = managed.projection.state;
    const message = toBackgroundReplyMessage(managed.projection);
    const pending = managed.projection.pendingInteractions[0];

    if (pending) {
      if (pending.kind === 'approval') {
        turn.setInteraction({
          kind: 'approval',
          id: pending.id,
          title: pending.title,
          respond: (decision) => this.respondInteraction(managed, pending.id, { kind: decision }),
        });
        turn.awaitApproval(message, undefined, pending.id);
      } else {
        turn.setInteraction(undefined);
        turn.awaitApproval(message, 'question', pending.id);
      }
      return;
    }

    turn.setInteraction(undefined);

    if (state === 'running' || state === 'starting') {
      turn.update(message);
      return;
    }

    if (
      previousState === 'running' ||
      previousState === 'starting' ||
      previousState === 'awaiting-approval' ||
      previousState === 'awaiting-input'
    ) {
      if (state === 'failed') {
        this.finishBackgroundTurn(managed, 'failed');
      } else if (state === 'stopped') {
        this.finishBackgroundTurn(managed, 'cancelled');
      } else {
        this.finishBackgroundTurn(managed, 'completed');
      }
    }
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
