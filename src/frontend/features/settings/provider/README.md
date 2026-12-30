# Provider

[Provider setup](../../../../../docs/features/provider-setup.md) covers the user paths.
`useProviderListNavigation` lets Settings prefetch list data without loading the route.

## List And Access

Organization profiles lock provider configuration and model management. `ManagedProviderDetail`
withholds key material while allowing connection checks and model inspection.

In community profiles CherryAI starts enabled. The saved switch survives account and catalog
refreshes. Selecting a login-only model while signed out resumes that selection after successful
login. Cancellation leaves the catalog open. AMD models may require activation. Refresh status
when the user returns from the browser.

Keep row identity independent of the enabled group. A switch can respond immediately, but the
refreshed list determines its final group and order. Failed writes or required setup restore the
saved state. Within-group reordering updates the model picker optimistically and rolls back on
failure. CherryAI stays pinned and search disables reordering.

## Provider Catalog

Catalog selection imports a missing preset before setup. A custom provider stays local until
creation. Both settings and onboarding carry a validated `returnTo` through model selection.

Provider detail can also preview a preset before import. Only a confirmed missing provider
permits this path. A failed credential read cannot authorize import. If another caller installed
the preset in the meantime, its saved keys take precedence over the preview's empty list.

## Desktop Provider Synchronization

The provider list's overflow menu owns the collection-level entry for synchronizing from a paired
PC. Device details open the same sync page with a connection ID, skipping
source selection. Settings and the dedicated onboarding screen share `useDesktopProviderSync`
for preview, selection and import. Settings import finishes at the provider list; onboarding import
continues to model selection. Each entry owns its presentation and destination, using `replace`
so the completed import page does not remain in back history.

Device discovery, pairing, repair, and removal stay in `features/deviceConnections`; this module
only selects a paired source, fetches the providers enabled on that PC, lets the user choose which
ones to synchronize, and refreshes provider/model queries after the import transaction succeeds.
Selected providers receive the PC configuration and are enabled, including already installed
presets with no missing models. Only enabled PC models are compared by provider ID and model ID.
Missing models are added with their remarks. For existing models, a non-blank PC remark updates the
mobile Notes field. Missing or blank remarks leave the saved note intact. Mobile-only providers and
models are retained. Custom providers also retain endpoint entries absent from the PC so existing
mobile models can keep using them. Matching endpoint entries use the PC configuration.
The PC lists every endpoint a model supports, but Mobile routes on the first entry: a custom
provider's model moves the first endpoint that provider can serve to the front, and a model whose
listed endpoints are all chat endpoints without a Base URL is left out of preview and import. A
custom provider whose default chat endpoint has no Base URL is unavailable as `unsupported-endpoint`.
Preview and import exclude CherryAI and desktop-local embeddings, including copies identified by
their preset provider ID or legacy type. HTTP providers such as LM Studio, GPUStack, OpenVINO Model
Server, and Ollama retain their exported addresses and protocol declarations. The conversation
Runtime admits compatible endpoints; native Ollama endpoints remain unsupported. Users own address
reachability. Optional API-key authentication is persisted through `authConfig.required`, so
keyless gateways can serve conversations and run connection checks without adding a dummy key.
Before returning a preview with selectable providers, the workflow prepares the shared model
catalog from a compatible saved snapshot or a shared download before confirmation. A failed first
download leaves the workflow retryable.

## Provider Configuration

Creation, onboarding and managed detail compose `ProviderConfiguration`. Ordinary detail splits
the same sections between `ProviderDetailConfigPanel` and `ProviderDetailMoreSheet`.

- `useNewProviderConfiguration` keeps the custom draft until Continue. Leaving a dirty draft
  requires confirmation. An avatar failure after creation must never create a second provider.
- `useSavedProviderConfiguration` combines separate reads of provider, keys, authentication,
  models and any required account status. Retry only failed reads. The persisted `userProvider`
  row owns the key list. The provider summary omits key material, so only the key query can
  establish an empty list. A `PATCH /providers/:id` with `apiKeys` replaces the entire list.
- Key and address editors retain drafts through a rejected confirmation or failed write. While
  saving, block repeat submission and dismissal. A pending account login can be cancelled by
  leaving. Keep raw Vertex service account JSON inside the import editor.
- A key keeps its ID, value, label and enabled state when moved. Use masked suffixes for display.
  Reordering and switches can show pending values. Serialize writes and queue only the latest
  list. Failure drops queued changes and restores the last saved list. Adding or removing a key
  waits for persistence before changing the editor layout.
