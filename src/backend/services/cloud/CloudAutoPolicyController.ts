import { loggerService } from '@logger';

import { createHttpClient, isHttpError } from '@/backend/services/http';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_AUTO_MODEL_PROFILES,
  CLOUD_DEFAULT_CHAT_ENDPOINT,
  type CloudEffectiveAutoModelPolicy,
  type CloudModel,
  type CloudRefreshMode,
  type CloudState,
  isCloudModelListed,
  parseCloudAutoModelPolicy,
  toCloudAutoCatalogModel,
} from '@/shared/contracts/cloud';

import { cloudClientSignatureHeaders } from './cloudClientSignature';
import { cloudRetryDeadline, cloudSessionIssue } from './cloudGatewayError';
import type { CloudIdentity, CloudSession } from './CloudSession';

const AUTO_MODEL_POLICY_PATH = '/v1/auto-model/policy';
const MAX_AUTO_POLICY_RETRY_AFTER_MS = 60 * 60_000;
const logger = loggerService.withContext('CloudRuntime');

export function isSameAutoPolicy(
  left: CloudEffectiveAutoModelPolicy | null | undefined,
  right: CloudEffectiveAutoModelPolicy | null | undefined,
): boolean {
  if (!left && !right) return true;
  if (!left || !right) return false;
  if (left.enabled !== right.enabled) return false;
  if (!left.enabled && !right.enabled) return true;
  if (!left.enabled || !right.enabled) return false;
  return (
    left.scope === right.scope &&
    left.plan_id === right.plan_id &&
    left.revision === right.revision &&
    (left.policy_hash !== undefined && right.policy_hash !== undefined
      ? left.policy_hash === right.policy_hash
      : JSON.stringify({ ...left, generated_at: '' }) ===
        JSON.stringify({ ...right, generated_at: '' }))
  );
}

export function collectProjectedModels(
  state: CloudState,
  requiresLogin: boolean,
): { visible: CloudModel[]; hidden: CloudModel[] } {
  const listed = state.models.filter((model) => isCloudModelListed(state, model.id));
  const policy = state.autoPolicy;
  if (!policy?.enabled) return { visible: listed, hidden: [] };

  const visible = isCloudModelListed(state, CLOUD_AUTO_MODEL_ID, ['agent', 'translate'])
    ? [toCloudAutoCatalogModel(policy, requiresLogin), ...listed]
    : listed;
  const seen = new Set(visible.map((model) => model.id));
  const byCatalogId = new Map(state.models.map((model) => [model.id, model]));
  const hidden: CloudModel[] = [];

  for (const profileKey of CLOUD_AUTO_MODEL_PROFILES) {
    const profile = policy.profiles[profileKey];
    if (!profile) continue;
    for (const candidate of profile.candidates) {
      if (seen.has(candidate.model_id)) continue;
      seen.add(candidate.model_id);
      const catalogModel = byCatalogId.get(candidate.model_id);
      if (catalogModel) {
        hidden.push(catalogModel);
      } else {
        hidden.push({
          id: candidate.model_id,
          endpoint_type:
            candidate.endpoint_type === 'openai-chat-completions'
              ? 'openai-chat-completions'
              : CLOUD_DEFAULT_CHAT_ENDPOINT,
          display_name: candidate.display_name || candidate.model_id,
          context_window: candidate.context_window,
          max_output_tokens: candidate.max_output_tokens,
          capabilities: candidate.capabilities,
          available_features: ['agent', 'chat'],
          requires_login: requiresLogin,
          requires_plan: false,
          is_free: candidate.is_free,
          is_default: false,
          standalone: false,
          provider: null,
          activation_required: false,
          activation_endpoint: null,
        });
      }
    }
    for (const fallbackId of profile.fallback_model_ids) {
      if (seen.has(fallbackId)) continue;
      const catalogModel = byCatalogId.get(fallbackId);
      if (!catalogModel) continue;
      seen.add(fallbackId);
      hidden.push(catalogModel);
    }
  }
  return { visible, hidden };
}

export type CloudAutoPolicyHost = {
  getState(): CloudState;
  publish(next: CloudState): void;
  isActive(): boolean;
  isSignedIn(): boolean;
  getGuestOrigin(): string | undefined;
  getLifetimeSignal(): AbortSignal;
  getSignedSession(signal: AbortSignal): Promise<CloudSession | undefined>;
  resolveGuestOrigin(signal: AbortSignal): Promise<string | undefined>;
  projectModels(
    visible: CloudState['models'],
    signal: AbortSignal,
    origin: string | null,
    hidden: CloudState['models'],
  ): Promise<void>;
  clearStickiness(identityKey: string, signal: AbortSignal): Promise<void>;
  reportSessionIssue(error: unknown): unknown;
  adoptPendingDefault(signal: AbortSignal): Promise<void>;
};

