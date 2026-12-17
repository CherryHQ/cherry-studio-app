import * as z from 'zod';

import type { CloudDistributionChannel } from './cloudDistributionChannel';

export type { CloudDistributionChannel } from './cloudDistributionChannel';

export const CLOUD_PROVIDER_ID = 'cherryai-subscription';
export const CLOUD_PROVIDER_NAME = 'CherryAI';
export const CLOUD_DEFAULT_CHAT_ENDPOINT = 'anthropic-messages' as const;
export type CloudModelUse = 'agent' | 'general';

const UnitsSchema = z.number().int().nonnegative();
export const CloudQuotaWindowSchema = z.object({
  window_type: z.enum(['rolling', 'calendar_day', 'subscription_month']),
  duration_seconds: z.number().int().positive(),
  limit_units: UnitsSchema,
  used_units: UnitsSchema,
  active_reserved_units: UnitsSchema,
  remaining_units: UnitsSchema,
  next_recovery_at: z.iso.datetime().optional(),
  period_start: z.iso.datetime().optional(),
  period_end: z.iso.datetime().optional(),
});
export const CloudQuotaPoolSchema = z
  .object({
    allocation_id: z.string().min(1),
    display_name: z.string(),
    measurement_kind: z.enum(['money', 'requests']),
    currency: z.enum(['CNY', 'USD']).optional(),
    model_ids: z.array(z.string()),
    windows: z.array(CloudQuotaWindowSchema),
  })
  .refine(
    (pool) => pool.measurement_kind !== 'money' || pool.currency !== undefined,
    'Money pools require a currency',
  );
function planDisplayText(maxLength: number) {
  return z
    .string()
    .refine((value) => !/\p{Cc}/u.test(value))
    .trim()
    .refine((value) => value.length > 0 && [...value].length <= maxLength)
    .optional()
    .catch(undefined);
}

const PlanDisplayTextSchema = z.object({
  subtitle: planDisplayText(160),
  badge: planDisplayText(32),
  highlights: z
    .array(planDisplayText(120))
    .transform((items) => {
      const valid = items.filter((item) => item !== undefined).slice(0, 6);
      return valid.length === 0 ? undefined : valid;
    })
    .optional()
    .catch(undefined),
});

const PlanDisplaySchema = PlanDisplayTextSchema.extend({
  sort_order: z.number().int().min(0).max(9999).optional().catch(undefined),
  localizations: z
    .object({
      en: PlanDisplayTextSchema.optional().catch(undefined),
      'zh-CN': PlanDisplayTextSchema.optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

export type CloudPlanDisplay = z.infer<typeof PlanDisplaySchema>;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const HttpsUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => !/\p{Cc}/u.test(value) && isHttpsUrl(value), 'Must be an HTTPS URL');

const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);

export const CloudSubscriptionDualColorSchema = z.object({
  light: HexColorSchema.optional(),
  dark: HexColorSchema.optional(),
});

export const CloudSubscriptionLocalizedTextSchema = z.union([
  z
    .string()
    .trim()
    .refine((value) => !/\p{Cc}/u.test(value) && value.length > 0 && [...value].length <= 160),
  z.object({
    en: planDisplayText(160),
    'zh-CN': planDisplayText(160),
  }),
]);

export const CloudSubscriptionHighlightIconSchema = z.enum([
  'check',
  'sparkles',
  'shield',
  'cloud',
  'globe',
  'bot',
  'brain',
  'gauge',
  'clock',
  'lock',
]);

const CloudSubscriptionHighlightItemSchema = z.object({
  icon: CloudSubscriptionHighlightIconSchema.optional().catch(undefined),
  text: CloudSubscriptionLocalizedTextSchema,
});

export const CloudSubscriptionPageSectionSchema = z.discriminatedUnion('type', [
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('media'),
    image_url: HttpsUrlSchema,
    aspect_ratio: z.number().min(0.4).max(4).optional(),
    caption: CloudSubscriptionLocalizedTextSchema.optional(),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('highlights'),
    items: z.array(CloudSubscriptionHighlightItemSchema).min(1).max(8),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('allowances'),
    visible: z.boolean(),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('note'),
    text: CloudSubscriptionLocalizedTextSchema,
  }),
]);

