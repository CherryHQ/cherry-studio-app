# Provider creation

`ProviderCreationScreen` owns the regular settings presentation. The shared `@/frontend/components/ProviderConfiguration` module exports `ProviderConfiguration`,
`useNewProviderConfiguration` and `useSavedProviderConfiguration` so onboarding can mount
the same configuration body and controllers inside their first-use frame. Keys, addresses, Vertex
authentication, provider-account UI and connection checks keep their existing components and
behavior. Shared view types live under `frontend/types/providerConfiguration.ts`.
