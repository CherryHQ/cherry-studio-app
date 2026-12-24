import {
  DEFAULT_AUTO_MODEL_CONTEXT_WINDOW,
  DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS,
  type CloudAccount,
  type CloudAutoModelCandidate,
  type CloudAutoModelFallback,
  type CloudAutoModelProfileKey,
  type CloudAutoModelStickiness,
  type CloudAutoModelStickyChoice,
  type CloudEnabledAutoModelPolicy,
  type CloudModelUse,
  type CloudState,
  cloudModelUnavailable,
  resolveAutoPolicyProfile,
} from '@/shared/contracts/cloud';
import type { ReasoningEffort } from '@/shared/data/types/model';

export type AutoModelReasoningPreference = '' | 'required' | 'preferred' | 'avoid';
export type AutoModelActionKind = 'agent' | 'translation' | 'quick_action';

export type AutoModelTurnRequirements = Readonly<{
  actionKind: AutoModelActionKind;
  estimatedInputTokens: number;
  maxOutputTokens?: number;
  sendsImages: boolean;
  sendsFiles: boolean;
  hasTools: boolean;
  reasoningPreference: AutoModelReasoningPreference;
}>;

export type AutoModelRoutingInput = Readonly<{
  identityKey: string;
  epoch: number;
  sendsFiles: boolean;
  reasoningPreference: AutoModelReasoningPreference;
  maxOutputTokens?: number;
}>;

export type AutoModelExecutionDecision = Readonly<{
  version: string;
  stickiness: CloudAutoModelStickiness;
  stickyModelId?: string;
  modelNames?: Readonly<Record<string, string>>;
}>;

export function toAutoModelExecutionDecision(plan: AutoModelTurnPlan): AutoModelExecutionDecision {
  const modelNames: Record<string, string> = {};
  for (const attempt of plan.attempts) modelNames[attempt.modelId] = attempt.displayName;
  return {
    version: plan.version,
    stickiness: plan.stickiness,
    ...(plan.sticky ? { stickyModelId: plan.sticky.modelId } : {}),
    ...(Object.keys(modelNames).length > 0 ? { modelNames } : {}),
  };
}

export type AutoModelStickyChoice = CloudAutoModelStickyChoice;

export type AutoModelAttemptSource = 'sticky' | 'strict' | 'relaxed' | 'fallback';

export type AutoModelAttempt = Readonly<{
  modelId: string;
  displayName: string;
  endpointType: 'anthropic-messages' | 'openai-chat-completions';
  capabilities: readonly string[];
  contextWindow: number;
  maxOutputTokens: number;
  isFree: boolean;
  health: 'healthy' | 'degraded';
  source: AutoModelAttemptSource;
}>;

export type AutoModelTurnPlan = Readonly<{
  attempts: readonly AutoModelAttempt[];
  sticky?: AutoModelAttempt;
  version: string;
  policyHash?: string;
  fallback: CloudAutoModelFallback;
  stickiness: CloudAutoModelStickiness;
  autoDisplayName: string;
}>;

export function supportsLocalAutoEndpoint(
  endpointType: string,
): endpointType is AutoModelAttempt['endpointType'] {
  return endpointType === 'anthropic-messages' || endpointType === 'openai-chat-completions';
}

export function profileForAutoAction(actionKind: AutoModelActionKind): CloudAutoModelProfileKey {
  switch (actionKind) {
    case 'agent':
      return 'agent';
    case 'translation':
      return 'translate';
    case 'quick_action':
      return 'quick';
  }
}

export function cloudModelUseForAutoAction(actionKind: AutoModelActionKind): CloudModelUse {
  return actionKind === 'translation' ? 'translate' : 'agent';
}

export function estimateAutoTextTokens(text: string): number {
  if (text.length === 0) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) <= 0x7f) ascii += 1;
    else nonAscii += 1;
  }
  return Math.ceil(ascii / 4 + nonAscii * 1.5);
}

