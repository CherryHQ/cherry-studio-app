# Provider

This page branch owns the `/settings/provider` list and its child pages.

## Public Interface

- The list page is exported from this directory's `index.ts`; every child page has its own public
  `index.ts`.
- `useProviderListNavigation` lets the parent settings page open the list and prefetch its data
  without preloading the route.
  Its route, query key, pagination, and cache policy remain private to this branch.
- Provider avatar persistence stays private to this page branch under `hooks/`.

## Organization

- `catalog/` and `new/` own direct provider-list child pages.
- `desktopSync/` owns provider import from a paired desktop device.
- `detail/` owns `/settings/provider/[providerId]`; its `edit/`, `modelAdd/`, and `modelPull/`
  directories own the dynamic route's child pages. Model synchronization and manual model creation
  are separate entry points and do not switch modes inside either task.
- `detail/modelAdd/` dispatches to separate manual and synchronization components. Their shared
  completion hook preserves activation intent, saved-model retries, and the return destination;
  only the manual form owns keyboard behavior, and only synchronization owns pull selection.
- `apiService/` owns API key, authentication, endpoint draft, dirty-state, and save behavior.
- `components/` contains UI shared within the provider page branch. Page-specific UI stays in the
  child page's own `components/` directory.
- `hooks/` contains provider-owned persistence and deletion behavior.
- `models/` owns provider model grouping, synchronization, health checks, and list UI.
- `components/ProviderConfiguration/` owns the configuration body shared by provider details,
  setup, creation and onboarding.

In an enterprise profile the organization configures every provider and model. The list keeps its
rows and locked switches inside one locked group, without creation or import. `detail/` renders
`ManagedProviderDetail`: the same configuration and models tabs, with the keys (withheld) and
addresses in a locked group, the connection check still available, and the model list in a locked
group without sync, add or endpoint actions. A model opens the same details page with its settings
locked and without its delete action.

Community profiles install CherryAI enabled by default. Its list switch moves it between the
enabled and disabled groups. The choice persists across account and catalog refreshes.
Opening it opens the CherryAI model page directly, showing the signed guest or account catalog
with the standard free and vision badges. Tapping a login-required row while signed out pushes
the app login route; success returns to the CherryAI model page and resumes that row, while cancel
returns without resuming. An AMD model that needs activation has a lock and opens the confirmation
dialog when pressed. Available AMD model rows link to their web account and usage actions.
The app refreshes the catalog and status on browser return.

## Provider List Motion

The list keeps provider IDs independent of the enabled/disabled group. Headers and provider rows
share one recycled `AnimatedLegendList`; only position changes animate, using the shared settle
curve over 250 ms. The viewport fills its available space instead of resizing from content
measurements. Header and provider rows use separate recycling pools.

A toggle responds immediately through the shared platform switch, with pending feedback confined
to that provider. Setup requirements and failed writes restore the persisted switch state. The
list changes groups once the refreshed data supplies the final order, avoiding a second reorder
after an optimistic move.

`ProviderListRow` owns the enabled/disabled label crossfade (200 ms). Reversals continue from its
current opacity. Only this small status subtree is keyed to the provider so recycling starts at
the new provider's state without replaying an entrance. System Reduce Motion skips both the row
movement and label crossfade, leaving the final switch, text, and group state intact. Colors use
the shared theme tokens in both light and dark themes.

The list supports within-group long-press reordering (`Sortable`) for enabled and disabled
providers while keeping CherryAI pinned first and disabling moves during active search. Reordered
providers drive `ModelPicker` section order immediately with optimistic rollback on error.

## Provider Catalog

`catalog/ProviderCatalogScreen` owns the bundled provider catalog. A fixed custom-provider row is the first
item in the recommended section; preset rows keep their explicit Add action. Both paths continue to
`new/ProviderCreationScreen`, which renders the shared provider configuration before model synchronization. The
catalog carries a validated `returnTo` href through creation and model selection; finishing setup
returns to the requesting surface, or to the provider list when settings opened the flow.

