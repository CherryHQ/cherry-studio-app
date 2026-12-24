import * as z from 'zod';

import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import type { CloudDistributionChannel } from './cloudDistributionChannel';

export type { CloudDistributionChannel } from './cloudDistributionChannel';

export const CLOUD_PROVIDER_ID = 'cherryai-subscription';
export const CLOUD_PROVIDER_NAME = 'CherryAI';
export const CLOUD_DEFAULT_CHAT_ENDPOINT = 'anthropic-messages' as const;
export const CLOUD_AUTO_MODEL_ID = 'auto';
export const DEFAULT_AUTO_MODEL_CONTEXT_WINDOW = 128_000;
export const DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS = 8_192;
export type CloudModelUse = 'agent' | 'general' | 'translate';

export function isCloudAutoModelId(modelId: string): boolean {
  return modelId === CLOUD_AUTO_MODEL_ID;
}

// Unmarked upstream responses can have their own error.code. Only a Cherry header or
// a gateway envelope identifies a previously unknown code as a gateway failure.
export const CloudGatewayCodeSchema = z.enum([
  'ACCOUNT_CLOSED',
  'ACCOUNT_DISABLED',
  'ENTITLEMENT_INACTIVE',
  'CONCURRENCY_LIMITED',
  'QUOTA_EXHAUSTED',
  'UPSTREAM_UNAVAILABLE',
  'CLOUD_SERVICE_UNAVAILABLE',
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'REAUTH_REQUIRED',
  'REQUEST_REPLAYED',
  'AMD_ACTIVATION_REQUIRED',
  'AMD_CREDENTIAL_INVALID',
  'AMD_ACCESS_DENIED',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
  'IDEMPOTENCY_KEY_CONFLICT',
  'REQUEST_ALREADY_COMPLETED',
  'REQUEST_CANCELLED',
  'REQUEST_OUTCOME_UNKNOWN',
  'REQUEST_IN_PROGRESS',
  'INTERNAL_ERROR',
  'INVALID_REQUEST',
  'CLIENT_UPGRADE_REQUIRED',
]);

const gatewayErrorSchema = z.object({
  type: z.string().optional().catch(undefined),
  request_id: z.string().optional().catch(undefined),
  code: z.string().optional().catch(undefined),
  error: z.object({ code: z.string().optional() }).optional().catch(undefined),
});

export function readCloudGatewayCode(body: unknown, header?: string | null): string | undefined {
  const explicit = diagnosticIdentifier(header?.trim());
  if (explicit) return explicit;
  const data = gatewayErrorSchema.safeParse(body).data;
  const code = data?.error?.code ?? data?.code;
  if (data?.type === 'error' && data.request_id !== undefined) return diagnosticIdentifier(code);
  return CloudGatewayCodeSchema.safeParse(code).data;
}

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

export const CloudPlanIntroOfferSchema = z
  .object({
    currency: z.string().regex(/^[A-Za-z]{3}$/),
    first_cycle_amount_fen: z.number().int().positive(),
    recurring_amount_fen: z.number().int().positive(),
    discounted_cycles: z.number().int().positive(),
    offer_version: z.string().trim().min(1).max(64),
  })
  .refine((offer) => offer.first_cycle_amount_fen <= offer.recurring_amount_fen);

export type CloudPlanIntroOffer = z.infer<typeof CloudPlanIntroOfferSchema>;

export const CloudPlanPendingPurchaseSchema = z.object({
  id: z.string().trim().pipe(z.uuid()),
  method: z.enum(['alipay_app', 'wechat_app']).or(z.string().trim().min(1)),
});

export type CloudPlanPendingPurchase = z.infer<typeof CloudPlanPendingPurchaseSchema>;

export const PlanSchema = z.object({
  id: z.string().min(1),
  display_name: z.string(),
  is_free: z.boolean(),
  purchase_available: z.boolean().optional(),
  intro_offer: CloudPlanIntroOfferSchema.nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined)
    .optional(),
  pending_purchase: CloudPlanPendingPurchaseSchema.nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined)
    .optional(),
  pending_purchase_id: z
    .string()
    .trim()
    .pipe(z.uuid())
    .nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined)
    .optional(),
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
export function parseHttpsUrl(value: string): URL | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /\p{Cc}/u.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

