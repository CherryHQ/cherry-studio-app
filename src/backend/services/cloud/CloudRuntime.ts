import { loggerService } from '@logger';
import { fetch as expoFetch } from 'expo/fetch';
import * as z from 'zod';

import { BaseService } from '@/backend/core/lifecycle/BaseService';
import {
  AppStatePolicy,
  DependsOn,
  Injectable,
  ServicePhase,
} from '@/backend/core/lifecycle/decorators';
import { Emitter } from '@/backend/core/lifecycle/event';
import { Phase } from '@/backend/core/lifecycle/types';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { createHttpClient, isHttpError } from '@/backend/services/http';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_AUTO_MODEL_PROFILES,
  CLOUD_DEFAULT_CHAT_ENDPOINT,
  CLOUD_PROVIDER_ID,
  CloudAccessError,
  CloudAccountSchema,
  type CloudAccountClosureTarget,
  type CloudAlipayCreatePurchaseInput,
  type CloudAlipayPurchase,
  CloudAlipayPurchaseEnvelopeSchema,
  type CloudAlipayQuote,
  CloudAlipayQuoteSchema,
  CloudAmdStatusSchema,
  CloudBillingMethodsSchema,
  type CloudBillingMethodsState,
  type CloudEffectiveAutoModelPolicy,
  type CloudModel,
  CloudModelCatalogSchema,
  type CloudPlans,
  CloudPlansSchema,
  CloudPublicPlansSchema,
  CloudStoreAccountSchema,
  CloudStorePurchaseSchema,
  CloudWebCheckoutSessionSchema,
  cloudModelUnavailable,
  getActiveCloudEntitlements,
  isCloudAmdModel,
  isCloudModelListed,
  isEffectiveEntitlement,
  parseCloudAutoModelPolicy,
  resolveCloudDefaultModelId,
  resolveOriginBoundHttpsUrl,
  supportsCloudModelUse,
  toCloudAutoCatalogModel,
  type CloudDefaultModelSwitch,
  type CloudDistributionChannel,
  type CloudModelUse,
  type CloudModule,
  type CloudRefreshMode,
  type CloudState,
  type CloudStoreAccount,
  type CloudStoreProvider,
  type CloudStorePurchase,
  type CloudStorePurchaseInput,
  type CloudWebCheckoutSession,
} from '@/shared/contracts/cloud';
import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { createUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import { readGatewayRequestId } from '@/shared/utils/providerDiagnostics';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { adoptCloudDefaultModel } from './adoptCloudDefaultModel';
import { clearAutoModelChoicesForIdentity } from './clearAutoModelChoices';
import { cloudActivationPath, CLOUD_AMD_STATUS_PATH, readCloudActivationEntry } from './cloudAmd';
import { cloudClientSignatureHeaders } from './cloudClientSignature';
import { createCloudIdempotencyKey, loadCloudDevice, type CloudDevice } from './cloudDevice';
import {
  CloudGatewayRequestError,
  cloudRetryDeadline,
  cloudSessionIssue,
  readCloudGatewayCode,
  readCloudUpstreamErrorBody,
} from './cloudGatewayError';
import { CloudSession, type CloudIdentity, type CloudIdentitySource } from './CloudSession';
import {
  officialRelayCloudOrigin,
  type RelayGrantProvider,
  relayGrantFailure,
} from './officialRelayGrant';
import { projectCloudModels } from './projectCloudModels';

const cloudRuntimeLogger = loggerService.withContext('CloudRuntime');

const MODEL_CATALOG_PATH = '/v1/models?limit=1000&catalog=full';
const PUBLIC_PLANS_PATH = '/api/v1/public/plans';
const AUTO_MODEL_POLICY_PATH = '/v1/auto-model/policy';
const MODEL_RESPONSE_HEADERS_TIMEOUT_MS = 60_000;
const BILLING_METHODS_PATH = '/api/v1/account/billing/methods';
const ALIPAY_QUOTE_PATH = '/api/v1/account/billing/alipay/quote';
const ALIPAY_PURCHASES_PATH = '/api/v1/account/billing/alipay/purchases';
const MAX_AUTO_POLICY_RETRY_AFTER_MS = 60 * 60_000;
const BILLING_METHODS_STALE_MS = 30_000;
const ACCOUNT_PATH = '/api/v1/account';
const WEB_ACCOUNT_CONFIG_PATH = '/api/v1/web-account/config';
const AccountClosureConfigSchema = z.object({ account_closure: z.literal(true) });

function isSameAutoPolicy(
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

function collectProjectedModels(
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

const EMPTY: CloudState = {
  phase: 'signed_out',
  isRefreshing: false,
  account: null,
  plans: null,
  models: [],
};

const CloudServiceConfigSchema = z.object({
  apiOrigin: z.url({ protocol: /^https$/ }).transform((value, context) => {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      context.addIssue({ code: 'custom', message: 'Expected an HTTPS API origin' });
      return z.NEVER;
    }
    return url.origin;
  }),
});
type CloudServiceConfig = z.infer<typeof CloudServiceConfigSchema>;

function bindPlansSubscriptionPageUrl(
  plans: CloudPlans,
  apiOrigin: string | undefined,
): CloudPlans {
  if (plans.subscription_page_url === undefined) return plans;
  const boundUrl = resolveOriginBoundHttpsUrl(plans.subscription_page_url, apiOrigin);
  if (boundUrl) return { ...plans, subscription_page_url: boundUrl };
  const { subscription_page_url: _untrusted, ...rest } = plans;
  return rest;
}

@Injectable('CloudRuntime')
@ServicePhase(Phase.PostReady)
@AppStatePolicy('continue')
@DependsOn(['DbService', 'PreferenceService'])
export class CloudRuntime extends BaseService implements CloudModule {
  private snapshot = EMPTY;
  private readonly changes = new Emitter<void>();
  private readonly defaultModelSwitches = new Emitter<CloudDefaultModelSwitch>();
  private readonly relayAccessChanges = new Emitter<void>();
  private source: CloudIdentitySource | undefined;
  private configuration: CloudServiceConfig | undefined;
  private version = '';
  private distributionChannel: CloudDistributionChannel | null = null;
  private identityKey: string | null = null;
  private autoIdentityKey: string | undefined;
  private autoModelEpoch = 0;
  private readonly pendingAutoStickinessClears = new Set<string>();
  private effectiveEntitlements: string | undefined;
  private gatewayCooldown: { until: number; code: string } | undefined;
  private pendingDefaultAdoption = false;
  private pendingPlanActivationAdoption = false;
  private hadActivePaidEntitlement: boolean | undefined;
  private lifetime = new AbortController();
  private session: CloudSession | undefined;
  private device: Promise<CloudDevice> | undefined;
  private refreshing: Promise<void> | undefined;
  private checkingAccountClosure: Promise<boolean> | undefined;
  private guestOrigin: string | undefined;
  private guestRetryUntil = 0;
  private loadingPlans: Promise<void> | undefined;
  private loadingBillingMethods: Promise<void> | undefined;
  private billingRefreshedAt = 0;
  private pendingBillingRefresh = false;
  private legacyReentered = false;
  private loadingAmd: Promise<void> | undefined;
  private loadingAutoPolicy: Promise<void> | undefined;
  private loadingAutoPolicyMode: CloudRefreshMode | undefined;
  private autoPolicySeq = 0;
  private autoPolicyCommittedSeq = 0;
  private autoPolicyRetrySeq = 0;
  private autoPolicyRefreshedAt = 0;
  private autoPolicyRetryUntil = 0;
  private readonly modelRetryUntil = new Map<string, number>();
  private projection: Promise<void> = Promise.resolve();
  private modelRefreshedAt = 0;
  private quotaRevision = 0;
  private refreshedQuotaRevision = 0;
  private started = false;
  private stopped = false;
  private projectedCatalog: string | undefined;
  private writingCatalog = false;

  constructor(
    private readonly db: DbService,
    private readonly preference: PreferenceService,
  ) {
    super();
  }

  configure(
    source: CloudIdentitySource,
    version: string,
    { distributionChannel = null }: { distributionChannel?: CloudDistributionChannel | null } = {},
  ): void {
    this.source = source;
    this.version = version;
    this.distributionChannel = distributionChannel;
    if (this.started) this.changeIdentity();
    if (distributionChannel !== null && this.snapshot.distributionChannel !== distributionChannel) {
      this.publish({ ...this.snapshot, distributionChannel });
    }
  }

  private emptyState(): CloudState {
    return this.distributionChannel
      ? { ...EMPTY, distributionChannel: this.distributionChannel }
      : EMPTY;
  }

  readonly getState = (): CloudState => this.snapshot;
  readonly subscribe = (listener: () => void): (() => void) => {
    const subscription = this.changes.event(listener);
    return () => subscription.dispose();
  };

  readonly subscribeDefaultModelSwitch = (listener: (model: CloudDefaultModelSwitch) => void) => {
    const subscription = this.defaultModelSwitches.event(listener);
    return () => subscription.dispose();
  };

  readonly subscribeRelayAccess = (listener: () => void): (() => void) => {
    const subscription = this.relayAccessChanges.event(listener);
    return () => subscription.dispose();
  };

  protected override onAllReady(): void {
    if (isEnterpriseProfile() || !this.source) return;
    this.started = true;
    this.registerDisposable(this.source.subscribe(() => this.changeIdentity()));
    this.changeIdentity();
    if (!this.identityKey) {
      // Disable a previously persisted catalog on a signed-out cold start.
      void this.project([], this.lifetime.signal);
      void this.refreshState('background').catch(() => {});
    }
    this.relayAccessChanges.fire();
  }

  private changeIdentity(): void {
    if (this.stopped) return;
    const identity = this.source?.getIdentity();
    const key = identity ? this.getIdentityKey(identity) : null;
    if (key === this.identityKey) return;
    this.lifetime.abort();
    void this.session?.revoke().catch(() => {});
    this.lifetime = new AbortController();
    this.session = undefined;
    // Only the selected account's validated HTTPS services may receive its credentials.
    const configuration = CloudServiceConfigSchema.safeParse(identity);
    this.configuration = configuration.success ? configuration.data : undefined;
    if (identity && !configuration.success)
      loggerService
        .withContext('CloudRuntime')
        .error('Cloud services are not configured correctly');
    this.identityKey = key;
    this.autoIdentityKey = identity
      ? JSON.stringify([identity.profileId, identity.apiOrigin, identity.region])
      : undefined;
    this.autoModelEpoch++;
    this.effectiveEntitlements = undefined;
    this.gatewayCooldown = undefined;
    this.pendingDefaultAdoption = Boolean(identity?.justSignedIn);
    this.pendingPlanActivationAdoption = false;
    this.hadActivePaidEntitlement = undefined;
    this.pendingBillingRefresh = Boolean(
      identity?.justSignedIn || this.distributionChannel === 'production-google-play',
    );
    this.refreshing = undefined;
    this.checkingAccountClosure = undefined;
    this.loadingPlans = undefined;
    this.loadingBillingMethods = undefined;
    this.billingRefreshedAt = 0;
    this.legacyReentered = false;
    this.guestOrigin = undefined;
    this.loadingAmd = undefined;
    this.loadingAutoPolicy = undefined;
    this.loadingAutoPolicyMode = undefined;
    this.autoPolicySeq = 0;
    this.autoPolicyCommittedSeq = 0;
    this.autoPolicyRetrySeq = 0;
    this.autoPolicyRefreshedAt = 0;
    this.autoPolicyRetryUntil = 0;
    this.modelRetryUntil.clear();
    this.modelRefreshedAt = 0;
    this.projectedCatalog = undefined;
    this.publish(
      key
        ? {
            ...EMPTY,
            phase: 'loading',
            ...(this.configuration && {
              apiOrigin: this.configuration.apiOrigin,
              ...(identity?.region === 'CN' && {
                accountClosure: {
                  target: { apiOrigin: this.configuration.apiOrigin },
                  enabled: false,
                },
              }),
            }),
            distributionChannel: this.distributionChannel,
            billing: { phase: 'idle' },
          }
        : this.emptyState(),
    );
    void this.project([], this.lifetime.signal);
    // Restore once when the cold-start account becomes available; repeated identity notifications
    // keep the same key. A newly signed-in account must load its own state as well.
    void this.refreshState('background').catch(() => {});
    this.relayAccessChanges.fire();
  }

  private getIdentityKey(identity: CloudIdentity): string {
    return JSON.stringify([
      identity.key,
      identity.apiOrigin,
      identity.region,
      this.distributionChannel,
    ]);
  }

  private getAccountClosureIdentity(target: CloudAccountClosureTarget): CloudIdentity | undefined {
    if (
      !this.started ||
      this.stopped ||
      this.snapshot.accountClosure?.target !== target ||
      this.configuration?.apiOrigin !== target.apiOrigin
    )
      return;
    const identity = this.source?.getIdentity();
    if (identity?.region === 'CN' && this.getIdentityKey(identity) === this.identityKey)
      return identity;
  }

  readonly refreshAccountClosure: CloudModule['refreshAccountClosure'] = (target) => {
    if (!this.getAccountClosureIdentity(target)) return Promise.resolve(false);
    if (this.checkingAccountClosure) return this.checkingAccountClosure;
    const { signal } = this.lifetime;
    const attempt = this.loadAccountClosure(target, signal).finally(() => {
      if (this.checkingAccountClosure === attempt) this.checkingAccountClosure = undefined;
    });
    this.checkingAccountClosure = attempt;
    return attempt;
  };

  private async loadAccountClosure(
    target: CloudAccountClosureTarget,
    signal: AbortSignal,
  ): Promise<boolean> {
    const http = createHttpClient({
      baseUrl: target.apiOrigin,
      serviceName: 'CloudRuntime',
      operation: 'cloud.accountClosureConfig',
      timeoutMs: 10_000,
    });
    const enabled = await http
      .request({
        method: 'GET',
        path: WEB_ACCOUNT_CONFIG_PATH,
        credentials: 'omit',
        redirect: 'error',
        headers: { 'cache-control': 'no-cache, no-store' },
        maxResponseBytes: 32 * 1024,
        signal,
      })
      .then(
        ({ data }) => AccountClosureConfigSchema.safeParse(data).success,
        () => false,
      );
    if (signal.aborted || !this.getAccountClosureIdentity(target)) return false;
    if (enabled !== this.snapshot.accountClosure?.enabled)
      this.publish({ ...this.snapshot, accountClosure: { target, enabled } });
    return enabled;
  }

  getAutoIdentityKey(): string {
    return this.autoIdentityKey ?? JSON.stringify(['guest', this.guestOrigin]);
  }

  getAutoModelEpoch(): number {
    return this.autoModelEpoch;
  }

  readonly refresh: CloudModule['refresh'] = (mode = 'manual') => {
    if (mode === 'manual') return this.refreshState('manual');
    if (!this.identityKey) {
      if (mode === 'if-stale' && !this.needsModelRefresh()) {
        return this.needsAutoPolicyRefresh()
          ? this.refreshAutoPolicy('if-stale')
          : Promise.resolve();
      }
      return mode === 'if-stale' && this.needsModelRefresh()
        ? this.refreshState('background')
        : Promise.resolve();
    }
    if (
      mode === 'if-stale' &&
      this.refreshedQuotaRevision === this.quotaRevision &&
      !this.needsModelRefresh()
    )
      return this.needsAutoPolicyRefresh() ? this.refreshAutoPolicy('if-stale') : Promise.resolve();
    return this.refreshState('background');
  };

  readonly refreshAutoPolicy = async (mode: CloudRefreshMode = 'manual'): Promise<void> => {
    if (!this.started || this.stopped) return;
    if (mode === 'if-stale' && !this.needsAutoPolicyRefresh()) return;
    if (this.autoPolicyRetryUntil > Date.now()) return;
    if (this.loadingAutoPolicy && (mode !== 'manual' || this.loadingAutoPolicyMode === 'manual')) {
      return this.loadingAutoPolicy;
    }

    const signal = this.lifetime.signal;
    const seq = ++this.autoPolicySeq;
    this.loadingAutoPolicyMode = mode;
    const attempt = this.loadAutoPolicy(signal, seq).finally(() => {
      if (this.loadingAutoPolicy === attempt) {
        this.loadingAutoPolicy = undefined;
        this.loadingAutoPolicyMode = undefined;
      }
    });
    this.loadingAutoPolicy = attempt;
    return attempt;
  };

  readonly refreshProvider = async (): Promise<void> => {
    if (!this.started || this.stopped) return;
    if (!this.identityKey) return this.refresh();
    const { signal } = this.lifetime;
    const billing = this.refreshBillingMethods('manual');
    // An in-flight read may have taken its snapshot before the browser changed the account.
    await Promise.allSettled([this.refreshing, this.loadingPlans, this.loadingAmd]);
    if (signal.aborted) return;

    const catalog = this.refreshState('manual');
    const status =
      this.snapshot.account?.account.status === 'active'
        ? this.refreshAmd()
        : catalog.then(() => {
            if (!signal.aborted && this.snapshot.account?.account.status === 'active')
              return this.refreshAmd();
          });
    const results = await Promise.allSettled([catalog, status, billing]);
    await this.loadingPlans;
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  };

  async refreshBillingMethods(mode: CloudRefreshMode = 'manual'): Promise<void> {
    if (!this.started || this.stopped || !this.identityKey) return;
    if (this.loadingBillingMethods) return this.loadingBillingMethods;
    if (
      (mode === 'if-stale' || mode === 'background') &&
      this.snapshot.billing?.phase === 'ready' &&
      Date.now() - this.billingRefreshedAt <= BILLING_METHODS_STALE_MS
    )
      return;

    const signal = this.lifetime.signal;
    const attempt = this.loadBillingMethods(signal).finally(() => {
      if (this.loadingBillingMethods === attempt) this.loadingBillingMethods = undefined;
    });
    this.loadingBillingMethods = attempt;
    const phase = this.snapshot.billing?.phase;
    if (phase !== 'ready' && phase !== 'loading') {
      this.publish({ ...this.snapshot, billing: { phase: 'loading' } });
    }
    return attempt;
  }

  private async loadBillingMethods(signal: AbortSignal): Promise<void> {
    try {
      const session = await this.getBillingSession(signal);
      let result = CloudBillingMethodsSchema.safeParse(await session.get(BILLING_METHODS_PATH));
      signal.throwIfAborted();
      if (
        result.success &&
        result.data.channel_status === 'legacy' &&
        this.distributionChannel &&
        !this.legacyReentered
      ) {
        this.legacyReentered = true;
        await session.reenter();
        signal.throwIfAborted();
        result = CloudBillingMethodsSchema.safeParse(await session.get(BILLING_METHODS_PATH));
        signal.throwIfAborted();
      }

      this.billingRefreshedAt = Date.now();
      const billing: CloudBillingMethodsState = result.success
        ? { phase: 'ready', data: result.data }
        : { phase: 'unsupported' };
      if (JSON.stringify(billing) !== JSON.stringify(this.snapshot.billing)) {
        this.publish({ ...this.snapshot, billing });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (isHttpError(error) && error.status === 404) {
        this.publish({ ...this.snapshot, billing: { phase: 'unsupported' } });
        return;
      }
      this.reportBillingError(error);
    }
  }

  async createWebCheckout(planId?: string): Promise<CloudWebCheckoutSession> {
    const result = await this.postBilling(
      '/api/v1/account/billing/web-checkout',
      planId ? { plan_id: planId } : {},
      true,
    );
    return CloudWebCheckoutSessionSchema.parse(result);
  }

  async associateStoreAccount(provider: CloudStoreProvider): Promise<CloudStoreAccount> {
    return CloudStoreAccountSchema.parse(
      await this.postBilling('/api/v1/account/billing/store/associate', { provider }),
    );
  }

  async verifyStorePurchase({
    provider,
    purchaseReference,
    intent,
  }: CloudStorePurchaseInput): Promise<CloudStorePurchase> {
    const signal = this.lifetime.signal;
    const result = CloudStorePurchaseSchema.parse(
      await this.postBilling('/api/v1/account/billing/store/verify', {
        provider,
        purchase_reference: purchaseReference,
        intent,
      }),
    );
    if (result.status === 'active') {
      // Cloud has confirmed the purchase even if a follow-up catalog read fails.
      await this.refreshProvider().catch(() => {});
      signal.throwIfAborted();
    }
    return result;
  }

  async getAlipayQuote(planId: string, flowId?: string): Promise<CloudAlipayQuote> {
    const query = new URLSearchParams({ plan_id: planId });
    if (flowId) query.set('flow_id', flowId.toLowerCase());
    return this.requestAlipay(async (session) => {
      const response = await session.get(`${ALIPAY_QUOTE_PATH}?${query}`, {
        logPath: ALIPAY_QUOTE_PATH,
      });
      try {
        return { value: CloudAlipayQuoteSchema.parse(response) };
      } catch (error) {
        if (error instanceof z.ZodError) {
          cloudRuntimeLogger.warn('Alipay checkout failed', {
            serviceName: 'CloudRuntime',
            operation: 'alipay.quote',
            phase: 'parse_response',
            reasonCode: 'invalid_response_schema',
          });
        }
        throw error;
      }
    });
  }

  async createAlipayPurchase({
    planId,
    quoteVersion,
    offerType,
    flowId,
  }: CloudAlipayCreatePurchaseInput): Promise<CloudAlipayPurchase> {
    return this.requestAlipayPurchase((session) =>
      session.postJson(
        ALIPAY_PURCHASES_PATH,
        {
          plan_id: planId,
          quote_version: quoteVersion,
          offer_type: offerType,
          ...(flowId && { flow_id: flowId.toLowerCase() }),
        },
        { logPath: ALIPAY_PURCHASES_PATH },
      ),
    );
  }

  async getAlipayPurchase(purchaseId: string): Promise<CloudAlipayPurchase> {
    return this.alipayPurchaseRequest(purchaseId);
  }

  async checkAlipayPurchase(purchaseId: string): Promise<CloudAlipayPurchase> {
    return this.alipayPurchaseRequest(purchaseId, 'check');
  }

  async refreshAlipayPurchase(purchaseId: string): Promise<CloudAlipayPurchase> {
    return this.alipayPurchaseRequest(purchaseId, 'refresh');
  }

  async cancelAlipayPurchase(purchaseId: string): Promise<CloudAlipayPurchase> {
    return this.alipayPurchaseRequest(purchaseId, 'cancel');
  }

  private alipayPurchaseRequest(
    purchaseId: string,
    action?: 'check' | 'refresh' | 'cancel',
  ): Promise<CloudAlipayPurchase> {
    const path = `${ALIPAY_PURCHASES_PATH}/${encodeURIComponent(purchaseId)}`;
    const logPath = `${ALIPAY_PURCHASES_PATH}/[purchase-id]`;
    return this.requestAlipayPurchase((session) =>
      action
        ? session.postEmpty(`${path}/${action}`, { logPath: `${logPath}/${action}` })
        : session.get(path, { logPath }),
    );
  }

  private requestAlipayPurchase(
    request: (session: CloudSession) => Promise<unknown>,
  ): Promise<CloudAlipayPurchase> {
    return this.requestAlipay(async (session) => {
      const response = await request(session);
      try {
        const { purchase } = CloudAlipayPurchaseEnvelopeSchema.parse(response);
        return { value: purchase, purchase };
      } catch (error) {
        if (error instanceof z.ZodError) {
          cloudRuntimeLogger.warn('Alipay checkout failed', {
            serviceName: 'CloudRuntime',
            operation: 'alipay.purchase',
            phase: 'parse_response',
            reasonCode: 'invalid_response_schema',
          });
        }
        throw error;
      }
    });
  }

  private async requestAlipay<T>(
    request: (session: CloudSession) => Promise<{ value: T; purchase?: CloudAlipayPurchase }>,
  ): Promise<T> {
    const signal = this.lifetime.signal;
    try {
      const session = await this.getBillingSession(signal);
      const { value, purchase } = await request(session);
      signal.throwIfAborted();
      if (purchase?.status === 'paid') {
        await this.refreshProvider().catch(() => {});
        signal.throwIfAborted();
      }
      return value;
    } catch (error) {
      if (!signal.aborted) {
        const httpError = isHttpError(error) ? error : undefined;
        const failure = error instanceof CloudGatewayRequestError ? error : undefined;
        const status = httpError?.status ?? failure?.statusCode;
        const code = httpError?.code ?? failure?.code;
        if (status === 401) this.reportBillingError(error);
        else if (
          status === 404 &&
          (code === 'ALIPAY_CHECKOUT_UNAVAILABLE' || code === 'PAYMENT_METHOD_UNAVAILABLE')
        ) {
          void this.refreshBillingMethods('manual').catch(() => {});
        } else if (status === 404 && code === 'ALIPAY_PLAN_NOT_PURCHASABLE') {
          void this.refresh('manual').catch(() => {});
        }
      }
      throw error;
    }
  }

  async reenterSession(): Promise<void> {
    const signal = this.lifetime.signal;
    const session = await this.getBillingSession(signal);
    await this.loadingBillingMethods;
    signal.throwIfAborted();
    this.publish({ ...this.snapshot, billing: { phase: 'loading' } });
    try {
      this.legacyReentered = true;
      await session.reenter();
      signal.throwIfAborted();
    } catch (error) {
      if (!signal.aborted) this.reportBillingError(error);
      throw error;
    }
    await this.refreshProvider();
  }

  private async getBillingSession(signal: AbortSignal): Promise<CloudSession> {
    const source = this.source;
    const identity = source?.getIdentity();
    if (!this.started || this.stopped || !this.identityKey || !source || !identity)
      throw new CloudGatewayRequestError(401, 'AUTH_REQUIRED');
    if (!this.configuration) throw new CloudGatewayRequestError(503, 'CLOUD_SERVICE_UNAVAILABLE');
    return this.getSession(source, identity, this.configuration.apiOrigin, signal);
  }

  private async postBilling(
    path: string,
    body: unknown,
    refreshOnConflict = false,
  ): Promise<unknown> {
    const signal = this.lifetime.signal;
    try {
      const session = await this.getBillingSession(signal);
      const response = await session.postJson(path, body, { logPath: path });
      signal.throwIfAborted();
      return response;
    } catch (error) {
      if (!signal.aborted && isHttpError(error)) {
        if (error.status === 401) this.reportBillingError(error);
        if (
          error.status === 404 ||
          (refreshOnConflict && error.status === 409) ||
          error.code === 'PAYMENT_METHOD_UNAVAILABLE' ||
          error.code === 'STORE_PROVIDER_UNAVAILABLE'
        ) {
          void this.refreshBillingMethods('manual').catch(() => {});
        }
      }
      throw error;
    }
  }

  private reportBillingError(error: unknown): void {
    this.reportSessionIssue(error);
    const diagnostics = isHttpError(error)
      ? {
          code: error.code ?? (error.status === 401 ? 'AUTH_REQUIRED' : undefined),
          requestId: error.requestId,
        }
      : error instanceof CloudGatewayRequestError
        ? { code: error.code, requestId: error.gatewayRequestId }
        : {};
    this.publish({ ...this.snapshot, billing: { phase: 'error', ...diagnostics } });
  }

  private async loadGuestCatalog(signal: AbortSignal): Promise<void> {
    if (this.snapshot.guestCatalog !== 'ready')
      this.publish({
        ...this.emptyState(),
        guestCatalog: 'loading',
        plans: this.snapshot.plans,
        isRefreshing: this.snapshot.isRefreshing,
      });
    let resolvedPlans: CloudPlans | null = this.snapshot.plans;
    try {
      if (this.guestRetryUntil > Date.now())
        throw new CloudGatewayRequestError(429, 'RATE_LIMITED');
      const apiOrigin = await this.source?.getGuestCatalogOrigin?.(signal);
      signal.throwIfAborted();
      const config = CloudServiceConfigSchema.safeParse({ apiOrigin });
      if (!config.success) throw new CloudAccessError('unavailable');
      const origin = config.data.apiOrigin;
      const path = MODEL_CATALOG_PATH;
      let headers: Record<string, string> | undefined;
      try {
        const candidate = await cloudClientSignatureHeaders('GET', path, '');
        if (candidate['X-Signature']) headers = candidate;
      } catch {
        headers = undefined;
      }
      signal.throwIfAborted();
      const http = createHttpClient({
        serviceName: 'CloudRuntime',
        operation: 'cloud.guestCatalog',
        baseUrl: origin,
        timeoutMs: 20_000,
      });
      const catalogPromise = headers
        ? http.request({
            method: 'GET',
            path,
            headers,
            signal,
            credentials: 'omit',
            redirect: 'error',
            maxResponseBytes: 2 * 1024 * 1024,
          })
        : Promise.reject(new CloudAccessError('unavailable'));
      const plansPromise = http.request({
        method: 'GET',
        path: PUBLIC_PLANS_PATH,
        headers: { Accept: 'application/json' },
        signal,
        credentials: 'omit',
        redirect: 'error',
        maxResponseBytes: 1024 * 1024,
      });
      const [catalogResult, plansResult] = await Promise.allSettled([catalogPromise, plansPromise]);
      signal.throwIfAborted();
      const parsedPlans =
        plansResult.status === 'fulfilled'
          ? CloudPublicPlansSchema.safeParse(plansResult.value.data)
          : undefined;
      resolvedPlans = parsedPlans?.success
        ? bindPlansSubscriptionPageUrl(parsedPlans.data, origin)
        : this.snapshot.plans;
      if (catalogResult.status === 'rejected') throw catalogResult.reason;
      const { data: models } = CloudModelCatalogSchema.parse(catalogResult.value.data);
      const next: CloudState = {
        ...this.emptyState(),
        apiOrigin: origin,
        guestCatalog: 'ready',
        models,
        plans: resolvedPlans,
        ...(this.snapshot.autoPolicy !== undefined ? { autoPolicy: this.snapshot.autoPolicy } : {}),
      };
      const projected = collectProjectedModels(next, false);
      await this.project(projected.visible, signal, origin, projected.hidden);
      signal.throwIfAborted();
      this.guestOrigin = origin;
      this.modelRefreshedAt = Date.now();
      this.publish({
        ...next,
        ...(this.snapshot.autoPolicy !== undefined ? { autoPolicy: this.snapshot.autoPolicy } : {}),
      });
      void this.refreshAutoPolicy('if-stale').catch(() => {});
    } catch (error) {
      signal.throwIfAborted();
      const http429 = isHttpError(error) && error.status === 429;
      if (http429) this.rememberGuestRateLimit(error.retryAfter ?? null);
      if (
        (http429 || (error instanceof CloudGatewayRequestError && error.statusCode === 429)) &&
        this.snapshot.guestCatalog === 'ready' &&
        this.guestOrigin
      ) {
        this.publish({ ...this.snapshot, isRefreshing: false, plans: resolvedPlans });
        throw error;
      }
      this.guestOrigin = undefined;
      this.modelRefreshedAt = 0;
      this.autoPolicyRefreshedAt = 0;
      this.publish({ ...this.emptyState(), guestCatalog: 'error', plans: resolvedPlans });
      await this.project([], signal);
      throw error;
    }
  }

  private rememberGuestRateLimit(retryAfter: string | null): void {
    this.guestRetryUntil = Math.max(
      this.guestRetryUntil,
      cloudRetryDeadline(retryAfter, Date.now()),
    );
  }

  readonly refreshAmd = async (): Promise<void> => {
    if (!this.started || this.stopped || !this.identityKey) return;
    if (!this.loadingAmd) {
      const attempt = this.loadAmd(this.lifetime.signal).finally(() => {
        if (this.loadingAmd === attempt) this.loadingAmd = undefined;
      });
      this.loadingAmd = attempt;
    }
    await this.loadingAmd;
  };

  readonly createActivationEntry = async (modelId: string): Promise<string> => {
    const session = this.session;
    const amd = this.snapshot.amd;
    const model = this.snapshot.models.find((item) => item.id === modelId);
    if (
      !session ||
      !model ||
      this.snapshot.phase !== 'ready' ||
      this.snapshot.account?.account.status !== 'active'
    )
      throw new CloudAccessError('unavailable');
    const use = supportsCloudModelUse(model, 'agent') ? 'agent' : 'general';
    const reason = cloudModelUnavailable(this.snapshot, modelId, use);
    if (reason && reason !== 'activation_required') throw new CloudAccessError(reason);
    if (isCloudAmdModel(model)) {
      if (amd?.phase !== 'ready') throw new CloudAccessError('unavailable');
      const { activated, action } = amd.status;
      if (!activated && action !== 'register' && action !== 'login' && action !== 'continue')
        throw new CloudAccessError('unavailable');
    } else if (!model.activation_required) throw new CloudAccessError('unavailable');
    const path = cloudActivationPath(model.activation_endpoint, session.origin);
    const { signal } = this.lifetime;
    try {
      return readCloudActivationEntry(await session.postEmpty(path));
    } catch (error) {
      if (!signal.aborted) this.reportSessionIssue(error);
      throw error;
    }
  };

  private async loadAmd(signal: AbortSignal): Promise<void> {
    const previouslyActivated =
      this.snapshot.amd?.phase === 'ready' && this.snapshot.amd.status.activated;
    if (!this.snapshot.amd || this.snapshot.amd.phase === 'error')
      this.publish({ ...this.snapshot, amd: { phase: 'loading' } });
    try {
      if (!this.session || this.snapshot.phase === 'loading') await this.refreshState('admission');
      signal.throwIfAborted();
      const session = this.session;
      if (!session) throw new CloudAccessError('unavailable');
      const status = CloudAmdStatusSchema.parse(await session.get(CLOUD_AMD_STATUS_PATH));
      signal.throwIfAborted();
      this.publish({ ...this.snapshot, amd: { phase: 'ready', status } });
      if (status.activated !== previouslyActivated) {
        this.autoPolicyRefreshedAt = 0;
        void this.refreshAutoPolicy('manual').catch(() => {});
      }
    } catch (error) {
      if (signal.aborted) return;
      this.reportSessionIssue(error);
      const unsupported = isHttpError(error) && error.status === 404;
      this.publish({ ...this.snapshot, amd: { phase: unsupported ? 'unsupported' : 'error' } });
    }
  }

  private needsAutoPolicyRefresh(): boolean {
    const policy = this.snapshot.autoPolicy;
    if (!policy) return true;
    const intervalMs = policy.refresh_interval_seconds * 1000;
    return Date.now() - this.autoPolicyRefreshedAt >= intervalMs;
  }

  private recordAutoPolicyRetryAfter(seq: number, retryAfter: string | null): void {
    if (seq < this.autoPolicyCommittedSeq || seq < this.autoPolicyRetrySeq) return;
    this.autoPolicyRetrySeq = seq;
    this.autoPolicyRetryUntil = Math.max(
      this.autoPolicyRetryUntil,
      cloudRetryDeadline(retryAfter, Date.now(), MAX_AUTO_POLICY_RETRY_AFTER_MS),
    );
  }

  private clearAutoStickiness(identityKey: string, signal: AbortSignal): Promise<void> {
    const assertWritable = () => {
      signal.throwIfAborted();
      storageMutationGate.assertWritable();
    };
    const work = this.projection
      .catch(() => {})
      .then(async () => {
        signal.throwIfAborted();
        while (storageMutationGate.isFrozen) await storageMutationGate.waitUntilWritable(signal);
        signal.throwIfAborted();
        this.writingCatalog = true;
        try {
          await this.db.withWriteTx((tx) =>
            clearAutoModelChoicesForIdentity(tx, identityKey, assertWritable),
          );
          this.pendingAutoStickinessClears.delete(identityKey);
        } catch (error) {
          signal.throwIfAborted();
          loggerService
            .withContext('CloudRuntime')
            .warn('Could not clear persisted Auto model choices after withdrawal', error as Error);
        } finally {
          this.writingCatalog = false;
        }
      });
    this.projection = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  private async commitAutoPolicy(
    policy: CloudEffectiveAutoModelPolicy,
    seq: number,
    origin: string,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (seq < this.autoPolicyCommittedSeq) return;
    this.autoPolicyCommittedSeq = seq;
    this.autoPolicyRefreshedAt = Date.now();
    if (seq > this.autoPolicyRetrySeq) this.autoPolicyRetryUntil = 0;

    const previousPolicy = this.snapshot.autoPolicy;
    const withdrew = !policy.enabled && (!previousPolicy || previousPolicy.enabled);
    if (withdrew) {
      this.autoModelEpoch++;
      this.pendingAutoStickinessClears.add(
        this.autoIdentityKey ?? JSON.stringify(['guest', origin]),
      );
      // Revoke admission before waiting for a catalog write or a storage freeze.
      this.publish({ ...this.snapshot, autoPolicy: policy });
    }
    for (const key of this.pendingAutoStickinessClears) {
      await this.clearAutoStickiness(key, signal);
      signal.throwIfAborted();
      if (seq < this.autoPolicyCommittedSeq) return;
    }

    const next: CloudState = { ...this.snapshot, autoPolicy: policy };
    const changed = !isSameAutoPolicy(previousPolicy, policy);
    const signedIn = Boolean(this.identityKey);
    const catalogReady = signedIn ? next.phase === 'ready' : next.guestCatalog === 'ready';

    if (changed) {
      if (catalogReady) {
        const projected = collectProjectedModels(next, signedIn);
        await this.project(projected.visible, signal, origin, projected.hidden);
        signal.throwIfAborted();
      }
      if (seq < this.autoPolicyCommittedSeq) return;
      if (!withdrew) this.publish({ ...this.snapshot, autoPolicy: policy });
    }

    await this.adoptPendingCloudDefault(signal);
  }

  private async adoptPendingCloudDefault(signal: AbortSignal): Promise<void> {
    if (!this.identityKey || this.snapshot.phase !== 'ready') return;
    const shouldAdoptActivation = this.pendingPlanActivationAdoption;
    const shouldAdoptSignIn = this.pendingDefaultAdoption;
    if (!shouldAdoptSignIn && !shouldAdoptActivation) return;

    const state = this.snapshot;
    const adoptionTime = Date.now();
    const defaultModelId = resolveCloudDefaultModelId(state, adoptionTime);
    const projected = collectProjectedModels(state, true);
    const defaultModel = defaultModelId
      ? (projected.visible.find((model) => model.id === defaultModelId) ??
        state.models.find((model) => model.id === defaultModelId))
      : undefined;

    if (shouldAdoptSignIn) {
      this.pendingDefaultAdoption = false;
    }
    if (shouldAdoptActivation) {
      if (defaultModel && !defaultModel.is_free) {
        const switched = await this.adoptPaidActivationDefault(
          state.models,
          defaultModel.id,
          defaultModel.display_name ?? defaultModel.id,
          signal,
        );
        if (switched && !signal.aborted) this.defaultModelSwitches.fire(switched);
      }
      return;
    }
    if (defaultModel) {
      await this.adoptDefaultModel(defaultModel.id, signal);
      signal.throwIfAborted();
    }
  }

  private async adoptPaidActivationDefault(
    models: readonly CloudModel[],
    modelId: string,
    modelName: string,
    signal: AbortSignal,
  ): Promise<CloudDefaultModelSwitch | undefined> {
    this.pendingPlanActivationAdoption = false;
    const freeModelIds = new Set(
      models
        .filter((model) => model.is_free)
        .map((model) => createUniqueModelId(CLOUD_PROVIDER_ID, model.id)),
    );
    const adopted = await this.adoptDefaultModel(modelId, signal, freeModelIds);
    signal.throwIfAborted();
    return adopted ? { modelId, modelName } : undefined;
  }

  private async loadAutoPolicy(signal: AbortSignal, seq: number): Promise<void> {
    if (this.identityKey) {
      const identity = this.source?.getIdentity();
      if (!this.source || !identity || !this.configuration) return;
      const session = await this.getSession(
        this.source,
        identity,
        this.configuration.apiOrigin,
        signal,
      );
      let policy: CloudEffectiveAutoModelPolicy | undefined;
      try {
        policy = await this.fetchSignedAutoPolicy(session, signal, seq);
      } catch (error) {
        if (signal.aborted) return;
        this.reportSessionIssue(error);
        throw error;
      }
      if (policy === undefined) return;
      await this.commitAutoPolicy(policy, seq, session.origin, signal);
      return;
    }

    const origin =
      this.guestOrigin ??
      CloudServiceConfigSchema.safeParse({
        apiOrigin: await this.source?.getGuestCatalogOrigin?.(signal),
      }).data?.apiOrigin;
    signal.throwIfAborted();
    if (!origin) return;
    const policy = await this.fetchGuestAutoPolicy(origin, signal, seq);
    if (policy === undefined) return;
    await this.commitAutoPolicy(policy, seq, origin, signal);
  }

  private async fetchSignedAutoPolicy(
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
        this.recordAutoPolicyRetryAfter(seq, error.retryAfter ?? null);
        return undefined;
      }
      if (isHttpError(error) && cloudSessionIssue(error.status, error.code)) {
        throw error;
      }
      return undefined;
    }
  }

  private async fetchGuestAutoPolicy(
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
        this.recordAutoPolicyRetryAfter(seq, error.retryAfter ?? null);
        return undefined;
      }
      return undefined;
    }
  }

  private reportSessionIssue(error: unknown) {
    if (!isHttpError(error)) return undefined;
    const issue = cloudSessionIssue(error.status, error.code);
    if (issue)
      this.publish({ ...this.snapshot, phase: 'error', accountIssue: issue, isRefreshing: false });
    return issue;
  }

  private needsModelRefresh(): boolean {
    const ready = this.identityKey
      ? this.snapshot.phase === 'ready'
      : this.snapshot.guestCatalog === 'ready';
    return !ready || Date.now() - this.modelRefreshedAt > 30_000;
  }

  private async refreshState(mode: 'background' | 'manual' | 'admission'): Promise<void> {
    if (!this.started || this.stopped) return;
    const current = this.lifetime.signal;
    if (mode !== 'background') this.publish({ ...this.snapshot, isRefreshing: true });
    if (!this.refreshing) {
      const read = this.identityKey ? this.load(current, mode) : this.loadGuestCatalog(current);
      const attempt = read.finally(() => {
        if (this.refreshing === attempt) this.refreshing = undefined;
      });
      this.refreshing = attempt;
    }
    try {
      await this.refreshing;
    } catch (error) {
      const accessFailure =
        error instanceof CloudAccessError ||
        (isHttpError(error) && (error.status === 401 || error.status === 403));
      if (
        this.identityKey &&
        !current.aborted &&
        (mode !== 'background' || this.snapshot.phase !== 'ready' || accessFailure) &&
        !this.reportSessionIssue(error)
      )
        this.publish({ ...this.snapshot, phase: 'error', isRefreshing: false });
      throw error;
    }
    current.throwIfAborted();
    if (
      mode !== 'admission' &&
      this.session &&
      this.snapshot.account?.account.status === 'active'
    ) {
      this.refreshPlans(this.session, current);
      if (this.pendingBillingRefresh) {
        this.pendingBillingRefresh = false;
        void this.refreshBillingMethods('if-stale').catch(() => {});
      }
    }
  }

  readonly getRelayGrant: RelayGrantProvider = async (audience, rejectedGrant) => {
    if (this.stopped || isEnterpriseProfile()) throw new RelayAdmissionError('relay-unavailable');
    if (!this.started) throw new RelayAdmissionError('relay-unavailable', true);
    const source = this.source;
    const identity = source?.getIdentity();
    if (source?.isRestoring?.() && !identity)
      throw new RelayAdmissionError('relay-unavailable', true);
    if (!source || !identity) throw new RelayAdmissionError('relay-sign-in-required');

    const { signal } = this.lifetime;
    try {
      const origin = this.configuration?.apiOrigin;
      if (!origin) throw new RelayAdmissionError('relay-unavailable', true);
      if (officialRelayCloudOrigin(audience) !== origin)
        throw new RelayAdmissionError('relay-region-mismatch');
      const session = await this.getSession(source, identity, origin, signal);
      return await session.getRelayGrant(audience, rejectedGrant);
    } catch (error) {
      // An identity change aborts this attempt. Never use its old credentials, but let the next
      // attempt use the newly selected account/services.
      if (signal.aborted) {
        if (!this.stopped && (source.getIdentity() || source.isRestoring?.()))
          throw new RelayAdmissionError('relay-unavailable', true);
        throw new RelayAdmissionError('relay-sign-in-required');
      }
      throw relayGrantFailure(error);
    }
  };

  private async getSession(
    source: CloudIdentitySource,
    identity: CloudIdentity,
    apiOrigin: string,
    signal: AbortSignal,
  ): Promise<CloudSession> {
    this.device ??= loadCloudDevice().catch((error: unknown) => {
      this.device = undefined;
      throw error;
    });
    const device = await this.device;
    signal.throwIfAborted();
    return (this.session ??= new CloudSession(
      apiOrigin,
      identity,
      source,
      device,
      this.version,
      signal,
      this.distributionChannel,
    ));
  }

  private async load(
    signal: AbortSignal,
    mode: 'manual' | 'background' | 'admission',
  ): Promise<void> {
    const identity = this.source?.getIdentity();
    if (!this.source || !identity) throw new CloudAccessError('unavailable');
    signal.throwIfAborted();
    const configuration = this.configuration;
    if (!configuration) throw new CloudAccessError('unavailable');
    const session = await this.getSession(this.source, identity, configuration.apiOrigin, signal);
    const quotaRevision = this.quotaRevision;
    const policySeqBeforeLoad = this.autoPolicySeq;
    const shouldFetchPolicy = mode !== 'admission' || this.needsAutoPolicyRefresh();
    const policyMode: CloudRefreshMode = mode === 'admission' ? 'if-stale' : 'background';
    const accountPromise = session.get(ACCOUNT_PATH);
    const catalogPromise = session.get(MODEL_CATALOG_PATH);
    if (shouldFetchPolicy) void this.refreshAutoPolicy(policyMode).catch(() => {});
    const [accountRead, catalogRead] = await Promise.allSettled([accountPromise, catalogPromise]);
    signal.throwIfAborted();
    if (catalogRead.status === 'rejected') {
      const accountUnauthorized =
        accountRead.status === 'rejected' &&
        isHttpError(accountRead.reason) &&
        accountRead.reason.status === 401;
      if (accountUnauthorized) throw accountRead.reason;
      throw catalogRead.reason;
    }
    const { data: models } = CloudModelCatalogSchema.parse(catalogRead.value);
    if (accountRead.status === 'rejected') {
      if (mode !== 'background' || this.snapshot.phase !== 'ready') {
        // The signed directory remains browsable while personal admission is unavailable.
        this.publish({ ...this.snapshot, phase: 'error', models, isRefreshing: false });
      }
      throw accountRead.reason;
    }
    const account = CloudAccountSchema.parse(accountRead.value);
    if (account.account.id !== identity.profileId) throw new CloudAccessError('unavailable');
    const checkedAt = Date.now();
    // Keep the previous effective set as observed, since recomputing it at checkedAt
    // would miss a time-based expiry with an otherwise unchanged account payload.
    const entitlements = JSON.stringify(
      account.entitlements
        .filter((entry) => isEffectiveEntitlement(entry, checkedAt))
        .map((entry) =>
          JSON.stringify([entry.plan_id, entry.status, entry.is_free, [...entry.model_ids].sort()]),
        )
        .sort(),
    );
    if (
      this.effectiveEntitlements !== undefined &&
      entitlements !== this.effectiveEntitlements &&
      this.autoPolicyCommittedSeq <= policySeqBeforeLoad
    ) {
      this.autoPolicyRefreshedAt = 0;
      // A policy request predating this account read cannot restore the old entitlement set.
      this.autoPolicyCommittedSeq = policySeqBeforeLoad + 1;
      if (this.autoPolicySeq === policySeqBeforeLoad) {
        this.loadingAutoPolicy = undefined;
        this.loadingAutoPolicyMode = undefined;
      }
      if (this.snapshot.autoPolicy?.enabled)
        this.publish({ ...this.snapshot, autoPolicy: undefined });
      if (this.autoPolicySeq === policySeqBeforeLoad)
        void this.refreshAutoPolicy('if-stale').catch(() => {});
    }
    const buildNextState = (autoPolicy: CloudState['autoPolicy']): CloudState => ({
      phase: 'ready',
      isRefreshing: false,
      account,
      apiOrigin: configuration.apiOrigin,
      plans: this.snapshot.plans,
      models,
      ...(autoPolicy !== undefined ? { autoPolicy } : {}),
    });
    let projectedPolicy = this.snapshot.autoPolicy;
    let next = buildNextState(projectedPolicy);
    let projected = collectProjectedModels(next, true);
    await this.project(projected.visible, signal, configuration.apiOrigin, projected.hidden);
    signal.throwIfAborted();
    while (!isSameAutoPolicy(projectedPolicy, this.snapshot.autoPolicy)) {
      projectedPolicy = this.snapshot.autoPolicy;
      next = buildNextState(projectedPolicy);
      projected = collectProjectedModels(next, true);
      await this.project(projected.visible, signal, configuration.apiOrigin, projected.hidden);
      signal.throwIfAborted();
    }
    const adoptionTime = Date.now();
    const hasActivePaidEntitlement = getActiveCloudEntitlements(next, adoptionTime).length > 0;
    if (!hasActivePaidEntitlement) {
      this.pendingPlanActivationAdoption = false;
    } else if (this.hadActivePaidEntitlement === false) {
      this.pendingPlanActivationAdoption = true;
    }
    this.hadActivePaidEntitlement = hasActivePaidEntitlement;
    this.effectiveEntitlements = entitlements;
    this.modelRefreshedAt = checkedAt;
    this.refreshedQuotaRevision = quotaRevision;
    this.publish({
      ...next,
      ...(this.snapshot.autoPolicy !== undefined ? { autoPolicy: this.snapshot.autoPolicy } : {}),
      plans: this.snapshot.plans,
      amd: this.snapshot.amd,
      distributionChannel: this.snapshot.distributionChannel,
      accountClosure: this.snapshot.accountClosure,
      billing: this.snapshot.billing,
    });
    const pendingPolicy = this.loadingAutoPolicy;
    if (pendingPolicy && (this.pendingDefaultAdoption || this.pendingPlanActivationAdoption)) {
      void pendingPolicy
        .catch(() => {})
        .then(() => {
          if (!signal.aborted) void this.adoptPendingCloudDefault(signal).catch(() => {});
        });
    } else {
      await this.adoptPendingCloudDefault(signal);
    }
  }

  /** Plan descriptions and sidebar metadata can load after account and model admission. */
  private refreshPlans(session: CloudSession, signal: AbortSignal): void {
    if (this.loadingPlans) return;
    const apiOrigin = this.configuration?.apiOrigin;
    const attempt = session
      .get('/api/v1/account/plans')
      .then((data) => {
        const plans = bindPlansSubscriptionPageUrl(CloudPlansSchema.parse(data), apiOrigin);
        signal.throwIfAborted();
        this.publish({ ...this.snapshot, plans });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        this.reportSessionIssue(error);
        loggerService
          .withContext('CloudRuntime')
          .warn('Could not load Cloud plan display metadata', error as Error);
      })
      .finally(() => {
        if (this.loadingPlans === attempt) this.loadingPlans = undefined;
      });
    this.loadingPlans = attempt;
  }

  /** The closure belongs to the account selected during model resolution, including before send. */
  createModelFetch(modelId: string, use: CloudModelUse): typeof fetch {
    const identityKey = this.identityKey;
    const lifetime = this.lifetime.signal;
    return async (input, init) => {
      lifetime.throwIfAborted();
      if (identityKey !== this.identityKey || this.stopped || !this.started)
        throw new CloudAccessError('signed_out');
      if (!identityKey && this.guestRetryUntil > Date.now())
        throw new CloudGatewayRequestError(429, 'RATE_LIMITED');
      if (identityKey && this.gatewayCooldown && this.gatewayCooldown.until > Date.now())
        throw new CloudGatewayRequestError(429, this.gatewayCooldown.code);
      if ((this.modelRetryUntil.get(modelId) ?? 0) > Date.now())
        throw new CloudGatewayRequestError(429, 'RATE_LIMITED', undefined, undefined, true);
      if (this.needsModelRefresh()) {
        try {
          // Sending revalidates account/model admission without refreshing badge metadata.
          await this.refreshState('admission');
        } catch (error) {
          lifetime.throwIfAborted();
          if (
            !identityKey &&
            (this.guestRetryUntil > Date.now() || (isHttpError(error) && error.status === 429))
          )
            throw new CloudGatewayRequestError(429, 'RATE_LIMITED');
          throw new CloudAccessError(this.snapshot.accountIssue ?? 'unavailable');
        }
      }
      lifetime.throwIfAborted();
      const reason = cloudModelUnavailable(this.snapshot, modelId, use);
      if (reason) throw new CloudAccessError(reason);
      const session = this.session;
      const origin = identityKey ? session?.origin : this.guestOrigin;
      if (!origin || (identityKey && !session)) throw new CloudAccessError('unavailable');
      const request = new Request(input, init);
      const url = new URL(request.url);
      const model = this.snapshot.models.find((entry) => entry.id === modelId)!;
      const path =
        model.endpoint_type === 'anthropic-messages' ? '/v1/messages' : '/v1/chat/completions';
      // Pi's Anthropic SDK adds this marker; Cloud signs and serves the canonical messages route.
      if (model.endpoint_type === 'anthropic-messages' && url.search === '?beta=true')
        url.search = '';
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        url.pathname !== path ||
        url.search ||
        url.hash ||
        request.method !== 'POST'
      )
        throw new CloudAccessError('unavailable');
      const body = await request.text();
      const json = safeParseJson(body);
      if (
        !json.ok ||
        json.value === null ||
        typeof json.value !== 'object' ||
        Array.isArray(json.value) ||
        !('model' in json.value) ||
        json.value.model !== modelId
      )
        throw new CloudAccessError('not_entitled');
      const controller = new AbortController();
      const linked = linkAbortSignals([lifetime, request.signal, controller.signal]);
      let completed = false;
      const complete = () => {
        if (completed) return;
        completed = true;
        linked.dispose();
        if (session && !lifetime.aborted) this.quotaRevision++;
      };
      try {
        const idempotencyKey = session ? createCloudIdempotencyKey() : undefined;
        const send = async () => {
          const signed = session
            ? await session.headers('POST', path, body, idempotencyKey)
            : await cloudClientSignatureHeaders('POST', path, body);
          linked.signal.throwIfAborted();
          if (!session && (!signed['X-Signature'] || origin !== this.guestOrigin))
            throw new CloudAccessError('unavailable');
          const currentModel = this.snapshot.models.find((item) => item.id === modelId);
          if (currentModel?.endpoint_type !== model.endpoint_type)
            throw new CloudAccessError('unavailable');
          const currentReason = cloudModelUnavailable(this.snapshot, modelId, use);
          if (currentReason) throw new CloudAccessError(currentReason);
          const headers = new Headers(signed);
          headers.set('content-type', 'application/json');
          // Only protocol headers cross this boundary; SDK keys and arbitrary extra headers do not.
          const anthropicVersion = request.headers.get('anthropic-version');
          if (anthropicVersion) headers.set('anthropic-version', anthropicVersion);
          const timer = setTimeout(() => {
            controller.abort(
              Object.assign(new Error('Cloud response headers timed out after 60 seconds.'), {
                name: 'TimeoutError',
                code: 'cloud_response_headers_timeout',
                retryable: true,
                timeoutMs: MODEL_RESPONSE_HEADERS_TIMEOUT_MS,
              }),
            );
          }, MODEL_RESPONSE_HEADERS_TIMEOUT_MS);
          try {
            const response = await raceAbort(
              expoFetch(url.toString(), {
                method: 'POST',
                headers,
                body,
                signal: linked.signal,
                credentials: 'omit',
                redirect: 'error',
              }),
              linked.signal,
            );
            return { response, authorization: signed.authorization };
          } finally {
            // Only waiting for headers is bounded here; Pi owns idle time during the body.
            clearTimeout(timer);
          }
        };
        const response = await this.sendModel(modelId, session, linked.signal, send);
        linked.signal.throwIfAborted();
        if (!response.ok) {
          complete();
          return response;
        }
        if (!response.body) {
          complete();
          return response;
        }
        const source = response.body;
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        const stream = new ReadableStream<Uint8Array>(
          {
            async pull(controller) {
              try {
                linked.signal.throwIfAborted();
                reader ??= source.getReader();
                const chunk = await reader.read();
                linked.signal.throwIfAborted();
                if (chunk.done) {
                  controller.close();
                  reader.releaseLock();
                  complete();
                } else controller.enqueue(chunk.value);
              } catch (error) {
                controller.error(error);
                reader?.releaseLock();
                complete();
              }
            },
            async cancel(reason) {
              try {
                await (reader ? reader.cancel(reason) : source.cancel(reason));
              } finally {
                reader?.releaseLock();
                complete();
              }
            },
          },
          { highWaterMark: 0 },
        );
        // RN's Response constructor stringifies streams. Preserve Expo's response, as Pi's
        // transport adapter does, and allow that adapter to wrap the body for retry classification.
        Object.defineProperty(response, 'body', {
          configurable: true,
          value: stream,
        });
        return response;
      } catch (error) {
        complete();
        const issue = session && !lifetime.aborted && this.reportSessionIssue(error);
        if (issue) throw new CloudAccessError(issue);
        throw error;
      }
    };
  }

  private async sendModel(
    modelId: string,
    session: CloudSession | undefined,
    signal: AbortSignal,
    send: () => Promise<{ response: Response; authorization?: string }>,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const { response, authorization } = await send();
      signal.throwIfAborted();
      if (response.ok) return response;
      // Preserve the original error response for the protocol SDK when the gateway forwards an upstream error.
      const payload = await response
        .clone()
        .json()
        .catch(() => undefined);
      const code = readCloudGatewayCode(payload, response.headers.get('Cherry-Error-Code'));
      signal.throwIfAborted();
      if (attempt === 0 && session?.recoverRequest(response.status, code, authorization)) {
        await response.body?.cancel().catch(() => {});
        continue;
      }
      const { status } = response;
      const isUpstream429 = status === 429 && !code && payload !== undefined;
      if (status === 429 && code !== 'QUOTA_EXHAUSTED') {
        const retryAfter = response.headers.get('retry-after');
        if (isUpstream429)
          this.modelRetryUntil.set(
            modelId,
            Math.max(
              this.modelRetryUntil.get(modelId) ?? 0,
              cloudRetryDeadline(retryAfter, Date.now()),
            ),
          );
        else if (session) {
          const until = cloudRetryDeadline(retryAfter, Date.now());
          if (!this.gatewayCooldown || until >= this.gatewayCooldown.until)
            this.gatewayCooldown = { until, code: code ?? 'RATE_LIMITED' };
        } else this.rememberGuestRateLimit(retryAfter);
      }
      if (session && code === 'QUOTA_EXHAUSTED') {
        void this.refreshState('background').catch(() => {});
      }
      const accountIssue = session && code && cloudSessionIssue(status, code);
      if (accountIssue) this.publish({ ...this.snapshot, phase: 'error', accountIssue });
      if (
        session &&
        (code === 'AMD_CREDENTIAL_INVALID' ||
          code === 'AMD_ACTIVATION_REQUIRED' ||
          code === 'AMD_ACCESS_DENIED')
      )
        void this.refreshAmd();
      if (
        code === 'MODEL_UNAVAILABLE' ||
        code === 'ENTITLEMENT_INACTIVE' ||
        code === 'AMD_CREDENTIAL_INVALID' ||
        code === 'AMD_ACTIVATION_REQUIRED' ||
        code === 'AMD_ACCESS_DENIED'
      ) {
        this.autoPolicyRefreshedAt = 0;
        void this.refreshState('admission').catch(() => {});
      }
      if (!code && status !== 429 && (session || status !== 401)) return response;
      await response.body?.cancel().catch(() => {});
      const failureCode =
        !session && status === 401 ? 'cloud_unavailable' : (code ?? 'RATE_LIMITED');
      throw new CloudGatewayRequestError(
        status,
        failureCode,
        readGatewayRequestId(response.headers),
        isUpstream429 ? readCloudUpstreamErrorBody(payload) : undefined,
        isUpstream429,
      );
    }
  }

  private project(
    models: CloudState['models'],
    signal: AbortSignal,
    origin = this.configuration?.apiOrigin ?? null,
    hiddenModels: CloudState['models'] = [],
  ): Promise<void> {
    const catalog = JSON.stringify([origin, models, hiddenModels]);
    const assertWritable = () => {
      signal.throwIfAborted();
      storageMutationGate.assertWritable();
    };
    const work = this.projection
      .catch(() => {})
      .then(async () => {
        signal.throwIfAborted();
        if (this.projectedCatalog === catalog) return;
        while (storageMutationGate.isFrozen) await storageMutationGate.waitUntilWritable(signal);
        signal.throwIfAborted();
        this.writingCatalog = true;
        try {
          const ids = await this.db.withWriteTx((tx) =>
            hiddenModels.length > 0
              ? projectCloudModels(tx, origin, models, assertWritable, hiddenModels)
              : projectCloudModels(tx, origin, models, assertWritable),
          );
          signal.throwIfAborted();
          this.projectedCatalog = catalog;
          publishDataApiChanges([
            '/providers',
            '/providers/page',
            `/providers/${CLOUD_PROVIDER_ID}`,
            '/models',
            ...ids.map((id) => `/models/${id}`),
            ...(ids.length > 0 ? ['/agents'] : []),
          ]);
        } finally {
          this.writingCatalog = false;
        }
      });
    this.projection = work;
    // Identity changes cannot await storage; requests are already revoked synchronously.
    void work.catch(() => {});
    return work;
  }

  private adoptDefaultModel(
    modelId: string,
    signal: AbortSignal,
    activationFreeModelIds?: ReadonlySet<UniqueModelId>,
  ): Promise<boolean> {
    const assertWritable = () => {
      signal.throwIfAborted();
      storageMutationGate.assertWritable();
    };
    const work = this.projection
      .catch(() => {})
      .then(async () => {
        signal.throwIfAborted();
        while (storageMutationGate.isFrozen) await storageMutationGate.waitUntilWritable(signal);
        signal.throwIfAborted();
        this.writingCatalog = true;
        try {
          return await adoptCloudDefaultModel(
            { db: this.db, preference: this.preference },
            modelId,
            assertWritable,
            activationFreeModelIds,
          );
        } catch (error) {
          signal.throwIfAborted();
          loggerService
            .withContext('CloudRuntime')
            .warn('Could not adopt the Cherry Cloud default model', error as Error);
          return false;
        } finally {
          this.writingCatalog = false;
        }
      });
    this.projection = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  hasPendingStorageWork(): boolean {
    return this.writingCatalog;
  }

  private publish(state: CloudState): void {
    const becameReady = state.phase === 'ready' && this.snapshot.phase !== 'ready';
    this.snapshot = state;
    this.changes.fire();
    if (becameReady) this.relayAccessChanges.fire();
  }

  protected override async onStop(): Promise<void> {
    this.stopped = true;
    this.gatewayCooldown = undefined;
    this.modelRetryUntil.clear();
    this.lifetime.abort();
    this.session = undefined;
    this.pendingBillingRefresh = false;
    this.legacyReentered = false;
    this.billingRefreshedAt = 0;
    this.autoPolicySeq = 0;
    this.autoPolicyCommittedSeq = 0;
    this.autoPolicyRetrySeq = 0;
    this.autoPolicyRefreshedAt = 0;
    this.autoPolicyRetryUntil = 0;
    this.loadingAutoPolicy = undefined;
    this.loadingAutoPolicyMode = undefined;
    this.publish(EMPTY);
    await Promise.allSettled([
      this.refreshing,
      this.loadingPlans,
      this.loadingBillingMethods,
      this.loadingAmd,
      this.loadingAutoPolicy,
      this.projection,
    ]);
  }
}
