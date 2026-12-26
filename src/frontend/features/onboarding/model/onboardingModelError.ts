import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import type { TextKey } from '@/frontend/i18n';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { ModelPullError } from '@/shared/contracts/models';
import { ProviderSetupError } from '@/shared/contracts/providers';

const pullTitles: Partial<Record<AiFailureReason, TextKey>> = {
  auth: 'onboarding.model.error.authentication',
  permission: 'onboarding.model.error.permission',
  model_not_found: 'onboarding.model.error.endpoint',
  network: 'onboarding.model.error.network',
  stream_interrupted: 'onboarding.model.error.network',
  parse: 'onboarding.model.error.invalidResponse',
  provider_unavailable: 'onboarding.model.error.server',
  rate_limit: 'onboarding.model.error.rateLimit',
  timeout: 'onboarding.model.error.timeout',
  unknown: 'onboarding.model.error.unknown',
};

const setupTitles: Record<ProviderSetupError['reason'], TextKey> = {
  'disabled-api-keys': 'onboarding.model.error.authentication',
  'invalid-endpoint': 'onboarding.model.error.endpoint',
  'invalid-service-account': 'onboarding.model.error.authentication',
  'missing-api-key': 'onboarding.model.error.authentication',
  'missing-oauth': 'onboarding.model.error.authentication',
  'no-models': 'onboarding.model.error.unknown',
  'unsupported-auth': 'onboarding.model.error.unknown',
};

/** Only choose onboarding copy and actions. Provider diagnostics stay in the backend. */
export function getOnboardingModelError(error: unknown): {
  titleKey: TextKey;
  action: 'editConnection' | 'retry';
} | null {
  if (error == null) return null;
  if (error instanceof ProviderSetupError) {
    return {
      titleKey: setupTitles[error.reason],
      action:
        error.reason === 'no-models' || error.reason === 'unsupported-auth'
          ? 'retry'
          : 'editConnection',
    };
  }
  if (error instanceof ModelPullError) {
    const { reasonCode, catalogIssue } = error.failure;
    return {
      titleKey:
        catalogIssue === 'endpoint' && reasonCode === 'provider_unavailable'
          ? 'onboarding.model.error.endpoint'
          : (pullTitles[reasonCode] ??
            aiFailureReasonTitleKey(reasonCode) ??
            'onboarding.model.error.unknown'),
      action:
        catalogIssue !== undefined ||
        reasonCode === 'auth' ||
        reasonCode === 'permission' ||
        reasonCode === 'model_not_found'
          ? 'editConnection'
          : 'retry',
    };
  }
  return { titleKey: 'onboarding.model.error.unknown', action: 'retry' };
}