export class CloudAutoPolicyController {
  private autoIdentityKey: string | undefined;
  private epoch = 0;
  private readonly pendingStickinessClears = new Set<string>();
  private effectiveEntitlements: string | undefined;
  private loading: Promise<void> | undefined;
  private loadingMode: CloudRefreshMode | undefined;
  private seq = 0;
  private committedSeq = 0;
  private retrySeq = 0;
  private refreshedAt = 0;
  private retryUntil = 0;

  constructor(private readonly host: CloudAutoPolicyHost) {}

  getIdentityKey(): string {
    return this.autoIdentityKey ?? JSON.stringify(['guest', this.host.getGuestOrigin()]);
  }

  getEpoch(): number {
    return this.epoch;
  }

  get pendingRefresh(): Promise<void> | undefined {
    return this.loading;
  }

  captureSeq(): number {
    return this.seq;
  }

  needsRefresh(): boolean {
    const policy = this.host.getState().autoPolicy;
    if (!policy) return true;
    return Date.now() - this.refreshedAt >= policy.refresh_interval_seconds * 1000;
  }

  resetIdentity(identity?: Pick<CloudIdentity, 'profileId' | 'apiOrigin' | 'region'>): void {
    this.autoIdentityKey = identity
      ? JSON.stringify([identity.profileId, identity.apiOrigin, identity.region])
      : undefined;
    this.epoch++;
    this.effectiveEntitlements = undefined;
    this.loading = undefined;
    this.loadingMode = undefined;
    this.seq = 0;
    this.committedSeq = 0;
    this.retrySeq = 0;
    this.refreshedAt = 0;
    this.retryUntil = 0;
  }

  invalidate(): void {
    this.refreshedAt = 0;
  }

  handleEntitlementsLoaded(entitlements: string, policySeqBeforeLoad: number): void {
    if (
      this.effectiveEntitlements !== undefined &&
      entitlements !== this.effectiveEntitlements &&
      this.committedSeq <= policySeqBeforeLoad
    ) {
      this.refreshedAt = 0;
      // A policy request predating this account read cannot restore the old entitlement set.
      this.committedSeq = policySeqBeforeLoad + 1;
      if (this.seq === policySeqBeforeLoad) {
        this.loading = undefined;
        this.loadingMode = undefined;
      }
      const state = this.host.getState();
      if (state.autoPolicy?.enabled) this.host.publish({ ...state, autoPolicy: undefined });
      if (this.seq === policySeqBeforeLoad) void this.refresh('if-stale').catch(() => {});
    }
    this.effectiveEntitlements = entitlements;
  }

  readonly refresh = async (mode: CloudRefreshMode = 'manual'): Promise<void> => {
    if (!this.host.isActive()) return;
    if (mode === 'if-stale' && !this.needsRefresh()) return;
    if (this.retryUntil > Date.now()) return;
    if (this.loading && (mode !== 'manual' || this.loadingMode === 'manual')) return this.loading;

    const signal = this.host.getLifetimeSignal();
    const seq = ++this.seq;
    this.loadingMode = mode;
    const attempt = this.load(signal, seq).finally(() => {
      if (this.loading === attempt) {
        this.loading = undefined;
        this.loadingMode = undefined;
      }
    });
    this.loading = attempt;
    return attempt;
  };

  stop(): Promise<void> | undefined {
    const pending = this.loading;
    this.seq = 0;
    this.committedSeq = 0;
    this.retrySeq = 0;
    this.refreshedAt = 0;
    this.retryUntil = 0;
    this.loading = undefined;
    this.loadingMode = undefined;
    return pending;
  }

  private recordRetryAfter(seq: number, retryAfter: string | null): void {
    if (seq < this.committedSeq || seq < this.retrySeq) return;
    this.retrySeq = seq;
    this.retryUntil = Math.max(
      this.retryUntil,
      cloudRetryDeadline(retryAfter, Date.now(), MAX_AUTO_POLICY_RETRY_AFTER_MS),
    );
  }

