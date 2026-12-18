import { loggerService } from '@logger';
import { toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as z from 'zod';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import type { AgentService } from '@/backend/data/services/AgentService';
import {
  SshProfileService,
  sshProfileService,
  toSshProfile,
} from '@/backend/data/services/SshProfileService';
import { createAgentData } from '@/backend/services/agents/agentData';
import type {
  KeepAliveLease,
  KeepAliveSource,
} from '@/backend/services/keepAlive/KeepAliveCoordinator';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { ResolvedFile } from '@/shared/contracts/file';
import type {
  DefaultSshFailure,
  DefaultSshNotice,
  SshHostProbe,
  SshModule,
} from '@/shared/contracts/ssh';
import { profileScopedName } from '@/shared/data/activeProfile';
import {
  DEFAULT_SSH_AI_PERMISSIONS,
  SaveSshProfileSchema,
  SshCommandInputSchema,
  SshFileRequestSchema,
  SshFilePathSchema,
  getSshCredentialSchema,
  SshError,
  SshDownloadError,
  SshErrorCodeSchema,
  SshReferenceSchema,
  type SaveSshProfile,
  type SshCommandResult,
  type SshCommandInput,
  type SshFileRequest,
  type SshFileResult,
  type SshAuthenticationRequest,
  type SshTransferProgress,
  type SshOutput,
  type SshProfile,
  type SshReference,
  type SshTarget,
} from '@/shared/data/types/ssh';

import { getSshNative, type SshNativeOptions } from '../../../../modules/ssh';
import {
  cacheSshPreview,
  createSshStagingFile,
  importSshDownload,
  stageSshUpload,
} from './sshFileStorage';

const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const logger = loggerService.withContext('SshRuntime');
const secretKey = (id: string) => profileScopedName(`ssh-secret.${id}`);
const createNativeResultSchema = () =>
  z.object({
    state: z.enum(['not-started', 'exited', 'unknown', 'probed', 'completed']),
    stdout: z.string().max(350000),
    stderr: z.string().max(350000),
    stdoutBytes: z.number().int().nonnegative().nullable(),
    stderrBytes: z.number().int().nonnegative().nullable(),
    exitCode: z.number().int().nullable(),
    truncated: z.boolean(),
    fingerprint: z.string().max(100),
    error: z.union([z.literal(''), SshErrorCodeSchema]),
    path: z.string().max(6000).optional(),
    entries: z
      .array(
        z.object({
          name: z.string().max(6000),
          type: z.enum(['directory', 'file', 'symlink', 'other']),
          size: z.number().nonnegative().nullable(),
          modifiedAt: z.number().nonnegative().nullable(),
        }),
      )
      .max(500)
      .optional(),
    content: z.string().max(350000).optional(),
    bytes: z.number().int().nonnegative().optional(),
    diagnostics: z
      .object({
        phase: z.enum(['connect', 'handshake', 'authentication', 'command', 'sftp', 'transfer']),
        code: z.number().int(),
        hostKeyType: z.number().int(),
        keyExchange: z.string().max(256),
        cipher: z.string().max(256),
        authenticationMethods: z.string().max(512),
        reused: z.boolean(),
      })
      .optional(),
  });
let nativeResultSchema: ReturnType<typeof createNativeResultSchema> | undefined;
const getNativeResultSchema = () => (nativeResultSchema ??= createNativeResultSchema());
type NativeResult = z.infer<ReturnType<typeof createNativeResultSchema>>;
type ActiveRun = {
  profileId: string;
  sessionId?: string;
  cancel(): void;
  settled: Promise<unknown>;
};
type AgentAccess = { sessionId: string; target: SshTarget };
type SshOperation = Partial<
  Pick<
    SshNativeOptions,
    | 'operation'
    | 'command'
    | 'cwd'
    | 'stdin'
    | 'path'
    | 'localPath'
    | 'content'
    | 'overwrite'
    | 'timeoutMs'
  >
>;
const SYSTEM_QUERY =
  /^(?:pwd|whoami|id|uptime|uname(?: -[asnrvm]+)?|df(?: -[hkPT]+)?|free(?: -[hkmgt]+)?)$/;
const SERVICE_QUERY =
  /^systemctl (?:--no-pager )?(?:is-active|is-failed|is-enabled|status) [A-Za-z0-9][A-Za-z0-9_.@-]*(?: --no-pager)?$/;
const DIRECTORY_QUERY = /^ls(?: -[alh]+)?$/;

function requiredAiPermission(operation: SshOperation, remoteDirectory: string) {
  if (operation.operation === 'list' || operation.operation === 'read') return 'read';
  const { command, cwd = remoteDirectory, stdin } = operation;
  if (
    operation.operation === 'exec' &&
    command &&
    !stdin &&
    cwd === remoteDirectory &&
    (SYSTEM_QUERY.test(command) || SERVICE_QUERY.test(command) || DIRECTORY_QUERY.test(command))
  )
    return 'read';
  return 'writeAndExecute';
}

const decode = (value: string) => new TextDecoder().decode(toByteArray(value));
const poolKey = (reference: SshReference) => `${reference.id}:${reference.revision}`;
const createAuthenticationEventSchema = () =>
  z.object({
    challenge: z.string().min(1).max(20),
    name: z.string().max(1400),
    instruction: z.string().max(5500),
    waitMs: z.number().int().min(1).max(120000),
    prompts: z
      .array(z.object({ text: z.string().max(1400), echo: z.boolean() }))
      .min(1)
      .max(8),
  });
let authenticationEventSchema: ReturnType<typeof createAuthenticationEventSchema> | undefined;
const getAuthenticationEventSchema = () =>
  (authenticationEventSchema ??= createAuthenticationEventSchema());
const sameReference = (a: SshReference, b: SshReference) =>
  a.id === b.id && a.revision === b.revision;

@Injectable('SshRuntime')
@DependsOn(['DbService', 'KeepAliveCoordinator'])
@ServicePhase(Phase.PostReady)
@AppStatePolicy('continue')
export class SshRuntime extends BaseService implements SshModule {
  private readonly lifetime = new AbortController();
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private readonly active = new Set<ActiveRun>();
  private readonly probes = new Map<
    string,
    { reference: SshReference; fingerprint: string; expiresAt: number }
  >();
  /** Null is an explicit draft choice that suppresses the Agent default. */
  private readonly targets = new Map<string, SshTarget | null>();
  private readonly listeners = new Set<() => void>();
  private defaultTargetNotices: readonly DefaultSshNotice[] = [];
  private readonly defaultTargetListeners = new Set<() => void>();
  private readonly transfers = new Set<ActiveRun>();
  private authenticationRequests: readonly SshAuthenticationRequest[] = [];
  private readonly authenticationListeners = new Set<() => void>();
  private readonly authenticationResponders = new Map<
    string,
    (responses: readonly string[] | null) => void
  >();
  private maintenance: ReturnType<typeof setTimeout> | undefined;
  private maintenancePending: Promise<unknown> | undefined;

  constructor(
    // Keep managed-file operations alive until the runtime drains, even though profiles use MMKV.
    database: DbService,
    private readonly keepAlive: KeepAliveSource,
    private readonly profiles: SshProfileService = sshProfileService,
    private readonly agents: Pick<
      AgentService,
      'getDefaultSshProfileId' | 'clearDefaultSshProfile' | 'clearDefaultSshProfiles'
    > = createAgentData(database),
  ) {
    super();
  }

  isAvailable = () => !!getSshNative();
  hasPendingStorageWork = () => this.queued > 0 || this.active.size > 0 || this.transfers.size > 0;
  getAuthenticationRequests = () => this.authenticationRequests;
  subscribeAuthentication = (listener: () => void) => {
    this.authenticationListeners.add(listener);
    return () => {
      this.authenticationListeners.delete(listener);
    };
  };
  respondAuthentication = (id: string, responses: readonly string[] | null) => {
    const request = this.authenticationRequests.find((item) => item.id === id);
    if (!request) return;
    if (
      responses &&
      (responses.length !== request.prompts.length ||
        responses.some(
          (value) => value.includes('\0') || new TextEncoder().encode(value).length > 4096,
        ))
    )
      throw new SshError('invalid-input');
    this.authenticationResponders.get(id)?.(responses);
    this.removeAuthentication(id);
  };
  private notifyAuthentication() {
    for (const listener of this.authenticationListeners) {
      try {
        listener();
      } catch {
        /* Observers do not own authentication. */
      }
    }
  }
  private removeAuthentication(id: string) {
    this.authenticationResponders.delete(id);
    const remaining = this.authenticationRequests.filter((item) => item.id !== id);
    if (remaining.length === this.authenticationRequests.length) return;
    this.authenticationRequests = remaining;
    this.notifyAuthentication();
  }
  private scheduleMaintenance() {
    if (this.maintenance || this.maintenancePending || this.lifetime.signal.aborted) return;
    this.maintenance = setTimeout(() => {
      this.maintenance = undefined;
      const native = getSshNative();
      if (!native || this.lifetime.signal.aborted) return;
      this.maintenancePending = native
        .maintain()
        .then((count) => {
          this.maintenancePending = undefined;
          if (count > 0) this.scheduleMaintenance();
        })
        .catch(() => {
          this.maintenancePending = undefined;
        });
    }, 15000);
  }
  getTarget = (sessionId: string) => this.targets.get(sessionId) ?? null;
  isTargetCleared = (sessionId: string) => this.targets.get(sessionId) === null;
  subscribeTargets = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notifyTargets() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* A view cannot undo a revocation. */
      }
    }
  }
  getDefaultTargetNotices = () => this.defaultTargetNotices;
  subscribeDefaultTargetNotices = (listener: () => void) => {
    this.defaultTargetListeners.add(listener);
    return () => {
      this.defaultTargetListeners.delete(listener);
    };
  };
  private notifyDefaultTargetNotices() {
    for (const listener of this.defaultTargetListeners) {
      try {
        listener();
      } catch {
        /* Observers do not own persisted defaults. */
      }
    }
  }
  takeDefaultTargetNotice = (id: string) => {
    const notice = this.defaultTargetNotices.find((item) => item.id === id);
    if (notice) {
      this.defaultTargetNotices = this.defaultTargetNotices.filter((item) => item !== notice);
      this.notifyDefaultTargetNotices();
    }
    return notice;
  };

  private async clearAgentDefault(agentId: string, profileId: string, reason: DefaultSshFailure) {
    let detached = false;
    for (const [contextId, target] of this.targets) {
      if (target?.defaultAgentId === agentId && target.profile.id === profileId) {
        this.clearActiveTargetState(contextId);
        detached = true;
      }
    }
    if (detached) this.notifyTargets();
    if (!(await this.agents.clearDefaultSshProfile(agentId, profileId))) return;
    this.publishDefaultTargetNotice(reason);
  }

  private publishDefaultTargetNotice(reason: DefaultSshFailure) {
    this.defaultTargetNotices = [
      ...this.defaultTargetNotices.slice(-15),
      { id: randomUUID(), reason },
    ];
    this.notifyDefaultTargetNotices();
  }

  private async clearRevokedDefaults(profileId: string, reason: DefaultSshFailure) {
    try {
      if (await this.agents.clearDefaultSshProfiles(profileId)) {
        this.publishDefaultTargetNotice(reason);
      }
    } catch (error) {
      // Profile storage has already committed. Draft preparation can retry the cleanup.
      logger.warn('Could not clear the Agent SSH defaults', error as Error, { profileId });
    }
  }
  private changed() {
    publishDataApiChanges(['/ssh-profiles']);
  }
  private assertActive() {
    if (this.lifetime.signal.aborted) throw new SshError('cancelled');
    storageMutationGate.assertWritable();
  }
  /** Serialize storage and operation admission, never a running command. */
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    if (this.queued >= 16) return Promise.reject(new SshError('busy'));
    this.queued++;
    const result = this.tail
      .catch(() => {})
      .then(() => {
        this.assertActive();
        return work();
      });
    this.tail = result.finally(() => {
      this.queued--;
    });
    // Keep a rejected queue tail handled even if its caller only observes result.
    void this.tail.catch(() => {});
    return result;
  }
  private invalidate(profileId: string, replacement?: SshProfile) {
    for (const run of this.active) if (run.profileId === profileId) run.cancel();
    for (const run of this.transfers) if (run.profileId === profileId) run.cancel();
    for (const [sessionId, target] of this.targets) {
      if (target?.profile.id !== profileId) continue;
      if (replacement)
        this.targets.set(sessionId, this.newTarget(replacement, target.defaultAgentId));
      else if (sessionId.startsWith('draft:') && !target.defaultAgentId)
        this.targets.set(sessionId, null);
      else this.targets.delete(sessionId);
    }
    for (const [token, probe] of this.probes)
      if (probe.reference.id === profileId) this.probes.delete(token);
    this.notifyTargets();
  }
  private async removeSecret(reference: string) {
    await SecureStore.deleteItemAsync(secretKey(reference), STORAGE_OPTIONS).catch(() => {});
  }

  save = (input: SaveSshProfile): Promise<SshProfile> =>
    this.serialize(async () => {
      const parsed = SaveSshProfileSchema.safeParse(input);
      if (!parsed.success) throw new SshError('invalid-input');
      const { previous, profile, credential } = parsed.data;
      const old = previous ? await this.profiles.getRow(previous) : undefined;
      if (!old && (await this.profiles.list()).length >= 100) throw new SshError('busy');
      if (
        (credential && credential.authMethod !== profile.authMethod) ||
        (!credential && profile.authMethod !== 'none' && old?.authMethod !== profile.authMethod)
      )
        throw new SshError('credential');
      const aiPermissions =
        profile.aiPermissions ?? old?.aiPermissions ?? DEFAULT_SSH_AI_PERMISSIONS;
      const isPermissionsOnlyEdit =
        old &&
        !credential &&
        old.name === profile.name &&
        old.host === profile.host &&
        old.port === profile.port &&
        old.username === profile.username &&
        old.authMethod === profile.authMethod &&
        old.remoteDirectory === profile.remoteDirectory &&
        old.isEnabled === profile.isEnabled &&
        (old.aiPermissions.read !== aiPermissions.read ||
          old.aiPermissions.writeAndExecute !== aiPermissions.writeAndExecute);
      const clearsStoredCredential = Boolean(
        old && old.authMethod !== 'none' && profile.authMethod === 'none',
      );
      const reference =
        credential || !old || clearsStoredCredential ? randomUUID() : old.credentialReference;
      if (previous && !isPermissionsOnlyEdit) {
        this.invalidate(previous.id);
        getSshNative()?.closePool(poolKey(previous));
      }
      let result: SshProfile;
      try {
        if (credential) {
          await SecureStore.setItemAsync(
            secretKey(reference),
            JSON.stringify(credential),
            STORAGE_OPTIONS,
          );
        }
        this.assertActive();
        result = await this.profiles.save(
          {
            ...profile,
            aiPermissions,
            // Remembered selections identify the connection. Old tool calls are fenced
            // separately by the selection identity, which changes after the save.
            revision: isPermissionsOnlyEdit ? old.revision : randomUUID(),
            credentialReference: reference,
            fingerprint:
              old?.host === profile.host && old.port === profile.port ? old.fingerprint : null,
          },
          previous,
        );
      } catch (error) {
        if (credential) await this.removeSecret(reference);
        throw error instanceof SshError ? error : new SshError('storage');
      }
      if (isPermissionsOnlyEdit) {
        this.invalidate(result.id, result);
        getSshNative()?.closePool(poolKey(result));
      }
      if ((credential || clearsStoredCredential) && old)
        await this.removeSecret(old.credentialReference);
      this.changed();
      if (previous && (!result.isEnabled || !result.fingerprint)) {
        await this.clearRevokedDefaults(result.id, result.isEnabled ? 'host-key' : 'disabled');
      }
      return result;
    });

  remove = (reference: SshReference) =>
    this.serialize(async () => {
      const row = await this.profiles.getRow(SshReferenceSchema.parse(reference));
      this.invalidate(row.id);
      getSshNative()?.closePool(poolKey(reference));
      await this.profiles.remove(reference);
      await this.removeSecret(row.credentialReference);
      this.changed();
      await this.clearRevokedDefaults(row.id, 'missing');
    });

  probe = async (reference: SshReference, signal: AbortSignal): Promise<SshHostProbe> => {
    const { pending } = await this.serialize(async () => {
      signal.throwIfAborted();
      const row = await this.profiles.getRow(SshReferenceSchema.parse(reference));
      return {
        pending: this.start(
          reference.id,
          { host: row.host, port: row.port, timeoutMs: 20000, probe: true },
          signal,
        ),
      };
    });
    const result = await pending;
    if (result.error || result.state !== 'probed') throw new SshError(result.error || 'handshake');
    return this.serialize(async () => {
      signal.throwIfAborted();
      await this.profiles.getRow(reference);
      // Only an observed key can become trusted; probing never authenticates.
      const token = randomUUID();
      for (const [key, probe] of this.probes)
        if (probe.expiresAt < Date.now()) this.probes.delete(key);
      if (this.probes.size >= 16) this.probes.delete(this.probes.keys().next().value!);
      this.probes.set(token, {
        reference,
        fingerprint: result.fingerprint,
        expiresAt: Date.now() + 300000,
      });
      return { token, fingerprint: result.fingerprint };
    });
  };

  trust = (token: string): Promise<SshProfile> =>
    this.serialize(async () => {
      const probe = this.probes.get(token);
      this.probes.delete(token);
      if (!probe || probe.expiresAt < Date.now()) throw new SshError('changed');
      const row = await this.profiles.getRow(probe.reference);
      this.invalidate(row.id);
      getSshNative()?.closePool(poolKey(probe.reference));
      const { id: _id, ...profile } = toSshProfile(row);
      const result = await this.profiles.save(
        {
          ...profile,
          credentialReference: row.credentialReference,
          revision: randomUUID(),
          fingerprint: probe.fingerprint,
        },
        probe.reference,
      );
      this.changed();
      return result;
    });

  private clearActiveTargetState(sessionId: string): boolean {
    for (const run of [...this.active, ...this.transfers])
      if (run.sessionId === sessionId) run.cancel();
    return this.targets.delete(sessionId);
  }

  selectTarget = async (sessionId: string, reference: SshReference | null) => {
    if (!sessionId || sessionId.length > 200) throw new SshError('invalid-input');
    if (!reference) {
      if (!sessionId.startsWith('draft:')) return this.forgetSession(sessionId);
      return this.serialize(async () => {
        this.clearActiveTargetState(sessionId);
        this.targets.set(sessionId, null);
        this.notifyTargets();
      });
    }
    await this.serialize(async () => {
      const row = await this.profiles.getRow(SshReferenceSchema.parse(reference));
      if (!row.fingerprint) throw new SshError('host-key');
      if (!row.isEnabled) throw new SshError('disabled');
      this.assertTargetCapacity(sessionId);
      const profile = toSshProfile(row);
      if (!sessionId.startsWith('draft:')) this.profiles.rememberTarget(sessionId, profile);
      this.clearActiveTargetState(sessionId);
      this.targets.set(sessionId, this.newTarget(profile));
      this.notifyTargets();
    });
  };

  prepareDefaultDraftTarget = async (draftId: string, agentId: string, signal: AbortSignal) => {
    if (!z.uuid().safeParse(draftId).success) throw new SshError('invalid-input');
    if (!this.isAvailable()) return;
    const contextId = `draft:${draftId}`;
    const canBind = () => {
      signal.throwIfAborted();
      const target = this.targets.get(contextId);
      return target === undefined || Boolean(target?.defaultAgentId);
    };
    const readProfile = async (profileId: string) => {
      const profile = (await this.profiles.list()).find(({ id }) => id === profileId);
      if (profile?.isEnabled && profile.fingerprint) return profile;
      if (canBind()) {
        await this.clearAgentDefault(
          agentId,
          profileId,
          !profile ? 'missing' : !profile.isEnabled ? 'disabled' : 'host-key',
        );
      }
    };
    const verification = await this.serialize(async () => {
      if (!canBind()) return;
      const profileId = await this.agents.getDefaultSshProfileId(agentId);
      if (!canBind()) return;
      const current = this.targets.get(contextId);
      if (current && (current.defaultAgentId !== agentId || current.profile.id !== profileId)) {
        this.clearActiveTargetState(contextId);
        this.notifyTargets();
      }
      if (!profileId) return;
      const profile = await readProfile(profileId);
      if (!profile || !canBind()) return;
      const target = this.targets.get(contextId);
      if (target && sameReference(target.profile, profile)) return;
      // Read only the peer key. No credential or command is admitted during draft preparation.
      return {
        profile,
        pending: this.start(
          profile.id,
          { host: profile.host, port: profile.port, timeoutMs: 20000, probe: true },
          signal,
          undefined,
          contextId,
        ),
      };
    });
    if (!verification) return;
    const result = await verification.pending;
    await this.serialize(async () => {
      if (!canBind()) return;
      const { profile } = verification;
      const profileId = await this.agents.getDefaultSshProfileId(agentId);
      if (!canBind() || !profileId) return;
      if (profileId !== profile.id) throw new SshError('changed');
      const current = await readProfile(profile.id);
      if (!current || !canBind()) return;
      if (!sameReference(current, profile)) throw new SshError('changed');
      if (
        result.error === 'host-key' ||
        (result.state === 'probed' && result.fingerprint !== current.fingerprint)
      ) {
        await this.clearAgentDefault(agentId, profile.id, 'host-key');
        return;
      }
      if (result.error || result.state !== 'probed')
        throw new SshError(result.error || 'handshake');
      this.assertTargetCapacity(contextId);
      this.targets.set(contextId, this.newTarget(current, agentId));
      this.notifyTargets();
    });
  };

  releaseDraftTarget = (draftId: string) => this.forgetSession(`draft:${draftId}`);

  /** Clears a conversation's live target even if forgetting its saved selection fails. */
  forgetSession = async (sessionId: string): Promise<void> => {
    if (!sessionId || sessionId.length > 200) return;
    await this.serialize(async () => {
      try {
        if (!sessionId.startsWith('draft:')) this.profiles.rememberTarget(sessionId, null);
      } finally {
        if (this.clearActiveTargetState(sessionId)) this.notifyTargets();
      }
    });
  };

  getRememberedTarget = async (sessionId: string) => {
    if (this.targets.has(sessionId)) return null;
    const reference = this.profiles.getRememberedTarget(sessionId);
    if (!reference) return null;
    try {
      const row = await this.profiles.getRow(reference);
      return row.isEnabled && row.fingerprint ? toSshProfile(row) : null;
    } catch (error) {
      if (error instanceof SshError && error.code === 'changed') return null;
      throw error;
    }
  };

  decideRememberedTarget = (
    sessionId: string,
    reference: SshReference,
    decision: 'restore' | 'forget',
  ) =>
    this.serialize(async () => {
      const remembered = this.profiles.getRememberedTarget(sessionId);
      if (this.targets.has(sessionId) || !remembered || !sameReference(remembered, reference))
        throw new SshError('changed');
      if (decision === 'forget') {
        this.profiles.rememberTarget(sessionId, null);
        return;
      }
      const row = await this.profiles.getRow(remembered);
      if (!row.fingerprint) throw new SshError('host-key');
      if (!row.isEnabled) throw new SshError('disabled');
      this.assertTargetCapacity(sessionId);
      const profile = toSshProfile(row);
      this.profiles.rememberTarget(sessionId, profile);
      this.targets.set(sessionId, this.newTarget(profile));
      this.notifyTargets();
    });

  private assertTargetCapacity(sessionId: string, replacedKey?: string) {
    if (this.targets.get(sessionId)) return;
    let liveTargets = 0;
    for (const [key, target] of this.targets) {
      if (target && key !== replacedKey) liveTargets++;
    }
    if (liveTargets >= 64) throw new SshError('busy');
  }

  private newTarget(profile: SshProfile, defaultAgentId?: string): SshTarget {
    return { selectionId: randomUUID(), profile, ...(defaultAgentId && { defaultAgentId }) };
  }

  attachDraftTarget = (draftId: string, sessionId: string) =>
    this.serialize(async () => {
      if (!z.uuid().safeParse(draftId).success || !z.uuid().safeParse(sessionId).success)
        throw new SshError('invalid-input');
      const draftKey = `draft:${draftId}`;
      const target = this.targets.get(draftKey);
      if (!target) return;
      await this.profiles.getRow(target.profile);
      this.assertTargetCapacity(sessionId, draftKey);
      if (!target.defaultAgentId) this.profiles.rememberTarget(sessionId, target.profile);
      this.targets.set(sessionId, target);
      this.notifyTargets();
    });

  /** Captured by a single turn; target switches are checked again at execution. */
  resolveAgentTarget(sessionId: string): Promise<SshTarget | null> {
    return this.serialize(async () => {
      const target = this.targets.get(sessionId);
      if (!target) return null;
      try {
        await this.profiles.getRow(target.profile);
      } catch {
        this.invalidate(target.profile.id);
        return null;
      }
      return target;
    });
  }

  listAgentConnections(sessionId: string) {
    return this.serialize(async () => {
      const selected = this.targets.get(sessionId)?.profile;
      const profiles = await this.profiles.list();
      return profiles.map((profile) => ({
        name: profile.name,
        isEnabled: profile.isEnabled,
        hostVerified: Boolean(profile.fingerprint),
        aiPermissions: profile.aiPermissions,
        selected: selected !== undefined && sameReference(selected, profile),
      }));
    });
  }

  executeForAgent(
    sessionId: string,
    target: SshTarget,
    input: SshCommandInput,
    signal: AbortSignal,
  ) {
    return this.runCommand(target.profile, input, signal, undefined, { sessionId, target });
  }
  execute = (
    reference: SshReference,
    input: SshCommandInput,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
  ) => this.runCommand(reference, input, signal, onOutput);

  files = (reference: SshReference, input: SshFileRequest, signal: AbortSignal) =>
    this.runFiles(reference, input, signal);

  filesForAgent(sessionId: string, target: SshTarget, input: SshFileRequest, signal: AbortSignal) {
    return this.runFiles(target.profile, input, signal, { sessionId, target });
  }

  private async runFiles(
    reference: SshReference,
    input: SshFileRequest,
    signal: AbortSignal,
    agent?: AgentAccess,
  ): Promise<SshFileResult> {
    const parsed = SshFileRequestSchema.safeParse(input);
    if (!parsed.success) throw new SshError('invalid-input');
    const result = this.fileResult(
      await this.runOperation(reference, parsed.data, signal, undefined, agent),
    );
    if (agent && parsed.data.operation !== 'write') {
      this.assertAgentTarget(agent.sessionId, agent.target);
      if (result.state !== 'completed' || result.error) throw new SshError(result.error ?? 'sftp');
    }
    return result;
  }

  private fileResult(result: NativeResult): SshFileResult {
    return {
      state:
        result.state === 'completed'
          ? 'completed'
          : result.state === 'unknown'
            ? 'unknown'
            : 'not-started',
      path: result.path ?? '',
      entries: result.entries ?? [],
      content: result.content ?? '',
      bytes: result.bytes ?? 0,
      truncated: result.truncated,
      ...(result.error ? { error: result.error } : {}),
      ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
    };
  }

  download = (
    reference: SshReference,
    path: string,
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
  ) => this.downloadFile(reference, path, signal, onProgress);

  preview: SshModule['preview'] = (reference, path, signal, onProgress) =>
    this.transferDownload(reference, path, signal, cacheSshPreview, onProgress);

  downloadForAgent(
    sessionId: string,
    target: SshTarget,
    path: string,
    folderId: string | null,
    signal: AbortSignal,
  ) {
    return this.downloadFile(
      target.profile,
      path,
      signal,
      undefined,
      { sessionId, target },
      folderId,
    );
  }

  private downloadFile(
    reference: SshReference,
    path: string,
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
    agent?: AgentAccess,
    folderId: string | null = null,
  ): Promise<ResolvedFile> {
    return this.transferDownload(
      reference,
      path,
      signal,
      (uri, remotePath, transferSignal) =>
        importSshDownload(uri, remotePath, folderId, transferSignal),
      onProgress,
      agent,
    );
  }

  private transferDownload<T>(
    reference: SshReference,
    path: string,
    signal: AbortSignal,
    consume: (uri: string, path: string, signal: AbortSignal) => T | Promise<T>,
    onProgress?: (progress: SshTransferProgress) => void,
    agent?: AgentAccess,
  ): Promise<T> {
    return this.trackTransfer(
      reference,
      signal,
      async (transferSignal) => {
        const parsed = SshFilePathSchema.safeParse(path);
        if (!parsed.success) throw new SshError('invalid-input');
        const stage = createSshStagingFile();
        let state: 'not-started' | 'unknown' = 'not-started';
        try {
          const result = await this.runOperation(
            reference,
            { operation: 'download', path: parsed.data, localPath: stage.path },
            transferSignal,
            undefined,
            agent,
            onProgress,
          );
          state = result.state === 'not-started' ? 'not-started' : 'unknown';
          if (result.state !== 'completed' || result.error)
            throw new SshError(result.error || 'sftp');
          // Admission remains counted through file handoff. A changed profile or
          // revoked conversation cannot publish a download that finished late.
          return await this.serialize(async () => {
            await this.profiles.getRow(reference);
            this.assertActive();
            transferSignal.throwIfAborted();
            if (agent) this.assertAgentTarget(agent.sessionId, agent.target);
            return consume(stage.file.uri, result.path || parsed.data, transferSignal);
          });
        } catch (error) {
          throw new SshDownloadError(
            error instanceof SshError
              ? error.code
              : transferSignal.aborted
                ? 'cancelled'
                : 'local-file',
            state,
          );
        } finally {
          stage.dispose();
        }
      },
      agent?.sessionId,
    );
  }

  upload = (
    reference: SshReference,
    input: { path: string; fileEntryId: string; overwrite: boolean },
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
  ) => this.uploadFile(reference, input, signal, onProgress);

  uploadForAgent(
    sessionId: string,
    target: SshTarget,
    input: { path: string; fileEntryId: string; overwrite: boolean },
    signal: AbortSignal,
  ) {
    return this.uploadFile(target.profile, input, signal, undefined, { sessionId, target });
  }

  private uploadFile(
    reference: SshReference,
    input: { path: string; fileEntryId: string; overwrite: boolean },
    signal: AbortSignal,
    onProgress?: (progress: SshTransferProgress) => void,
    agent?: AgentAccess,
  ): Promise<SshFileResult> {
    return this.trackTransfer(
      reference,
      signal,
      async (transferSignal) => {
        const parsed = z
          .strictObject({ path: SshFilePathSchema, fileEntryId: z.uuid(), overwrite: z.boolean() })
          .safeParse(input);
        if (!parsed.success) throw new SshError('invalid-input');
        const stage = createSshStagingFile();
        try {
          await stageSshUpload(parsed.data.fileEntryId, stage.file, transferSignal);
          return this.fileResult(
            await this.runOperation(
              reference,
              {
                operation: 'upload',
                path: parsed.data.path,
                overwrite: parsed.data.overwrite,
                localPath: stage.path,
              },
              transferSignal,
              undefined,
              agent,
              onProgress,
            ),
          );
        } finally {
          stage.dispose();
        }
      },
      agent?.sessionId,
    );
  }

  private trackTransfer<T>(
    reference: SshReference,
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
    sessionId?: string,
  ): Promise<T> {
    this.assertActive();
    if (this.transfers.size >= 4) return Promise.reject(new SshError('busy'));
    const controller = new AbortController();
    const linked = linkAbortSignals([signal, this.lifetime.signal, controller.signal]);
    const transfer: ActiveRun = {
      profileId: reference.id,
      sessionId,
      cancel: () => controller.abort(),
      settled: Promise.resolve(),
    };
    this.transfers.add(transfer);
    const pending = Promise.resolve()
      .then(() => {
        linked.signal.throwIfAborted();
        return work(linked.signal);
      })
      .finally(() => {
        this.transfers.delete(transfer);
        linked.dispose();
      });
    transfer.settled = pending;
    return pending;
  }

  private assertAgentTarget(sessionId: string, target: SshTarget) {
    const current = this.targets.get(sessionId);
    if (
      !current ||
      current.selectionId !== target.selectionId ||
      !sameReference(current.profile, target.profile)
    )
      throw new SshError('changed');
  }

  private async runCommand(
    reference: SshReference,
    input: SshCommandInput,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
    agent?: AgentAccess,
  ): Promise<SshCommandResult> {
    const parsed = SshCommandInputSchema.safeParse(input);
    if (!parsed.success) throw new SshError('invalid-input');
    const { timeout_seconds: timeoutSeconds, ...command } = parsed.data;
    const result = await this.runOperation(
      reference,
      { ...command, operation: 'exec', timeoutMs: (timeoutSeconds ?? 60) * 1000 },
      signal,
      onOutput,
      agent,
    );
    return {
      state:
        result.state === 'exited'
          ? 'exited'
          : result.state === 'unknown'
            ? 'unknown'
            : 'not-started',
      stdout: result.stdout,
      stderr: result.stderr,
      stdoutBytes: result.stdoutBytes,
      stderrBytes: result.stderrBytes,
      exitCode: result.exitCode,
      truncated: result.truncated,
      ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
      ...(result.error ? { error: result.error } : {}),
    };
  }

  private async runOperation(
    reference: SshReference,
    operation: SshOperation,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
    agent?: AgentAccess,
    onProgress?: (progress: SshTransferProgress) => void,
    canReconnect = true,
  ): Promise<NativeResult> {
    const startedAt = Date.now();
    const timeoutMs =
      operation.timeoutMs ??
      (operation.operation === 'upload' || operation.operation === 'download' ? 300000 : 60000);
    const { pending } = await this.serialize(async () => {
      signal.throwIfAborted();
      const row = await this.profiles.getRow(SshReferenceSchema.parse(reference));
      if (!row.isEnabled) throw new SshError('disabled');
      if (!row.fingerprint) throw new SshError('host-key');
      if (agent) {
        this.assertAgentTarget(agent.sessionId, agent.target);
        if (!row.aiPermissions[requiredAiPermission(operation, row.remoteDirectory)])
          throw new SshError('ai-permission');
      }
      // Same-target serialization prevents concurrent AI/manual changes interleaving.
      if ([...this.active].some((run) => run.profileId === row.id)) throw new SshError('busy');
      let credentials: Pick<SshNativeOptions, 'password' | 'privateKey' | 'passphrase'> = {
        password: '',
        privateKey: '',
      };
      if (row.authMethod !== 'none') {
        try {
          const saved = await SecureStore.getItemAsync(
            secretKey(row.credentialReference),
            STORAGE_OPTIONS,
          );
          const credential = getSshCredentialSchema().parse(JSON.parse(saved ?? 'null'));
          if (credential.authMethod !== row.authMethod) throw new SshError('credential');
          credentials =
            credential.authMethod === 'password'
              ? { password: credential.password }
              : { privateKey: credential.privateKey, passphrase: credential.passphrase ?? '' };
        } catch {
          throw new SshError('credential');
        }
      }
      this.assertActive();
      signal.throwIfAborted();
      if (agent) this.assertAgentTarget(agent.sessionId, agent.target);
      return {
        pending: this.start(
          row.id,
          {
            host: row.host,
            port: row.port,
            username: row.username,
            fingerprint: row.fingerprint,
            ...credentials,
            ...operation,
            directory: row.remoteDirectory,
            poolKey: poolKey(reference),
            timeoutMs,
            probe: false,
          },
          signal,
          onOutput,
          agent?.sessionId,
          onProgress,
        ),
      };
    });
    const result = await pending;
    const defaultAgentId = agent?.target.defaultAgentId;
    if (defaultAgentId && result.error === 'host-key') {
      await this.serialize(async () => {
        const current = (await this.profiles.list()).find(({ id }) => id === reference.id);
        if (current && sameReference(current, reference))
          await this.clearAgentDefault(defaultAgentId, reference.id, 'host-key');
      }).catch((error: unknown) => {
        logger.warn('Could not clear the Agent SSH default', error as Error, {
          agentId: defaultAgentId,
          profileId: reference.id,
        });
      });
    }
    const remaining = timeoutMs - (Date.now() - startedAt);
    // Only a native, pre-operation failure on a reused transport proves replay is safe.
    // Bridge failures and every unknown/completed result must remain untouched.
    if (
      canReconnect &&
      operation.operation === 'exec' &&
      result.state === 'not-started' &&
      result.diagnostics?.reused &&
      result.diagnostics.phase === 'command' &&
      (result.error === 'connection' || result.error === 'channel' || result.error === 'timeout') &&
      remaining >= 1000 &&
      !signal.aborted &&
      !this.lifetime.signal.aborted
    ) {
      getSshNative()?.closePool(poolKey(reference));
      return this.runOperation(
        reference,
        { ...operation, timeoutMs: remaining },
        signal,
        onOutput,
        agent,
        onProgress,
        false,
      );
    }
    return result;
  }

  private start(
    profileId: string,
    options: SshNativeOptions,
    signal: AbortSignal,
    onOutput?: (output: SshOutput) => void,
    sessionId?: string,
    onProgress?: (progress: SshTransferProgress) => void,
  ): Promise<NativeResult> {
    this.assertActive();
    signal.throwIfAborted();
    const native = getSshNative();
    if (!native) throw new SshError('unavailable');
    const id = randomUUID();
    if (!native.prepare(id)) throw new SshError('busy');
    let authenticationId: string | undefined;
    const cancel = () => {
      if (authenticationId) this.removeAuthentication(authenticationId);
      try {
        native.cancel(id);
      } catch {
        // The native deadline still bounds a run if its bridge is gone.
      }
    };
    let lease: KeepAliveLease | undefined;
    let listener: { remove(): void } | undefined;
    const active: ActiveRun = { profileId, sessionId, cancel, settled: Promise.resolve() };
    const cleanup = () => {
      if (authenticationId) this.removeAuthentication(authenticationId);
      signal.removeEventListener('abort', cancel);
      this.active.delete(active);
      try {
        listener?.remove();
      } catch {
        // A detached bridge must not replace a confirmed command result.
      }
      try {
        lease?.release();
      } catch {
        // Keep remaining local cleanup independent of the platform lease.
      }
      if (!options.probe) this.scheduleMaintenance();
    };
    const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    const partial = { stdout: '', stderr: '' };
    try {
      signal.addEventListener('abort', cancel, { once: true });
      lease = this.keepAlive.acquire('ssh.command', cancel);
      listener = native.addListener('onEvent', (event) => {
        if (
          event.runId !== id ||
          event.base64.length > 350000 ||
          signal.aborted ||
          this.lifetime.signal.aborted
        )
          return;
        try {
          if (event.stream === 'authentication') {
            const challenge = getAuthenticationEventSchema().parse(
              JSON.parse(decode(event.base64)),
            );
            if (authenticationId) this.removeAuthentication(authenticationId);
            authenticationId = `${id}:${challenge.challenge}`;
            const request: SshAuthenticationRequest = {
              id: authenticationId,
              destination: `${options.username}@${options.host}:${options.port}`,
              name: decode(challenge.name),
              instruction: decode(challenge.instruction),
              prompts: challenge.prompts.map((prompt) => ({
                text: decode(prompt.text),
                echo: prompt.echo,
              })),
              expiresAt: Date.now() + challenge.waitMs,
            };
            this.authenticationResponders.set(request.id, (responses) => {
              if (!responses || request.expiresAt <= Date.now()) cancel();
              else {
                try {
                  native.respond(id, challenge.challenge, responses);
                } catch {
                  cancel();
                }
              }
            });
            this.authenticationRequests = [...this.authenticationRequests, request];
            this.notifyAuthentication();
            return;
          }
          if (event.stream === 'progress') {
            const progress = z
              .object({
                transferred: z.number().int().nonnegative(),
                total: z.number().int().nonnegative().nullable(),
              })
              .parse(JSON.parse(decode(event.base64)));
            onProgress?.(progress);
            return;
          }
          if (event.stream !== 'stdout' && event.stream !== 'stderr') return;
          const text = decoders[event.stream]
            .decode(toByteArray(event.base64), { stream: true })
            .slice(0, Math.max(0, 256 * 1024 - partial.stdout.length - partial.stderr.length));
          partial[event.stream] += text;
          onOutput?.({ stream: event.stream, text });
        } catch {
          /* Output observers never interrupt a remote operation. */
        }
      });
    } catch {
      cancel();
      cleanup();
      throw new SshError('unavailable');
    }
    this.active.add(active);
    const pending = Promise.resolve()
      .then(() => native.run(id, options))
      .then((value) => {
        const result = getNativeResultSchema().parse(JSON.parse(value));
        let content: string | undefined;
        if (result.content !== undefined) {
          try {
            content = new TextDecoder('utf-8', { fatal: true }).decode(toByteArray(result.content));
            if (content.includes('\0')) throw new SshError('binary-file');
          } catch {
            content = '';
            if (!result.error) result.error = 'binary-file';
          }
        }
        return {
          ...result,
          stdout: decode(result.stdout),
          stderr: decode(result.stderr),
          path: result.path === undefined ? undefined : decode(result.path),
          content,
          entries: result.entries?.map((entry) => ({ ...entry, name: decode(entry.name) })),
          diagnostics: result.diagnostics
            ? {
                ...result.diagnostics,
                keyExchange: decode(result.diagnostics.keyExchange),
                cipher: decode(result.diagnostics.cipher),
                authenticationMethods: decode(result.diagnostics.authenticationMethods),
              }
            : undefined,
        };
      })
      .catch((): NativeResult => {
        cancel();
        return {
          // A bridge failure cannot prove whether exec reached the remote host.
          state: options.probe ? 'not-started' : 'unknown',
          error: 'connection',
          stdout: partial.stdout,
          stderr: partial.stderr,
          stdoutBytes: null,
          stderrBytes: null,
          exitCode: null,
          truncated: false,
          fingerprint: '',
        };
      })
      .finally(cleanup);
    active.settled = pending;
    return pending;
  }

  protected override async onStop() {
    this.lifetime.abort();
    this.targets.clear();
    this.probes.clear();
    this.notifyTargets();
    this.listeners.clear();
    for (const run of this.active) run.cancel();
    for (const run of this.transfers) run.cancel();
    if (this.maintenance) clearTimeout(this.maintenance);
    this.maintenance = undefined;
    getSshNative()?.closeAll();
    await this.tail.catch(() => {});
    await Promise.allSettled([...this.active].map((run) => run.settled));
    await Promise.allSettled([...this.transfers].map((run) => run.settled));
    await this.maintenancePending;
    this.authenticationRequests = [];
    this.authenticationResponders.clear();
    this.notifyAuthentication();
    this.authenticationListeners.clear();
    this.defaultTargetNotices = [];
    this.notifyDefaultTargetNotices();
    this.defaultTargetListeners.clear();
    this.targets.clear();
    this.probes.clear();
  }
  protected override onDestroy() {
    return this.onStop();
  }
}