const CloudSubscriptionPlanOverrideSchema = z.object({
  badge: CloudSubscriptionLocalizedTextSchema.optional(),
  title: CloudSubscriptionLocalizedTextSchema.optional(),
  subtitle: CloudSubscriptionLocalizedTextSchema.optional(),
  hero_image_url: HttpsUrlSchema.optional(),
  cta_label_template: CloudSubscriptionLocalizedTextSchema.optional(),
  highlights: z.array(CloudSubscriptionHighlightItemSchema).min(1).max(8).optional(),
});

export const CloudSubscriptionPageConfigSchema = z.object({
  version: z.literal(1),
  background: z
    .object({
      image_url: HttpsUrlSchema.optional(),
      color: CloudSubscriptionDualColorSchema.optional(),
      overlay_opacity: z.number().min(0).max(0.85).optional(),
    })
    .optional(),
  header: z
    .object({
      title: CloudSubscriptionLocalizedTextSchema.optional(),
    })
    .optional(),
  hero: z
    .object({
      image_url: HttpsUrlSchema.optional(),
      image_aspect_ratio: z.number().min(0.4).max(4).optional(),
      badge: CloudSubscriptionLocalizedTextSchema.optional(),
      title: CloudSubscriptionLocalizedTextSchema.optional(),
      subtitle: CloudSubscriptionLocalizedTextSchema.optional(),
    })
    .optional(),
  sections: z
    .array(z.unknown())
    .max(12)
    .transform((entries) =>
      entries.flatMap((entry) => {
        const parsed = CloudSubscriptionPageSectionSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
  cta: z
    .object({
      label_template: CloudSubscriptionLocalizedTextSchema.optional(),
      variant: z.enum(['default', 'secondary']).optional(),
      shape: z.enum(['pill', 'rounded']).optional(),
      background_color: CloudSubscriptionDualColorSchema.optional(),
      text_color: CloudSubscriptionDualColorSchema.optional(),
      hint: CloudSubscriptionLocalizedTextSchema.optional(),
    })
    .optional(),
  plan_overrides: z.record(z.string().min(1), CloudSubscriptionPlanOverrideSchema).optional(),
});

export type CloudSubscriptionDualColor = z.infer<typeof CloudSubscriptionDualColorSchema>;
export type CloudSubscriptionLocalizedText = z.infer<typeof CloudSubscriptionLocalizedTextSchema>;
export type CloudSubscriptionHighlightIcon = z.infer<typeof CloudSubscriptionHighlightIconSchema>;
export type CloudSubscriptionPageSection = z.infer<typeof CloudSubscriptionPageSectionSchema>;
export type CloudSubscriptionPageConfig = z.infer<typeof CloudSubscriptionPageConfigSchema>;

export const CloudPlanMonthlyAllowanceSchema = z.object({
  allocation_id: z.string().min(1),
  measurement_kind: z.enum(['money', 'requests']),
  currency: z.enum(['CNY', 'USD']).optional().catch(undefined),
  limit_units: UnitsSchema,
  display_limit_units: UnitsSchema.optional().catch(undefined),
  window_type: z
    .enum(['rolling', 'calendar_day', 'subscription_month'])
    .optional()
    .catch(undefined),
  duration_seconds: z.number().int().positive().optional().catch(undefined),
});

export type CloudPlanMonthlyAllowance = z.infer<typeof CloudPlanMonthlyAllowanceSchema>;

export const PlanSchema = z.object({
  id: z.string().min(1),
  display_name: z.string(),
  is_free: z.boolean(),
  purchase_available: z.boolean().optional(),
  models: z
    .array(
      z.object({
        id: z.string().min(1),
        display_name: z.string().trim().optional().catch(undefined),
        monthly_allowance: CloudPlanMonthlyAllowanceSchema.optional().catch(undefined),
      }),
    )
    .optional()
    .catch(undefined),
  display: PlanDisplaySchema.optional().catch(undefined),
  app_store_product_ids: z
    .array(z.string())
    .nullish()
    .catch(undefined)
    .transform((ids) => {
      const normalized = ids?.map((id) => id.trim()).filter((id) => id.length > 0);
      return normalized && normalized.length > 0 ? [...new Set(normalized)] : undefined;
    })
    .optional()
    .catch(undefined),
  subscription_price: z
    .object({
      product_name: z.string(),
      currency: z.string().regex(/^[A-Za-z]{3}$/),
      interval: z.string(),
      unit_amount: UnitsSchema,
    })
    .optional(),
});
export const CloudPlansSchema = z.object({
  measured_at: z.iso.datetime(),
  available_plans: z.array(PlanSchema),
  page_config: CloudSubscriptionPageConfigSchema.optional().catch(undefined),
  entitlements: z.array(
    z.object({
      id: z.string().min(1),
      plan: PlanSchema,
      state: z.enum(['active', 'upcoming', 'expired', 'disabled']),
      starts_at: z.iso.datetime(),
      expires_at: z.iso.datetime().optional(),
      quota_pools: z.array(CloudQuotaPoolSchema),
    }),
  ),
});
export const CloudPublicPlansSchema = z
  .object({
    measured_at: z.iso.datetime(),
    plans: z.array(PlanSchema),
    page_config: CloudSubscriptionPageConfigSchema.optional().catch(undefined),
  })
  .transform(({ measured_at, plans, page_config }) => ({
    measured_at,
    ...(page_config !== undefined ? { page_config } : {}),
    entitlements: [] as z.output<typeof CloudPlansSchema>['entitlements'],
    available_plans: plans.map((plan) => ({
      ...plan,
      models: plan.models?.map((model) => {
        const allowance = model.monthly_allowance;
        if (
          allowance &&
          allowance.measurement_kind === 'money' &&
          allowance.display_limit_units === undefined &&
          allowance.limit_units > 0
        ) {
          return {
            ...model,
            monthly_allowance: { ...allowance, display_limit_units: allowance.limit_units },
          };
        }
        return model;
      }),
    })),
  }));
export const CloudAccountSchema = z.object({
  measured_at: z.iso.datetime(),
  account: z.object({ id: z.string().min(1), status: z.enum(['active', 'disabled']) }),
  device: z.object({ id: z.string().min(1) }),
  entitlements: z.array(
    z.object({
      plan_id: z.string(),
      is_free: z.boolean(),
      status: z.enum(['inactive', 'active', 'expired']),
      model_ids: z.array(z.string()),
      starts_at: z.iso.datetime().optional(),
      expires_at: z.iso.datetime().optional(),
    }),
  ),
  quota_pools: z.array(CloudQuotaPoolSchema),
});

export const CloudBillingMethodsSchema = z.object({
  region: z.string().min(1),
  client_platform: z.enum(['ios', 'android']),
  distribution_channel: z.string().nullable().optional(),
  channel_status: z.enum(['recognized', 'legacy', 'unrecognized', 'platform_mismatch']),
  new_purchase_available: z.boolean(),
  payment_methods: z.array(
    z.object({
      provider: z.string().min(1),
      method: z.string().min(1),
      checkout_surface: z.string().optional(),
      available_on: z.array(z.string()).optional(),
      available_for_session: z.boolean(),
      products: z
        .array(
          z.object({
            plan_id: z.string().min(1),
            product_id: z.string().min(1),
            base_plan_id: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});
export const CloudWebCheckoutSessionSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  provider: z.string().min(1),
  expires_at: z.string().optional(),
});
export const CloudStoreAccountSchema = z.object({ account_token: z.string().min(1) });
export const CloudStorePurchaseSchema = z.object({
  plan_id: z.string().min(1),
  status: z.enum(['active', 'pending', 'expired', 'suspended', 'revoked']).or(z.string().min(1)),
  expires_at: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

export const CloudAlipayOfferTypeSchema = z.enum(['regular', 'introductory']);
const AlipayOptionalStringSchema = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);
const CloudAlipayAgreementDocumentsSchema = z.object({
  service_terms_url: AlipayOptionalStringSchema,
  renewal_terms_url: AlipayOptionalStringSchema,
});
export const ALIPAY_ACTIVE_CONFLICT_REASONS = [
  'entitlement_active',
  'active_subscription',
  'paid_period_active',
] as const;

export function isAlipayActiveConflictReason(
  reason: string | undefined,
): reason is (typeof ALIPAY_ACTIVE_CONFLICT_REASONS)[number] {
  return ALIPAY_ACTIVE_CONFLICT_REASONS.some((activeReason) => activeReason === reason);
}

const CloudAlipayPurchaseStatusSchema = z
  .enum([
    'reserved',
    'creating',
    'create_unknown',
    'awaiting_customer',
    'awaiting_payment',
    'paid',
    'closed',
    'superseded',
    'create_rejected',
    'exception',
  ])
  .or(z.string().min(1));
const AlipayOptionalIdSchema = z
  .string()
  .min(1)
  .nullish()
  .transform((value) => value ?? undefined);
const AlipayOptionalDetailSchema = z
  .string()
  .trim()
  .min(1)
  .nullish()
  .catch(undefined)
  .transform((value) => value || undefined);
const AlipayOptionalOfferTypeSchema = CloudAlipayOfferTypeSchema.nullish()
  .catch(undefined)
  .transform((value) => value ?? undefined);
const AlipayOptionalAmountSchema = UnitsSchema.nullish()
  .catch(undefined)
  .transform((value) => value ?? undefined);
export const CloudAlipayPurchaseSchema = z.object({
  purchase_id: z.string().min(1),
  plan_id: AlipayOptionalIdSchema,
  status: CloudAlipayPurchaseStatusSchema,
  offer_type: AlipayOptionalOfferTypeSchema,
  first_cycle_amount_fen: AlipayOptionalAmountSchema,
  recurring_amount_fen: AlipayOptionalAmountSchema,
  alipay_launch_link: AlipayOptionalStringSchema,
  link_status: z
    .enum(['available', 'expired', 'unavailable'])
    .or(z.string().min(1))
    .nullish()
    .transform((value) => value ?? undefined),
  can_refresh: z.boolean().optional(),
  can_cancel: z.boolean().optional(),
  support_required: z.boolean().optional(),
  replacement_id: AlipayOptionalDetailSchema,
  reason: AlipayOptionalDetailSchema,
  recovery_pending: z.boolean().optional(),
});
export const CloudAlipayPurchaseEnvelopeSchema = z.object({ purchase: CloudAlipayPurchaseSchema });
export const CloudAlipayQuoteSchema = z.object({
  plan_id: z.string().min(1).optional(),
  first_cycle_amount_fen: UnitsSchema,
  recurring_amount_fen: UnitsSchema,
  quote_version: z.string().min(1),
  offer_type: CloudAlipayOfferTypeSchema,
  agreement_documents: CloudAlipayAgreementDocumentsSchema.nullish().transform(
    (value) => value ?? undefined,
  ),
  flow_id: AlipayOptionalStringSchema,
});

export type CloudAlipayOfferType = z.infer<typeof CloudAlipayOfferTypeSchema>;
export type CloudAlipayPurchase = z.infer<typeof CloudAlipayPurchaseSchema>;
export type CloudAlipayQuote = z.infer<typeof CloudAlipayQuoteSchema>;
export type CloudAlipayCreatePurchaseInput = Readonly<{
  planId: string;
  quoteVersion: string;
  offerType: CloudAlipayOfferType;
  flowId?: string;
}>;

export type CloudBillingMethods = z.infer<typeof CloudBillingMethodsSchema>;
export type CloudBillingMethodsState =
  | Readonly<{ phase: 'idle' | 'loading' }>
  | Readonly<{ phase: 'ready'; data: CloudBillingMethods }>
  | Readonly<{ phase: 'unsupported' }>
  | Readonly<{ phase: 'error'; code?: string; requestId?: string }>;
export type CloudWebCheckoutSession = z.infer<typeof CloudWebCheckoutSessionSchema>;
export type CloudStoreProvider = 'app_store' | 'google_play';
export type CloudStoreAccount = z.infer<typeof CloudStoreAccountSchema>;
export type CloudStorePurchase = z.infer<typeof CloudStorePurchaseSchema>;
export type CloudStorePurchaseInput = Readonly<{
  provider: CloudStoreProvider;
  purchaseReference: string;
  intent: 'purchase' | 'restore';
}>;

const ModelStringListSchema = z
  .array(z.unknown())
  .catch([])
  .transform((values) => values.filter((value) => typeof value === 'string'));

export const CloudModelSchema = z
  .object({
    id: z.string().regex(/\S/),
    endpoint_type: z
      .enum([CLOUD_DEFAULT_CHAT_ENDPOINT, 'openai-chat-completions'])
      .catch(CLOUD_DEFAULT_CHAT_ENDPOINT),
    display_name: z.string().trim().catch(''),
    context_window: z.number().int().positive().nullable().catch(null),
    max_output_tokens: z.number().int().positive().nullable().catch(null),
    capabilities: ModelStringListSchema,
    available_features: ModelStringListSchema,
    requires_login: z.boolean().catch(true),
    requires_plan: z.boolean().catch(true),
    is_free: z.boolean().catch(false),
    is_default: z.boolean().catch(false),
    standalone: z.boolean().catch(false),
    provider: z.string().trim().min(1).nullable().catch(null),
    activation_required: z.boolean().catch(false),
    activation_endpoint: z.string().trim().min(1).nullable().catch(null),
  })
  .transform((model) => ({
    ...model,
    display_name: model.display_name || model.id,
  }));

export const CloudModelCatalogSchema = z.object({
  data: z
    .array(CloudModelSchema.nullable().catch(null))
    .catch([])
    .transform((models) => models.filter((model) => model !== null)),
});

export const CloudAmdStatusSchema = z.object({
  status: z.enum([
    'unregistered',
    'pending',
    'needs_review',
    'registered',
    'existing_account',
    'inactive',
    'credential_invalid',
  ]),
  action: z.enum(['register', 'login', 'wait', 'continue', 'contact_support', 'none']),
  activated: z.boolean(),
  registration_enabled: z.boolean().default(false),
  environment: z.enum(['simulator', 'test', 'production']),
});
export type CloudAmdStatus = z.infer<typeof CloudAmdStatusSchema>;
export type CloudAmdState =
  | Readonly<{ phase: 'loading' | 'error' | 'unsupported' }>
  | Readonly<{ phase: 'ready'; status: CloudAmdStatus }>;
export type CloudModel = z.infer<typeof CloudModelSchema>;
export type CloudAccount = z.infer<typeof CloudAccountSchema>;
export type CloudPlans = z.infer<typeof CloudPlansSchema>;
export type CloudQuotaWindow = z.infer<typeof CloudQuotaWindowSchema>;
export type CloudUnavailableReason =
  | 'signed_out'
  | 'unavailable'
  | 'not_entitled'
  | 'subscription_required'
  | 'activation_required'
  | 'reauth_required'
  | 'account_disabled';
/** The runtime issues a distinct target for each eligible sign-in. */
export type CloudAccountClosureTarget = Readonly<{ apiOrigin: string }>;

export type CloudState = Readonly<{
  phase: 'signed_out' | 'loading' | 'ready' | 'error';
  isRefreshing: boolean;
  account: CloudAccount | null;
  /** Named plan coverage and badge metadata. Inference uses the account and model directory. */
  plans: CloudPlans | null;
  apiOrigin?: string;
  accountClosure?: Readonly<{ target: CloudAccountClosureTarget; enabled: boolean }>;
  accountIssue?: 'reauth_required' | 'account_disabled';
  models: readonly CloudModel[];
  /** Status for the AMD setup flow. The signed model catalog owns availability. */
  amd?: CloudAmdState;
  guestCatalog?: 'loading' | 'ready' | 'error';
  distributionChannel?: CloudDistributionChannel | null;
  billing?: CloudBillingMethodsState;
}>;
export type CloudRefreshMode = 'manual' | 'background' | 'if-stale';
export type CloudDefaultModelSwitch = Readonly<{ modelId: string; modelName: string }>;

export interface CloudModule {
  getState(): CloudState;
  subscribe(listener: () => void): () => void;
  subscribeDefaultModelSwitch?(listener: (model: CloudDefaultModelSwitch) => void): () => void;
  refresh(mode?: CloudRefreshMode): Promise<void>;
  refreshProvider(): Promise<void>;
  refreshAccountClosure(target: CloudAccountClosureTarget): Promise<boolean>;
  refreshAmd(): Promise<void>;
  createActivationEntry(modelId: string): Promise<string>;
  refreshBillingMethods?(mode?: CloudRefreshMode): Promise<void>;
  createWebCheckout?(planId?: string): Promise<CloudWebCheckoutSession>;
  associateStoreAccount?(provider: CloudStoreProvider): Promise<CloudStoreAccount>;
  verifyStorePurchase?(input: CloudStorePurchaseInput): Promise<CloudStorePurchase>;
  getAlipayQuote?(planId: string, flowId?: string): Promise<CloudAlipayQuote>;
  createAlipayPurchase?(input: CloudAlipayCreatePurchaseInput): Promise<CloudAlipayPurchase>;
  getAlipayPurchase?(purchaseId: string): Promise<CloudAlipayPurchase>;
  checkAlipayPurchase?(purchaseId: string): Promise<CloudAlipayPurchase>;
  refreshAlipayPurchase?(purchaseId: string): Promise<CloudAlipayPurchase>;
  cancelAlipayPurchase?(purchaseId: string): Promise<CloudAlipayPurchase>;
  reenterSession?(): Promise<void>;
}

export function isCloudAmdModel(model: CloudModel): boolean {
  return model.provider === 'amd' && model.endpoint_type === 'openai-chat-completions';
}

function isEffectiveEntitlement(entry: CloudAccount['entitlements'][number], now: number): boolean {
  return (
    entry.status === 'active' &&
    (!entry.starts_at || Date.parse(entry.starts_at) <= now) &&
    (!entry.expires_at || Date.parse(entry.expires_at) > now)
  );
}

export function supportsCloudModelUse(model: CloudModel, use: CloudModelUse): boolean {
  const features = model.available_features;
  return use === 'agent'
    ? features.includes('agent') || features.includes('chat')
    : features.includes('chat') && features.includes('translate');
}

/** A model is eligible for local projection if the account can use it for any requested use. */
export function isCloudModelListed(
  state: CloudState,
  modelId: string,
  uses: readonly CloudModelUse[] = ['agent', 'general'],
): boolean {
  return uses.some((use) => cloudModelUnavailable(state, modelId, use) === undefined);
}

/** The last confirmed paid entitlements can still be displayed if a refresh fails. */
export function getActiveCloudEntitlements(
  state: CloudState,
  now = Date.now(),
): CloudAccount['entitlements'] {
  if (
    (state.phase !== 'ready' && state.phase !== 'error') ||
    state.account?.account.status !== 'active'
  )
    return [];
  return state.account.entitlements.filter(
    (entry) => !entry.is_free && isEffectiveEntitlement(entry, now),
  );
}

/** Model access here depends on identity, entitlement and features. The gateway checks quota. */
export function cloudModelUnavailable(
  state: CloudState,
  modelId: string,
  use: CloudModelUse,
  now = Date.now(),
): CloudUnavailableReason | undefined {
  const model = state.models.find((entry) => entry.id === modelId);
  if (!model) return 'unavailable';
  if (state.phase === 'signed_out') {
    if (model.requires_login) return 'signed_out';
    if (state.guestCatalog !== 'ready') return 'unavailable';
  } else {
    if (state.accountIssue) return state.accountIssue;
    if (state.phase !== 'ready' || !state.account) return 'unavailable';
    if (state.account.account.status === 'disabled') return 'account_disabled';
  }
  if (
    model.requires_plan &&
    !state.account?.entitlements.some(
      (entry) => isEffectiveEntitlement(entry, now) && entry.model_ids.includes(model.id),
    )
  )
    return 'subscription_required';
  if (model.activation_required) {
    if (
      !model.activation_endpoint ||
      (isCloudAmdModel(model) && state.amd?.phase === 'unsupported')
    )
      return 'unavailable';
    return 'activation_required';
  }
  return supportsCloudModelUse(model, use) ? undefined : 'not_entitled';
}

function isCloudModelQuotaExhausted(account: CloudAccount, modelId: string): boolean {
  const pools = account.quota_pools.filter((pool) => pool.model_ids.includes(modelId));
  if (pools.length === 0) return false;
  // Settled usage only: remaining_units also subtracts in-flight reservations.
  return !pools.some((pool) =>
    pool.windows.every((window) => window.used_units < window.limit_units),
  );
}

/** Models covered by a live paid entitlement that can serve the requested use now. */
export function getAvailableCloudSubscriptionModelIds(
  state: CloudState,
  use: CloudModelUse,
  now = Date.now(),
): ReadonlySet<string> {
  if (state.phase !== 'ready' || !state.account) return new Set();
  const covered = new Set(
    getActiveCloudEntitlements(state, now).flatMap((entry) => entry.model_ids),
  );
  return new Set(
    state.models
      .filter(
        (model) =>
          covered.has(model.id) &&
          !model.is_free &&
          !isCloudAmdModel(model) &&
          cloudModelUnavailable(state, model.id, use, now) === undefined,
      )
      .map((model) => model.id),
  );
}

export function resolveCloudDefaultModelId(state: CloudState, now = Date.now()): string | null {
  if (state.phase !== 'ready' || !state.account) return null;
  const account = state.account;
  const usableDefaults = state.models.filter(
    (model) =>
      model.is_default === true &&
      cloudModelUnavailable(state, model.id, 'agent', now) === undefined &&
      !isCloudModelQuotaExhausted(account, model.id),
  );
  return (usableDefaults.find((model) => !model.is_free) ?? usableDefaults[0])?.id ?? null;
}

/** For an existing model reference, defer incomplete catalog checks to request-time admission. */
export function isCloudModelDefinitelyUnavailable(
  state: CloudState,
  modelId: string,
  use: CloudModelUse,
): boolean {
  if (state.accountIssue) return true;
  const reason = cloudModelUnavailable(state, modelId, use);
  if (reason !== 'unavailable') return reason !== undefined;
  return (
    state.phase === 'ready' || (state.phase === 'signed_out' && state.guestCatalog === 'ready')
  );
}
export class CloudAccessError extends Error {
  readonly retryable = false;
  readonly code: string;
  constructor(readonly reason: CloudUnavailableReason) {
    super(`Cloud model cloud_${reason}`);
    this.code = `cloud_${reason}`;
    this.name = 'CloudAccessError';
  }
}