  private async commit(
    policy: CloudEffectiveAutoModelPolicy,
    seq: number,
    origin: string,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (seq < this.committedSeq) return;
    this.committedSeq = seq;
    this.refreshedAt = Date.now();
    if (seq > this.retrySeq) this.retryUntil = 0;

    const state = this.host.getState();
    const previousPolicy = state.autoPolicy;
    const withdrew = !policy.enabled && (!previousPolicy || previousPolicy.enabled);
    if (withdrew) {
      this.epoch++;
      this.pendingStickinessClears.add(this.autoIdentityKey ?? JSON.stringify(['guest', origin]));
      // Revoke admission before waiting for a catalog write or a storage freeze.
      this.host.publish({ ...this.host.getState(), autoPolicy: policy });
    }
    for (const key of this.pendingStickinessClears) {
      try {
        await this.host.clearStickiness(key, signal);
        this.pendingStickinessClears.delete(key);
      } catch (error) {
        signal.throwIfAborted();
        logger.warn(
          'Could not clear persisted Auto model choices after withdrawal',
          error as Error,
          { operation: 'cloud.auto_policy.clear_stickiness' },
        );
      }
      signal.throwIfAborted();
      if (seq < this.committedSeq) return;
    }

    const next: CloudState = { ...this.host.getState(), autoPolicy: policy };
    const changed = !isSameAutoPolicy(previousPolicy, policy);
    const signedIn = this.host.isSignedIn();
    const catalogReady = signedIn ? next.phase === 'ready' : next.guestCatalog === 'ready';

    if (changed) {
      if (catalogReady) {
        const projected = collectProjectedModels(next, signedIn);
        await this.host.projectModels(projected.visible, signal, origin, projected.hidden);
        signal.throwIfAborted();
      }
      if (seq < this.committedSeq) return;
      if (!withdrew) this.host.publish({ ...this.host.getState(), autoPolicy: policy });
    }

    await this.host.adoptPendingDefault(signal);
  }

  private async load(signal: AbortSignal, seq: number): Promise<void> {
    if (this.host.isSignedIn()) {
      const session = await this.host.getSignedSession(signal);
      if (!session) return;
      let policy: CloudEffectiveAutoModelPolicy | undefined;
      try {
        policy = await this.fetchSigned(session, signal, seq);
      } catch (error) {
        if (signal.aborted) return;
        this.host.reportSessionIssue(error);
        throw error;
      }
      if (policy === undefined) return;
      await this.commit(policy, seq, session.origin, signal);
      return;
    }

    const origin = await this.host.resolveGuestOrigin(signal);
    signal.throwIfAborted();
    if (!origin) return;
    const policy = await this.fetchGuest(origin, signal, seq);
    if (policy === undefined) return;
    await this.commit(policy, seq, origin, signal);
  }

  private async fetchSigned(
    session: CloudSession,
    signal: AbortSignal,
    seq: number,
  ): Promise<CloudEffectiveAutoModelPolicy | undefined> {
    try {
      const raw = await session.get(AUTO_MODEL_POLICY_PATH);
      signal.throwIfAborted();
      return parseCloudAutoModelPolicy(raw);
    } catch (error) {
      signal.throwIfAborted();
      if (isHttpError(error) && error.status === 404) {
        return parseCloudAutoModelPolicy({ enabled: false });
      }
      if (
        isHttpError(error) &&
        (error.status === 429 || (error.status === 503 && Boolean(error.retryAfter?.trim())))
      ) {
        this.recordRetryAfter(seq, error.retryAfter ?? null);
        return undefined;
      }
      if (isHttpError(error) && cloudSessionIssue(error.status, error.code)) {
        throw error;
      }
      logger.warn('Auto model policy refresh failed', error as Error, {
        operation: 'cloud.auto_policy',
        phase: 'signed',
      });
      return undefined;
    }
  }

  private async fetchGuest(
    origin: string,
    signal: AbortSignal,
    seq: number,
  ): Promise<CloudEffectiveAutoModelPolicy | undefined> {
    try {
      const headers = await cloudClientSignatureHeaders('GET', AUTO_MODEL_POLICY_PATH, '');
      signal.throwIfAborted();
      if (!headers['X-Signature']) return undefined;
      const http = createHttpClient({
        serviceName: 'CloudRuntime',
        operation: 'cloud.autoModelPolicy',
        baseUrl: origin,
        timeoutMs: 20_000,
      });
      const { data } = await http.request({
        method: 'GET',
        path: AUTO_MODEL_POLICY_PATH,
        headers,
        signal,
        credentials: 'omit',
        redirect: 'error',
        maxResponseBytes: 2 * 1024 * 1024,
      });
      signal.throwIfAborted();
      return parseCloudAutoModelPolicy(data);
    } catch (error) {
      signal.throwIfAborted();
      if (isHttpError(error) && error.status === 404) {
        return parseCloudAutoModelPolicy({ enabled: false });
      }
      if (
        isHttpError(error) &&
        (error.status === 429 || (error.status === 503 && Boolean(error.retryAfter?.trim())))
      ) {
        this.recordRetryAfter(seq, error.retryAfter ?? null);
        return undefined;
      }
      logger.warn('Auto model policy refresh failed', error as Error, {
        operation: 'cloud.auto_policy',
        phase: 'guest',
      });
      return undefined;
    }
  }
}