export function mapReasoningEffortToAutoPreference(
  effort?: ReasoningEffort | 'default' | 'auto' | 'off' | 'none',
): AutoModelReasoningPreference {
  if (effort === undefined) return '';
  if (effort === 'none' || effort === 'off') return 'avoid';
  if (effort === 'auto' || effort === 'default') return 'preferred';
  return 'required';
}

function toAttempt(
  candidate: CloudAutoModelCandidate,
  source: AutoModelAttemptSource,
): AutoModelAttempt | null {
  if (!supportsLocalAutoEndpoint(candidate.endpoint_type)) return null;
  return {
    modelId: candidate.model_id,
    displayName: candidate.display_name || candidate.model_id,
    endpointType: candidate.endpoint_type,
    capabilities: candidate.capabilities,
    contextWindow: candidate.context_window,
    maxOutputTokens: candidate.max_output_tokens,
    isFree: candidate.is_free,
    health: candidate.health,
    source,
  };
}

export function readAutoModelMetadata(metadata: Record<string, unknown>): {
  routing?: AutoModelRoutingInput;
  decision?: AutoModelExecutionDecision;
  legacyStickyChoice?: CloudAutoModelStickyChoice | null;
} {
  const routing = metadata.autoRouting as AutoModelRoutingInput | undefined;
  const decision = metadata.autoDecision as AutoModelExecutionDecision | undefined;
  if (routing || decision) {
    return {
      ...(routing ? { routing } : {}),
      ...(decision ? { decision } : {}),
    };
  }
  const legacyPlan = metadata.autoModelPlan as AutoModelTurnPlan | undefined;
  const legacyIdentityKey =
    typeof metadata.autoModelIdentityKey === 'string' ? metadata.autoModelIdentityKey : undefined;
  const legacyEpoch = typeof metadata.autoModelEpoch === 'number' ? metadata.autoModelEpoch : 0;
  const legacyReq = metadata.autoModelRequirements as
    | Pick<AutoModelTurnRequirements, 'sendsFiles' | 'maxOutputTokens' | 'reasoningPreference'>
    | undefined;
  const legacyStickyChoice =
    (metadata.autoModelStickyChoice as CloudAutoModelStickyChoice | null | undefined) ?? null;
  if (!legacyPlan && !legacyIdentityKey) return {};
  return {
    ...(legacyIdentityKey
      ? {
          routing: {
            identityKey: legacyIdentityKey,
            epoch: legacyEpoch,
            sendsFiles: Boolean(legacyReq?.sendsFiles),
            reasoningPreference: legacyReq?.reasoningPreference ?? '',
            ...(legacyReq?.maxOutputTokens !== undefined
              ? { maxOutputTokens: legacyReq.maxOutputTokens }
              : {}),
          },
        }
      : {}),
    ...(legacyPlan ? { decision: toAutoModelExecutionDecision(legacyPlan) } : {}),
    legacyStickyChoice,
  };
}

function createHardCandidateMatcher(
  cloudState: CloudState,
  requirements: AutoModelTurnRequirements,
  now: number,
) {
  const requiredCapabilities = new Set<string>();
  if (requirements.sendsImages) requiredCapabilities.add('image-recognition');
  if (requirements.sendsFiles) requiredCapabilities.add('file-input');
  if (requirements.hasTools) requiredCapabilities.add('function-call');
  if (requirements.reasoningPreference === 'required') requiredCapabilities.add('reasoning');

  const inputTokens = Math.max(0, requirements.estimatedInputTokens);
  const requestedOutputTokens =
    typeof requirements.maxOutputTokens === 'number' &&
    Number.isFinite(requirements.maxOutputTokens) &&
    requirements.maxOutputTokens > 0
      ? requirements.maxOutputTokens
      : undefined;
  const cloudUse = cloudModelUseForAutoAction(requirements.actionKind);

  const hardMatch = (candidate: CloudAutoModelCandidate): boolean => {
    if (!supportsLocalAutoEndpoint(candidate.endpoint_type)) return false;
    if (cloudModelUnavailable(cloudState, candidate.model_id, cloudUse, now) !== undefined) {
      return false;
    }
    if (requestedOutputTokens !== undefined) {
      if (requestedOutputTokens > candidate.max_output_tokens) return false;
      if (inputTokens + requestedOutputTokens > candidate.context_window) return false;
    } else {
      const reservedOutputTokens = Math.min(
        candidate.max_output_tokens,
        DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS,
        Math.max(1, Math.floor(candidate.context_window / 4)),
      );
      if (inputTokens + reservedOutputTokens > candidate.context_window) return false;
    }
    for (const capability of requiredCapabilities) {
      if (!candidate.capabilities.includes(capability)) return false;
    }
    return true;
  };

  return { inputTokens, hardMatch };
}

