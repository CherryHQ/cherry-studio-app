# Provider Setup

## User Entry

- Open Settings from the sidebar (`tap testID:sidebar-settings`), then Providers
  (`testID:provider-list`). The catalog offers `tap testID:provider-catalog-custom` inside
  `testID:provider-catalog-entry-custom`. Onboarding starts at `testID:onboarding-use-own-provider`
  and offers `testID:onboarding-provider-show-all` and `testID:onboarding-provider-custom`.
- On an unconfigured provider with a quick key field, `fill testID:provider-detail-first-api-key-input`
  and `tap testID:provider-detail-first-api-key-add`. For another key, `tap testID:provider-api-key-add`,
  `fill testID:provider-api-key-input` and `tap testID:provider-api-key-submit`.
- Open More on a saved provider. For a single address, `tap testID:provider-base-url`. For multiple
  endpoints, choose the protocol row. In `testID:provider-address-sheet`,
  `fill testID:provider-address-sheet-input` and `tap testID:provider-address-sheet-submit`.
- On an OpenAI (OIDC) provider, set the address with `tap testID:provider-base-url`, then the rows
  `testID:provider-oidc-issuer` and `testID:provider-oidc-clientId`. Each opens
  `testID:provider-oidc-sheet`. `testID:provider-oidc-scope` is optional. `tap testID:provider-account-login`
  is enabled once all three required values are saved.
- To check a connection in More, choose a key if offered (`tap testID:provider-connection-test-key`,
  then select from `testID:provider-connection-test-key-picker`) and `tap testID:provider-connection-test`.
- To add a model from More, `tap testID:provider-detail-more-add-model`, `fill testID:model-add-id`,
  wait for lookup and `tap testID:model-add-submit`. On an existing model, `tap testID:model-setting-modelId`
  copies its ID. Editable text settings open `testID:model-setting-sheet`.
- Use `testID:provider-model-purpose-tabs` to filter models. For pricing, `tap testID:model-setting-pricing`,
  edit `testID:model-pricing-sheet` and `tap testID:model-pricing-submit`.

## Verification Driver

- Run `pnpm test:app --runInBand --runTestsByPath src/frontend/features/settings/provider/detail/__tests__/ProviderDetailConfiguration.test.tsx src/frontend/features/settings/provider/models/hooks/__tests__/useProviderModelAddDirty.test.tsx`.
- With `agent-device`, re-open the saved provider after a full app relaunch.

## Observable Acceptance

- A failed key read offers retry. Existing keys survive recovery and adding another key.
- Failed saves and cancelled endpoint changes keep the editor and its draft open. Successful
  changes persist across relaunch and update readiness in the provider list.
- Model metadata follows the latest typed ID after debounce. A late response cannot overwrite
  hand-edited fields. Connection checks report failures and allow another attempt.

## Known Pitfalls

- Never log or paste real API keys into `.context/agent-self-testing/` receipts or PR comments;
  `pnpm verify:device` redacts common secret patterns, but callers must still treat provider keys as
  private.
- DeepSeek model credentials are shared with DeepSeek file/voice/web tools; modifying or clearing
  DeepSeek provider settings affects those dependent features.
- Provider recommendations depend on egress/device region (`getProviderCatalogEdition`).