`catalog` also exports `ProviderCatalogContent` so an onboarding route can supply its own page
frame while retaining this exact search, grouped list, import and selection flow. Onboarding's
connection route mounts the original `ProviderConfiguration` through the `new` public entry.
First-use selection starts at the recommended catalog entries, without a separate saved-services section.

## Desktop Provider Synchronization

The provider list's overflow menu owns the collection-level entry for synchronizing from a paired
PC. Device details open the same sync page with a connection ID, skipping
source selection. Settings and the dedicated onboarding screen share `useDesktopProviderSync`
for preview, selection and import. Settings import finishes at the provider list; onboarding import
continues to model selection. Each entry owns its presentation and destination, using `replace`
so the completed import page does not remain in back history.

Device discovery, pairing, repair, and removal stay in `DeviceConnectionsScreen`; this module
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

`components/ProviderConfiguration/` is the one configuration body for provider details, setup from
the catalog, custom provider creation and onboarding; see its README for the section order and
data sources. Saved providers write every change as it is made, so provider details have no Save
button and no discard confirmation. Only creating a custom provider keeps a local draft, written
once when the user continues; leaving with an unsaved draft still asks first.

API keys keep their ID, key, optional label and enabled state together; removing one never
reassigns another's identity. The first key is typed straight into the card. Later keys toggle in
place, and opening one presents a sheet that edits a copy of its key and label; the change is
written once on Save, and Delete removes it. Empty, duplicate or multi-key input shows an error in
the sheet and blocks saving it. Short keys are fully masked; longer keys expose only their last
four characters.

Multiple keys support long-press `Sortable` drag within the card and a contextual `Move to top`
action without a separate ordering sheet. Moves save immediately (or update the creation draft),
preserve each entry's identity and metadata, and roll back on failure.
Moves made while a write is in flight show at once and queue only the latest list for the next write.
Labels and masked suffixes appear in management and connection-test selection; unnamed keys use a
stable fallback rather than a position-based name.

## Connectivity And Models

The connectivity check selects one provider-scoped model and one enabled API key, defaulting to
the first enabled key; the key row appears only when more than one key is enabled. Neither choice is stored. The explicit probe key disables failover and does
not advance the runtime's rotation cursor. Changing the selected model or key hides the previous
result. Checks and ordinary synchronization never change provider activation.

`useProviderSetup` owns the explicit activation path: inspect persisted configuration, repair missing
credentials or endpoints with the shared creation form, and enable directly when a supported enabled
model already exists. Otherwise, continue through synchronization or its independent manual-add
fallback. `returnTo` preserves the requesting surface; `enableProvider` explicitly identifies model
tasks that must complete activation. Saving models and enabling a provider have separate outcomes,
so an activation failure can be retried without adding the same models again.

The model tab has separate synchronization and manual-add icon actions. It lists all installed
provider models for management, labels unavailable models, supports detail, edit, scoped
multi-selection, and within-group long-press `Sortable` reordering (`Move to top` or direct drag),
and preserves user-defined model order across model-list refreshes while appending newly discovered
models. The detail page's `model/` branch owns model inspection and its
`edit/` child. Model grouping, deletion protection, selection, and synchronization remain under
`models/`.

## Provider Accounts

`backend.providers.accounts` is the shared account contract. Setup and detail compose
`components/ProviderAccount/` using its capability declaration; `account/` receives the
`/oauth/callback` route. UI, callback handling, query keys and credential ownership do not branch on
provider IDs. The registered adapter determines sign-in, model API-key and balance support.
Mobile adds only login-based providers that the desktop app already supports.

The account panel follows provider identity and precedes manual configuration in setup, detail
and onboarding. Signed-out accounts expose one primary sign-in action. Signed-in accounts show
identity and local sign-out in the header, with a balance and adjacent refresh action below.

The backend's `providers/account/ProviderAccountRuntime` owns attempts, callback validation,
credential persistence, refresh, logout and provider deletion cleanup. `providerOauth` supplies the
shared PKCE authorization-code client. Adapters own client configuration and account API response
parsing. The composition root currently registers only CherryIN. The desktop app's Codex and Grok
CLI logins are not available on mobile: their upstream clients accept only loopback callbacks.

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
development and preview builds cannot complete provider sign-in.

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