function resolveFallbackCandidate(
  catalogById: ReadonlyMap<string, CloudState['models'][number]>,
  modelId: string,
): CloudAutoModelCandidate | undefined {
  const model = catalogById.get(modelId);
  if (!model) return undefined;
  return {
    model_id: model.id,
    display_name: model.display_name,
    endpoint_type: model.endpoint_type,
    health: 'healthy',
    is_free: model.is_free,
    capabilities: model.capabilities,
    context_window: model.context_window ?? DEFAULT_AUTO_MODEL_CONTEXT_WINDOW,
    max_output_tokens: model.max_output_tokens ?? DEFAULT_AUTO_MODEL_MAX_OUTPUT_TOKENS,
  };
}

/** Fast early-exit eligibility check for pre-submit draft protection without full sorting. */
export function hasEligibleAutoModelCandidate({
  policy,
  cloudState,
  requirements,
  now = Date.now(),
}: {
  policy: CloudEnabledAutoModelPolicy;
  cloudState: CloudState;
  requirements: AutoModelTurnRequirements;
  now?: number;
}): boolean {
  const profile = resolveAutoPolicyProfile(policy, profileForAutoAction(requirements.actionKind));
  if (!profile) return false;
  const { hardMatch } = createHardCandidateMatcher(cloudState, requirements, now);
  if (profile.candidates.some(hardMatch)) return true;
  if (profile.fallback_model_ids.length === 0) return false;
  const catalogById = new Map(cloudState.models.map((model) => [model.id, model]));
  return profile.fallback_model_ids.some((id) => {
    const candidate = resolveFallbackCandidate(catalogById, id);
    return candidate !== undefined && hardMatch(candidate);
  });
}

export function buildAutoModelTurnPlan({
  policy,
  cloudState,
  requirements,
  stickyChoice,
  identityKey,
  now = Date.now(),
}: {
  policy: CloudEnabledAutoModelPolicy;
  cloudState: CloudState;
  requirements: AutoModelTurnRequirements;
  stickyChoice?: AutoModelStickyChoice | null;
  identityKey: string;
  now?: number;
}): AutoModelTurnPlan {
  const version = [policy.scope, policy.plan_id ?? '', policy.revision ?? ''].join('/');
  const base = {
    version,
    ...(policy.policy_hash ? { policyHash: policy.policy_hash } : {}),
    fallback: policy.fallback,
    stickiness: policy.session_stickiness,
    autoDisplayName: policy.auto_model.display_name,
  };

  const profile = resolveAutoPolicyProfile(policy, profileForAutoAction(requirements.actionKind));
  if (!profile) {
    return { ...base, attempts: [], sticky: undefined };
  }

  const { inputTokens, hardMatch } = createHardCandidateMatcher(cloudState, requirements, now);
  const catalogById = new Map(cloudState.models.map((model) => [model.id, model]));

  const ruleMatch = (candidate: CloudAutoModelCandidate): boolean => {
    if (inputTokens < (candidate.min_context_tokens ?? 0)) return false;
    if (inputTokens > (candidate.max_context_tokens ?? Infinity)) return false;
    if (
      candidate.required_capabilities &&
      !candidate.required_capabilities.every((cap) => candidate.capabilities.includes(cap))
    ) {
      return false;
    }
    if (candidate.when_reasoning && candidate.when_reasoning !== requirements.reasoningPreference) {
      return false;
    }
    return true;
  };

  const callable = profile.candidates.filter(hardMatch);
  const strict = callable.filter(ruleMatch);
  const reserve = profile.fallback_model_ids.flatMap((id) => {
    const candidate = resolveFallbackCandidate(catalogById, id);
    return candidate && hardMatch(candidate) ? [candidate] : [];
  });

  const ordered: AutoModelAttempt[] = [];
  const seen = new Set<string>();
  const pushAttempt = (candidate: CloudAutoModelCandidate, source: AutoModelAttemptSource) => {
    if (seen.has(candidate.model_id)) return;
    const attempt = toAttempt(candidate, source);
    if (!attempt) return;
    seen.add(attempt.modelId);
    ordered.push(attempt);
  };

  for (const candidate of strict) pushAttempt(candidate, 'strict');
  for (const candidate of callable) pushAttempt(candidate, 'relaxed');
  for (const candidate of reserve) pushAttempt(candidate, 'fallback');

  const { mode, reset_on_policy_revision_change: reset } = policy.session_stickiness;
  const matchedSticky =
    mode !== 'none' &&
    stickyChoice &&
    stickyChoice.identityKey === identityKey &&
    (!reset || stickyChoice.version === version)
      ? ordered.find((item) => item.modelId === stickyChoice.modelId)
      : undefined;

  const sticky = matchedSticky ? { ...matchedSticky, source: 'sticky' as const } : undefined;
  const attempts = sticky
    ? [sticky, ...ordered.filter((item) => item.modelId !== sticky.modelId)]
    : ordered;

  return {
    ...base,
    attempts,
    ...(sticky ? { sticky } : {}),
  };
}

