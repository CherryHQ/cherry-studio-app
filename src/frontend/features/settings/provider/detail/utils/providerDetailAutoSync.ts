import { getProviderBaseUrlIssue } from '@cherrystudio/universal/utils/url';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { ModelPullError, ProviderSetupError } from '@/shared/contracts';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import { isTextGenerationModel } from '@/shared/utils/modelPurpose';

import { isVertexAuthConfigured } from '../../components/ProviderConfiguration/utils/providerVertexAuth';

/** Cooldown for passive background model-list checks per provider (bypassed on credential change). */
export const AUTO_SYNC_COOLDOWN_MS = 5 * 60 * 1000;

/** Small/medium provider catalogs auto-add all returned models; huge catalogs cap to a curated batch. */
export const AUTO_ADD_FULL_THRESHOLD = 25;
export const AUTO_ADD_CURATED_LIMIT = 20;

const CLIPBOARD_API_KEY_MIN_LENGTH = 16;
const CLIPBOARD_API_KEY_MAX_LENGTH = 512;
const CLIPBOARD_API_KEY_PREFIXES = [
  'sk-',
  'AIza',
  'gsk_',
  'xai-',
  'hf_',
  'pplx-',
  'csk-',
  'ak-',
  'key-',
  'ms-',
  'tvly-',
] as const;

export type AutoSyncErrorClassification = 'authentication' | 'configuration' | 'quiet';

/**
 * Selects which newly discovered remote models to auto-add on first-time provider setup.
 * Small/medium catalogs (<= 25) add everything so the user can chat immediately; huge aggregator
 * catalogs prefer text/chat models and cap to a curated first batch.
 */
export function selectInitialModelsToAutoAdd(added: readonly Model[]): Model[] {
  if (added.length === 0) return [];
  if (added.length <= AUTO_ADD_FULL_THRESHOLD) {
    return [...added];
  }

  const chatModels: Model[] = [];
  const otherModels: Model[] = [];
  for (const model of added) {
    if (isTextGenerationModel(model)) {
      chatModels.push(model);
    } else {
      otherModels.push(model);
    }
  }

  return [...chatModels, ...otherModels].slice(0, AUTO_ADD_CURATED_LIMIT);
}

/**
 * Classifies errors from background `models.pull`:
 * - `authentication` (401/403) bounces back to the config panel with an inline message
 * - `configuration` signals incomplete local setup
 * - `quiet` swallows transient passive failures (`unavailable`, `network`, `rate-limited`, timeout)
 */
export function classifyAutoSyncPullError(error: unknown): AutoSyncErrorClassification {
  if (error instanceof ModelPullError) {
    return error.reason === 'authentication' ? 'authentication' : 'quiet';
  }
  if (error instanceof ProviderSetupError && error.reason !== 'no-models') {
    return 'configuration';
  }
  return 'quiet';
}

/** Splits stale models into removable vs protected default models. */
export function partitionStaleModels(
  missing: readonly Model[],
  protectedIds: ReadonlySet<string>,
): {
  protectedModels: Model[];
  removable: Model[];
  removableIds: UniqueModelId[];
} {
  const removable: Model[] = [];
  const protectedModels: Model[] = [];
  const removableIds: UniqueModelId[] = [];

  for (const model of missing) {
    if (protectedIds.has(model.id)) {
      protectedModels.push(model);
    } else {
      removable.push(model);
      removableIds.push(model.id);
    }
  }

  return { protectedModels, removable, removableIds };
}

/** Detects whether clipboard text looks like a single API key token safe to offer as 1-tap paste. */
export function detectClipboardApiKeyCandidate(text: string | null | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (
    trimmed.length < CLIPBOARD_API_KEY_MIN_LENGTH ||
    trimmed.length > CLIPBOARD_API_KEY_MAX_LENGTH
  ) {
    return null;
  }
  if (/[\s,，]/.test(trimmed)) return null;
  if (!CLIPBOARD_API_KEY_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return null;
  }
  return trimmed;
}

/**
 * Mirrors backend `getProviderConfigurationIssue` readiness rules strictly on the frontend:
 * supports API-key, OAuth (`signedIn`), Vertex (`isVertexAuthConfigured`), `authOptional`,
 * and custom/primary endpoint validity rather than assuming `apiKeys.length > 0`.
 */
export function isProviderConfigurationReady(
  value: ProviderConfigurationValue | undefined,
  continueHint?: string,
): boolean {
  if (!value || !value.provider || continueHint !== undefined) return false;
  const { provider } = value;

  if (
    provider.authType === 'iam-aws' ||
    provider.authType === 'api-key-aws' ||
    provider.authType === 'iam-azure'
  ) {
    return false;
  }

  if (value.vertexAuth) {
    return isVertexAuthConfigured(value.vertexAuth.config);
  }

  const oauthSignedIn = value.account?.signedIn === true;
  if (provider.authMethods?.length && !provider.authMethods.includes('api-key') && !oauthSignedIn) {
    return false;
  }

  if (!provider.authOptional && !oauthSignedIn) {
    const keys = value.apiKeys ?? [];
    const hasUsableKey = keys.some((entry) => entry.isEnabled && entry.key.trim().length > 0);
    if (!hasUsableKey) return false;
  }

  if (value.address.kind === 'primary') {
    const baseUrl = value.address.baseUrl.trim();
    if (!baseUrl || getProviderBaseUrlIssue(baseUrl)) return false;
  } else if (value.address.kind === 'custom') {
    const defaultUrl = value.address.endpointUrls[value.address.defaultChatEndpoint]?.trim() ?? '';
    if (!defaultUrl || getProviderBaseUrlIssue(defaultUrl)) return false;
  }

  return true;
}