- Keep endpoints referenced by models. Confirm a change to the default followed by models and
  save its edited address with it. An invalid saved default can be repaired on open.

## Connectivity And Models

For an API-key connection check, the first enabled key is the default for the selected model.
An explicit probe key bypasses rotation and failover. Service accounts
have no key picker. A fingerprint of credentials and routing invalidates stale probes without
putting raw credentials into React keys.

`useProviderSetup` reads persisted setup status. An enable request can go directly to activation
with usable credentials and models. Missing configuration takes the user to detail for activation
or the setup form for synchronization. Registry-backed sync can proceed without credentials.

Manual model entry and synchronization have separate input state and share completion handling.
Preserve the return destination and activation intent across both. Saving models and enabling a
provider are separate outcomes so activation can be retried without adding models twice.
Ordinary sync and connection checks leave activation unchanged. Refreshes preserve the user's
model order and append newly discovered models.

## Provider Accounts

`backend.providers.accounts` is the shared account contract. Setup and detail compose
`@/frontend/components/ProviderConfiguration/fields` using its capability declaration; `account/` receives the
`/oauth/callback` route. UI, callback handling, query keys and credential ownership do not branch on
provider IDs. The registered adapter determines sign-in, model API-key and balance support.
Mobile adds only login-based providers that the desktop app already supports.

The backend's `providers/account/ProviderAccountRuntime` owns attempts, callback validation,
credential persistence, refresh, logout and provider deletion cleanup. `providerOauth` supplies the
shared PKCE authorization-code client. Adapters own client configuration and account API response
parsing. The composition root registers CherryIN and OpenAI (OIDC) with this runtime. The desktop
app's Codex and Grok CLI logins are not available on mobile: their upstream clients accept only
loopback callbacks.

An in-progress attempt (state, PKCE verifier and deadline) exists only in runtime memory. A callback
must match that attempt's registered redirect URL exactly, so one provider's callback cannot
complete another provider's attempt. If the app is terminated during sign-in, the returning
callback is rejected and the user signs in again.

Model calls keep their existing supported authentication paths. Account login adds model API keys
when the adapter supplies them; logout removes only unchanged keys owned by that local account.
Account key changes update the form baseline without discarding other edits. Balance values carry
their currency instead of assuming USD throughout the shared UI.

Desktop OAuth imports use the same registered model-key capability. They discard the desktop grant,
preserve local keys and IDs/enabled choices, and add new PC keys. The balance belongs to the account
signed in on this phone; imported keys may belong to a different account. Unsupported upstream
OAuth/model protocols are not enabled merely by catalog metadata.

Each adapter declares the desktop app's registered client ID and redirect URL. CherryIN shares
`cherrystudio://oauth/callback` with desktop; a custom-scheme callback only reaches the app on the
device that opened the browser. Only production builds register the `cherrystudio` scheme, so
development and preview builds cannot complete CherryIN sign-in.

OpenAI (OIDC) signs in to the identity provider saved in `settings.oidc` (issuer, client ID and
optional scopes) and sends the access token to the configured gateway, for example LiteLLM. Its
callback uses the running build's own scheme, so register `cherrystudio://oauth/callback` and, for
development and preview builds, `cherrystudio-dev://oauth/callback` and
`cherrystudio-preview://oauth/callback` as public-client redirect URIs. The identity settings are
locked while signed in. A grant belongs to the gateway address, issuer, client ID and scopes it was
issued for, and is discarded when any of them changes. Signing out
removes the local grant only; it does not end the browser session.

## Regional Discovery

The shared network region (`CN` or `GLOBAL`) selects the new-provider catalog and recommendations
from the bundled registry's upstream edition labels. Successful detections are cached for ten
minutes. All distributions, including domestic-store builds, use this policy: an overseas VPN exit
allows international discovery once detected. Discovery and first-install recommendations share
`getProviderCatalogEdition`; when detection is unavailable, they use the device region from
`getLocales()[0]?.regionCode` instead. CN selects domestic entries and other regions select global
entries; only a missing device region retains the domestic default. The detection result remains
unknown. Mobile capability exclusions and the recommended-provider subset remain locally owned;
model metadata is shared across editions. Saved providers keep their settings, visibility and
runtime availability across region changes. Chat setup also lists saved presets absent from the
current regional catalog beside custom connections, so travelling does not remove their setup path.
