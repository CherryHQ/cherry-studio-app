/**
 * Provider configuration and auth — mobile-owned, still declared in `packages/universal`.
 *
 * `packages/ai-runtime` imports this module and a workspace package must not
 * import app code, so the declarations cannot move yet. App code imports this
 * path — the final home — so dissolving universal is a paste into this file
 * rather than another import migration, and until then there is exactly one
 * declaration rather than two copies that can drift.
 */
export {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  EndpointConfigOverrideSchema,
  PROVIDER_TYPES,
  ProviderTypeSchema,
  resolveEndpointDialect,
  resolveProviderType,
} from '@cherrystudio/universal/data/types/provider';
export type {
  ApiFeatures,
  ApiKeyEntry,
  AuthConfig,
  AuthType,
  EndpointConfig,
  EndpointConfigOverride,
  EndpointConfigs,
  EndpointDialect,
  GroqServiceTier,
  ModelsApiUrls,
  OpenAIServiceTier,
  Provider,
  ProviderAuthMethod,
  ProviderModelListSource,
  ProviderSettings,
  ProviderType,
  ProviderWebsites,
  RuntimeApiFeatures,
  RuntimeApiKey,
  ServiceTier,
} from '@cherrystudio/universal/data/types/provider';