export function computeNextAutoModelChoice(
  plan:
    | AutoModelTurnPlan
    | Pick<AutoModelExecutionDecision, 'version' | 'stickiness' | 'stickyModelId'>,
  actualModelId: string,
  identityKey: string,
): AutoModelStickyChoice | null {
  if (plan.stickiness.mode === 'none') return null;
  const stickyModelId =
    'sticky' in plan
      ? plan.sticky?.modelId
      : 'stickyModelId' in plan
        ? plan.stickyModelId
        : undefined;
  if (plan.stickiness.mode === 'conversation' || !stickyModelId) {
    return {
      identityKey,
      modelId: actualModelId,
      version: plan.version,
    };
  }
  // upgrade_only retains the prior sticky model across transient fallback failures.
  return {
    identityKey,
    modelId: stickyModelId,
    version: plan.version,
  };
}

/**
 * Returns sibling model IDs whose quota pools are all shared with the failed model's
 * exhausted pools, so `QUOTA_EXHAUSTED` skips candidates doomed to hit the same pool.
 */
export function getExhaustedQuotaPoolModelIds(
  account: CloudAccount | null,
  failedModelId: string,
): ReadonlySet<string> {
  if (!account) return new Set();
  const poolsForFailed = account.quota_pools.filter((pool) =>
    pool.model_ids.includes(failedModelId),
  );
  if (poolsForFailed.length === 0) return new Set();

  const exhaustedAllocationIds = new Set(
    poolsForFailed
      .filter((pool) => pool.windows.some((window) => window.used_units >= window.limit_units))
      .map((pool) => pool.allocation_id),
  );
  if (exhaustedAllocationIds.size === 0) return new Set();

  const candidateIds = new Set<string>();
  for (const pool of account.quota_pools) {
    if (!exhaustedAllocationIds.has(pool.allocation_id)) continue;
    for (const modelId of pool.model_ids) candidateIds.add(modelId);
  }

  const skipped = new Set<string>();
  for (const modelId of candidateIds) {
    const pools = account.quota_pools.filter((pool) => pool.model_ids.includes(modelId));
    if (
      pools.length > 0 &&
      pools.every(
        (pool) =>
          exhaustedAllocationIds.has(pool.allocation_id) ||
          pool.windows.some((window) => window.used_units >= window.limit_units),
      )
    ) {
      skipped.add(modelId);
    }
  }
  return skipped;
}