export function resolveOriginBoundHttpsUrl(
  rawUrl: string | undefined,
  trustedOrigin: string | undefined,
): string | undefined {
  if (!rawUrl || !trustedOrigin) return undefined;
  const parsedUrl = parseHttpsUrl(rawUrl);
  const parsedOrigin = parseHttpsUrl(trustedOrigin);
  if (!parsedUrl || !parsedOrigin || parsedUrl.origin !== parsedOrigin.origin) return undefined;
  return rawUrl.trim();
}

export const CloudPlansSchema = z.object({
  measured_at: z.iso.datetime(),
  available_plans: z.array(PlanSchema),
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
  })
  .transform(({ measured_at, plans }) => ({
    measured_at,
    entitlements: [] as z.output<typeof CloudPlansSchema>['entitlements'],
    available_plans: plans.map(
      ({
        intro_offer: _introOffer,
        pending_purchase: _pendingPurchase,
        pending_purchase_id: _pendingPurchaseId,
        ...plan
      }) => ({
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
      }),
    ),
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

export const CloudWechatOfferTypeSchema = z.enum(['regular', 'introductory']);
export const WECHAT_ACTIVE_CONFLICT_REASONS = ALIPAY_ACTIVE_CONFLICT_REASONS;

export function isWechatActiveConflictReason(
  reason: string | undefined,
): reason is (typeof WECHAT_ACTIVE_CONFLICT_REASONS)[number] {
  return WECHAT_ACTIVE_CONFLICT_REASONS.some((activeReason) => activeReason === reason);
}

const WechatNonBlankStringSchema = z.string().trim().min(1);
export const CloudWechatPayParamsSchema = z.object({
  appid: WechatNonBlankStringSchema,
  partnerid: WechatNonBlankStringSchema,
  prepayid: WechatNonBlankStringSchema,
  package: WechatNonBlankStringSchema.default('Sign=WXPay'),
  noncestr: WechatNonBlankStringSchema,
  timestamp: z.union([
    WechatNonBlankStringSchema,
    z
      .number()
      .int()
      .positive()
      .transform((value) => String(value)),
  ]),
  sign: WechatNonBlankStringSchema,
});

export const CloudWechatAppEntrustSchema = z.object({
  appid: WechatNonBlankStringSchema.optional(),
  pre_entrustweb_id: WechatNonBlankStringSchema,
  miniprogram_username: WechatNonBlankStringSchema,
  miniprogram_path: WechatNonBlankStringSchema,
  miniprogram_type: z.number().int().min(0).max(2).default(0),
});

const CloudWechatPurchaseStatusSchema = z
  .enum(['awaiting_sign', 'pending', 'paid', 'failed', 'review', 'revoked'])
  .or(z.string().min(1));
const WechatOptionalOfferTypeSchema = CloudWechatOfferTypeSchema.nullish()
  .catch(undefined)
  .transform((value) => value ?? undefined);

export const CloudWechatPurchaseSchema = z.object({
  id: z.string().min(1),
  plan_id: AlipayOptionalIdSchema,
  plan_name: AlipayOptionalStringSchema,
  status: CloudWechatPurchaseStatusSchema,
  trade_type: AlipayOptionalStringSchema,
  amount_fen: AlipayOptionalAmountSchema,
  first_cycle_amount_fen: AlipayOptionalAmountSchema,
  recurring_amount_fen: AlipayOptionalAmountSchema,
  offer_type: WechatOptionalOfferTypeSchema,
  quote_version: AlipayOptionalStringSchema,
  agreement_url: AlipayOptionalStringSchema,
  paid_until: AlipayOptionalStringSchema,
  signed: z.boolean().optional(),
  can_cancel: z.boolean().optional(),
  can_refresh: z.boolean().optional(),
  close_available_at: AlipayOptionalStringSchema,
  cancel_requested: z.boolean().optional(),
  ended: z.boolean().optional(),
  failure_code: AlipayOptionalDetailSchema,
  next_retry_at: AlipayOptionalStringSchema,
  app_pay: CloudWechatPayParamsSchema.nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined),
  app_entrust: CloudWechatAppEntrustSchema.nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined),
});
export const CloudWechatQuoteSchema = z.object({
  revision: z.number().int().nonnegative(),
  plan_id: z.string().min(1),
  plan_name: AlipayOptionalStringSchema,
  amount_fen: UnitsSchema,
  first_cycle_amount_fen: UnitsSchema,
  recurring_amount_fen: UnitsSchema,
  offer_type: CloudWechatOfferTypeSchema,
  quote_version: z.string().min(1),
  agreement_url: AlipayOptionalStringSchema,
});

export type CloudWechatOfferType = z.infer<typeof CloudWechatOfferTypeSchema>;
export type CloudWechatPayParams = z.infer<typeof CloudWechatPayParamsSchema>;
export type CloudWechatAppEntrust = z.infer<typeof CloudWechatAppEntrustSchema>;
export type CloudWechatPurchase = z.infer<typeof CloudWechatPurchaseSchema>;
export type CloudWechatQuote = z.infer<typeof CloudWechatQuoteSchema>;
export type CloudWechatCreatePurchaseInput = Readonly<{
  planId: string;
  revision: number;
  amountFen: number;
  quoteVersion: string;
  offerType: CloudWechatOfferType;
  agreementUrl: string;
  checkoutMode?: 'app_entrust' | 'app_pay';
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

export const CLOUD_AUTO_MODEL_FALLBACK_ERRORS = [
  'upstream_unavailable',
  'timeout',
  'rate_limited',
  'quota_exhausted',
  'model_unavailable',
] as const;
export type CloudAutoModelFallbackError = (typeof CLOUD_AUTO_MODEL_FALLBACK_ERRORS)[number];

export const CLOUD_AUTO_MODEL_PROFILES = ['chat', 'agent', 'translate', 'quick'] as const;
export type CloudAutoModelProfileKey = (typeof CLOUD_AUTO_MODEL_PROFILES)[number];

export type CloudAutoModelStickyChoice = Readonly<{
  identityKey: string;
  modelId: string;
  version: string;
}>;

export const CloudAutoModelStickinessSchema = z.object({
  mode: z.enum(['none', 'conversation', 'upgrade_only']).catch('none'),
  reset_on_policy_revision_change: z.boolean().catch(false),
});
export type CloudAutoModelStickiness = z.infer<typeof CloudAutoModelStickinessSchema>;

export const CloudAutoModelFallbackSchema = z.object({
  max_attempts: z.number().int().min(1).max(5).catch(3),
  retry_on_errors: ModelStringListSchema,
  only_before_first_token: z.boolean().catch(true),
});
export type CloudAutoModelFallback = z.infer<typeof CloudAutoModelFallbackSchema>;

export const CloudAutoModelCandidateSchema = z.object({
  model_id: z.string().regex(/\S/),
  display_name: z.string().trim().catch(''),
  endpoint_type: z.string().min(1),
  label: z.string().trim().optional().catch(undefined),
  health: z.enum(['healthy', 'degraded']).catch('healthy'),
  is_free: z.boolean().catch(false),
  capabilities: ModelStringListSchema,
  context_window: z.number().int().positive().catch(DEFAULT_AUTO_MODEL_CONTEXT_WINDOW),
  max_output_tokens: z.number().int().positive().catch(DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS),
  min_context_tokens: z.number().int().nonnegative().optional().catch(undefined),
  max_context_tokens: z.number().int().positive().optional().catch(undefined),
  required_capabilities: ModelStringListSchema.optional(),
  when_reasoning: z.enum(['', 'required', 'preferred', 'avoid']).optional().catch(undefined),
});
export type CloudAutoModelCandidate = z.infer<typeof CloudAutoModelCandidateSchema>;

export const CloudAutoModelProfileSchema = z.object({
  candidates: z
    .array(CloudAutoModelCandidateSchema.nullable().catch(null))
    .catch([])
    .transform((items) => items.filter((item): item is CloudAutoModelCandidate => item !== null)),
  fallback_model_ids: ModelStringListSchema,
});
export type CloudAutoModelProfile = z.infer<typeof CloudAutoModelProfileSchema>;

export const CloudAutoModelMetaSchema = z.object({
  id: z.literal(CLOUD_AUTO_MODEL_ID),
  display_name: z.string().trim().min(1).catch('Auto'),
  description: z.string().trim().optional().catch(undefined),
  is_default: z.boolean().catch(false),
  is_free: z.boolean().catch(false),
  capabilities: ModelStringListSchema,
  available_features: ModelStringListSchema,
  context_window: z.number().int().positive().catch(DEFAULT_AUTO_MODEL_CONTEXT_WINDOW),
  max_output_tokens: z.number().int().positive().catch(DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS),
});
export type CloudAutoModelMeta = z.infer<typeof CloudAutoModelMetaSchema>;

const RawAutoModelPolicyHeaderSchema = z.object({
  schema_version: z.number().int().optional(),
  enabled: z.boolean().optional(),
  generated_at: z.string().optional(),
  refresh_interval_seconds: z.number().int().min(60).max(86400).catch(300),
  router_mode: z.string().optional(),
});

const EnabledAutoModelPolicySchema = z.object({
  schema_version: z.literal(1),
  enabled: z.literal(true),
  scope: z.enum(['global', 'plan']).catch('global'),
  plan_id: z.string().min(1).optional(),
  revision: z.number().int().min(1).optional(),
  policy_hash: z.string().min(1).optional(),
  generated_at: z.string().catch(''),
  refresh_interval_seconds: z.number().int().min(60).max(86400).catch(300),
  router_mode: z.literal('policy'),
  auto_model: CloudAutoModelMetaSchema,
  default_profile: z.enum(CLOUD_AUTO_MODEL_PROFILES).catch('chat'),
  session_stickiness: CloudAutoModelStickinessSchema.catch({
    mode: 'none',
    reset_on_policy_revision_change: false,
  }),
  fallback: CloudAutoModelFallbackSchema.catch({
    max_attempts: 3,
    retry_on_errors: [],
    only_before_first_token: true,
  }),
  profiles: z.record(z.string(), CloudAutoModelProfileSchema).catch({}),
});

export type CloudEnabledAutoModelPolicy = z.infer<typeof EnabledAutoModelPolicySchema>;
export type CloudDisabledAutoModelPolicy = Readonly<{
  schema_version: number;
  enabled: false;
  generated_at?: string;
  refresh_interval_seconds: number;
  router_mode?: string;
}>;
export type CloudEffectiveAutoModelPolicy =
  | CloudEnabledAutoModelPolicy
  | CloudDisabledAutoModelPolicy;

function hasAnyUsableProfile(policy: CloudEnabledAutoModelPolicy): boolean {
  return CLOUD_AUTO_MODEL_PROFILES.some((key) => {
    const profile = policy.profiles[key];
    return profile && (profile.candidates.length > 0 || profile.fallback_model_ids.length > 0);
  });
}

/**
 * Parses `/v1/auto-model/policy`, normalizing disabled, unsupported `schema_version`,
 * unknown `router_mode`, or empty-profile payloads to `{ enabled: false }`.
 */
export function parseCloudAutoModelPolicy(raw: unknown): CloudEffectiveAutoModelPolicy {
  const header = RawAutoModelPolicyHeaderSchema.safeParse(raw);
  const refreshInterval = header.success ? header.data.refresh_interval_seconds : 300;
  const generatedAt = header.success ? header.data.generated_at : undefined;
  const schemaVersion = header.success ? header.data.schema_version : undefined;
  const routerMode = header.success ? header.data.router_mode : undefined;

  if (
    !header.success ||
    header.data.enabled !== true ||
    schemaVersion !== 1 ||
    routerMode !== 'policy'
  ) {
    return {
      schema_version: schemaVersion ?? 0,
      enabled: false,
      ...(generatedAt ? { generated_at: generatedAt } : {}),
      refresh_interval_seconds: refreshInterval,
      ...(routerMode ? { router_mode: routerMode } : {}),
    };
  }

  const parsed = EnabledAutoModelPolicySchema.safeParse(raw);
  if (!parsed.success || !hasAnyUsableProfile(parsed.data)) {
    return {
      schema_version: 1,
      enabled: false,
      ...(generatedAt ? { generated_at: generatedAt } : {}),
      refresh_interval_seconds: refreshInterval,
      router_mode: 'policy',
    };
  }

  return parsed.data;
}

export function isCloudAutoFallbackError(value: string): value is CloudAutoModelFallbackError {
  return (CLOUD_AUTO_MODEL_FALLBACK_ERRORS as readonly string[]).includes(value);
}

export function resolveAutoPolicyProfile(
  policy: CloudEnabledAutoModelPolicy,
  preferred: CloudAutoModelProfileKey,
): CloudAutoModelProfile | undefined {
  return (
    policy.profiles[preferred] ??
    (preferred === 'quick' ? policy.profiles.chat : undefined) ??
    policy.profiles[policy.default_profile]
  );
}

export function toCloudAutoCatalogModel(
  policy: CloudEnabledAutoModelPolicy,
  requiresLogin = false,
): CloudModel {
  return {
    id: CLOUD_AUTO_MODEL_ID,
    endpoint_type: CLOUD_DEFAULT_CHAT_ENDPOINT,
    display_name: policy.auto_model.display_name,
    ...(policy.auto_model.description ? { description: policy.auto_model.description } : {}),
    context_window: policy.auto_model.context_window,
    max_output_tokens: policy.auto_model.max_output_tokens,
    capabilities: policy.auto_model.capabilities,
    available_features: policy.auto_model.available_features,
    requires_login: requiresLogin,
    requires_plan: false,
    is_free: policy.auto_model.is_free,
    is_default: policy.auto_model.is_default,
    standalone: false,
    provider: null,
    activation_required: false,
    activation_endpoint: null,
  };
}

export const CloudModelSchema = z
  .object({
    id: z.string().regex(/\S/),
    endpoint_type: z
      .enum([CLOUD_DEFAULT_CHAT_ENDPOINT, 'openai-chat-completions'])
      .catch(CLOUD_DEFAULT_CHAT_ENDPOINT),
    display_name: z.string().trim().catch(''),
    description: z.string().trim().optional().catch(undefined),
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
  /** Effective Auto model routing policy for the current identity; held in memory only. */
  autoPolicy?: CloudEffectiveAutoModelPolicy | null;
  /** Status for the AMD setup flow. The signed model catalog owns availability. */
  amd?: CloudAmdState;
  guestCatalog?: 'loading' | 'ready' | 'error';
  distributionChannel?: CloudDistributionChannel | null;
  billing?: CloudBillingMethodsState;
}>;
export type CloudRefreshMode = 'manual' | 'background' | 'if-stale';
export type CloudDefaultModelSwitch = Readonly<{ modelId: string; modelName: string }>;

export type CloudAutoPolicyPort = Pick<CloudModule, 'getState' | 'refreshAutoPolicy'> & {
  getAutoIdentityKey?(): string;
  getAutoModelEpoch?(): number;
};

export interface CloudModule {
  getState(): CloudState;
  subscribe(listener: () => void): () => void;
  subscribeDefaultModelSwitch?(listener: (model: CloudDefaultModelSwitch) => void): () => void;
  refresh(mode?: CloudRefreshMode): Promise<void>;
  refreshAutoPolicy?(mode?: CloudRefreshMode): Promise<void>;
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
  getWechatQuote?(planId: string, flowId?: string): Promise<CloudWechatQuote>;
  createWechatPurchase?(input: CloudWechatCreatePurchaseInput): Promise<CloudWechatPurchase>;
  getWechatPurchase?(purchaseId: string): Promise<CloudWechatPurchase>;
  checkWechatPurchase?(purchaseId: string): Promise<CloudWechatPurchase>;
  refreshWechatPurchase?(purchaseId: string): Promise<CloudWechatPurchase>;
  cancelWechatPurchase?(purchaseId: string): Promise<CloudWechatPurchase>;
  reenterSession?(): Promise<void>;
}

export function isCloudAmdModel(model: CloudModel): boolean {
  return model.provider === 'amd' && model.endpoint_type === 'openai-chat-completions';
}

export function isEffectiveEntitlement(
  entry: CloudAccount['entitlements'][number],
  now: number,
): boolean {
  return (
    entry.status === 'active' &&
    (!entry.starts_at || Date.parse(entry.starts_at) <= now) &&
    (!entry.expires_at || Date.parse(entry.expires_at) > now)
  );
}

export function supportsCloudModelUse(model: CloudModel, use: CloudModelUse): boolean {
  const features = model.available_features;
  if (use === 'translate') return features.includes('translate');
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
  if (isCloudAutoModelId(modelId)) {
    if (state.phase === 'signed_out') {
      if (state.guestCatalog !== 'ready') return 'unavailable';
    } else {
      if (state.accountIssue) return state.accountIssue;
      if (state.phase !== 'ready' || !state.account) return 'unavailable';
      if (state.account.account.status === 'disabled') return 'account_disabled';
    }
    const policy = state.autoPolicy;
    if (!policy?.enabled) return 'unavailable';
    const profileKey: CloudAutoModelProfileKey = use === 'agent' ? 'agent' : 'translate';
    const profile = resolveAutoPolicyProfile(policy, profileKey);
    const hasProfileModels = Boolean(
      profile && (profile.candidates.length > 0 || profile.fallback_model_ids.length > 0),
    );
    if (!hasProfileModels) return 'not_entitled';
    return supportsCloudModelUse(toCloudAutoCatalogModel(policy, state.phase !== 'signed_out'), use)
      ? undefined
      : 'not_entitled';
  }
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
  if (
    state.autoPolicy?.enabled &&
    state.autoPolicy.auto_model.is_default &&
    cloudModelUnavailable(state, CLOUD_AUTO_MODEL_ID, 'agent', now) === undefined
  ) {
    return CLOUD_AUTO_MODEL_ID;
  }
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
