# Community Cloud subscriptions

`CloudRuntime` owns community subscription state, device-bound Cloud sessions, the managed model
catalog, and request admission. Bootstrap supplies its account identity source; this module does
not import the enterprise implementation or read Accounts Portal's private storage keys.
`Backend.cloud` exposes account status, subscription and model metadata, and billing operations.
Product session tokens and device secrets stay in the backend. Community accounts use their
eligible models through the managed `CherryAI` provider. Confirmed paid subscribers see their plan
and remaining quota in the sidebar badge.

## Configuration

The account identity source supplies the current session's concrete `apiOrigin`.
`CloudRuntime` requires a validated API origin before account reads, model synchronization or
inference. Unused management-page metadata does not participate in authentication or admission.
It does not read a regional address map or select a service from a region marker. A missing API
origin or invalid supplied address makes Cloud unavailable without changing ordinary provider use
or reusing the previous session's service. API origins must be HTTPS and cannot contain a path,
query, fragment or credentials.

The installation account takes `cloud_api_origin` from the Config Service registration of the
region the Accounts Portal SDK signed in to. A community-only region can omit both enterprise
endpoints. The address stays fixed until the next sign-in. An address change, such as a sign-in to
the other region, enters the same identity-replacement boundary as an account change.

Supply the Cloud product audience in the region's Config Service registration scopes.
The service owns model access and subscription state. Plan details describe what the service
offers, while confirmed account entitlements determine subscription status and model admission.

Accounts Portal 0.3.0 provides `getIdentityTokens()`. It returns a matched
access/ID pair after refresh and checks the SDK's session, profile and sign-in generations.
`AccountRuntime` also checks its community identity before and after the read. Its installed-SDK
regressions for matched token refresh and sign-out isolation remain in
`scripts/__tests__/accountsPortalIdentityTokens.test.ts`.

The account layer owns the actual issuer, matched identity tokens and service addresses, as described
in [Enterprise Edition](../../../../docs/references/enterprise.md#account). SDK fields and values
are translated at the installation's account integration point. Account and address changes update
the identity source atomically, including when the subject and product profile stay the same.

## Session and transport

`CloudSession` exchanges the IdP pair at `/accounts-portal/v1/enter`, then uses the returned
Product Session and device ID for signed control-plane reads and inference. Product credentials
stay in memory. Access-token expiry rotates the refresh token once; a lost rotation response
clears the cached session so the next attempt enters afresh. On a signed read or inference request,
`AUTH_REQUIRED` and `SESSION_EXPIRED` trigger token refresh, and `REAUTH_REQUIRED` re-enters with
the device. Those errors and `REQUEST_REPLAYED` allow one retry with a fresh signature.

`cloudDevice` stores an Ed25519 seed separately from the device identifier in device-only secure
storage. Android uses `ANDROID_ID`; iOS uses a Keychain UUID. Machine-code HMAC follows the mobile
proposal in Cloud's device-signature protocol (application domain, platform, NUL, normalized ID).
That proposal was marked pending Cloud-owner confirmation in the reviewed server revision;
matching the deployed policy and mobile minimum-version configuration requires integration
verification. Device signatures use the published v2 canonical bytes, raw body hash and a fresh
nonce. Each inference request generates a separate 32-byte random idempotency key encoded as
43 unpadded base64url characters; the same value is signed and sent in `Idempotency-Key`.
`Cherry-Request-ID` remains a UUID. Redirects and cookies are disabled.

Guest discovery and inference require the native HMAC credential. Member requests use the Product
Session and device signature. The bytes used for signing are the bytes sent to the gateway.

Control-plane calls use the shared HTTP client. `createModelFetch` is the streaming exception: it
accepts only the configured HTTPS origin and the selected model's exact POST route, checks the
body model, strips caller credentials/control headers, signs the final body bytes, and uses
`expo/fetch`. The Anthropic SDK's exact `?beta=true` marker is removed before signing and sending
the canonical messages route; other queries remain rejected. The account generation remains linked
to cancellation until body completion or cancellation. Subscription conversations use the existing
`PiDurableAgentRuntime` →
`createPiDurableModels` → `piModelResolver` → `bindPiStream` path. Cloud adds admission, signing and
account-lifetime cancellation at the fetch boundary; Pi owns protocol parsing, retry classification
and durable execution. Streaming responses retain Expo's original response object with a lazy,
replaceable body wrapper so Pi's existing transport adapter can compose over it. React Native's
global `Response` constructor cannot carry a `ReadableStream` and must not reconstruct this response.
Both Pi language serving and the AI SDK provider adapter read this native body, including finite JSON
responses. They use the same boundary without buffering the response or constructing a replacement.

## Billing and distribution

The native Expo Updates channel identifies the installed package. Device entry reports a validated
`distribution_channel` for `production-ios` on iOS and for `production-apk`,
`production-google-play` or `production-domestic-stores` on Android. For development and preview
profiles, set `CLOUD_DISTRIBUTION_CHANNEL` to one of those values to simulate a matching package
when the native channel is absent, `development` or `preview`. A native production channel takes
precedence. Product Session refresh rotates credentials using the existing session ID and refresh
token. Channel reporting happens during device entry.

`GET /api/v1/account/billing/methods` supplies regional and session eligibility. New purchases
require a recognized session, an affirmative purchase flag, and a method that the server enables
for the session and the package implements. An old response or HTTP 404 closes purchases. A
configured package re-enters a legacy session once per identity and configuration, then reads
methods again. App Store and Google Play packages expose their respective subscription management
and account refresh actions even when new purchases are disabled.

Official APK and domestic store packages can dispatch `alipay_web` or `stripe_web` when the
server offers it. The selected plan's `purchase_available` flag applies to web checkout.
`POST /api/v1/account/billing/web-checkout` creates an expiring HTTPS session, which the app opens
as returned in the system browser. Returning to the app refreshes the account, plans, methods,
and model directory. The account entitlement is the confirmation of an active subscription.
Native App Store and Google Play purchases use signed store association to bind the checkout to
the Cloud account. Purchase and restore flows send the store reference to Cloud for verification.
An active verification result triggers the same account and catalog refresh.

Billing POSTs send the exact JSON string that was signed, including during the one session or
replay recovery attempt. Control-plane errors carry a safe code and request ID. Checkout URLs,
store account tokens and purchase references stay out of diagnostics and the public Cloud state.

## Entitlements and model ownership

- `/api/v1/account` is the admission and quota snapshot; `/v1/models` supplies the catalog and
  features. Signed-in requests use both. The separate `/api/v1/account/plans` read
  supplies plan membership descriptions and badge metadata after account/model readiness; a slow request, failed response
  or invalid display payload cannot delay or reject inference. Admission revalidation does not
  request this display metadata. Cold start and explicit refresh load it for active accounts, including accounts without a subscription.
- The sidebar badge requires a confirmed, currently effective paid entitlement, independently of
  quota exhaustion or model catalog availability. It hides for free, expired, signed-out and
  enterprise accounts, and keeps a still-effective subscription visible after a temporary read
  failure. Plan metadata for a confirmed entitlement supplies its name. Remaining quotas come from
  matching allocation IDs in the account snapshot. When matching metadata is unavailable, the
  badge uses its generic Cloud label and omits unconfirmed quota associations. Settings, profile
  and sidebar expose consumer subscription and usage entries when eligible. The managed provider
  opens a read-only model list, without connection settings or model mutation actions.
  Community provider settings show the published catalog, including locked models. The chat and
  default pickers show compatible offers while the provider is enabled.
- Ordinary plan models require an effective free or paid entitlement and support for the selected
  use. The gateway enforces quotas on each request. The sidebar displays the most recently
  confirmed remaining units, including the effect of server reservations.
- Agent conversations use `agent`, which accepts either the `agent` or `chat` catalog feature.
  One-shot text generation (including translation) uses
  `general`, requiring both `chat` and `translate`. Picker callers can select the same purpose;
  its default is `agent`, and translation model settings request `general`.
- Rolling, calendar-day and paid-subscription-month windows retain their server timestamps.
  Money quotas use 1,000,000 units per currency unit. Recovery
  timestamps describe the earliest partial recovery, not a complete reset.
- `cherryai-subscription` is the reserved, managed `CherryAI` provider. Provider queries
  pin it first in its settings group and keep other providers' saved order. The local provider switch
  owns enablement. Cloud owns connection settings and model availability. The provider and model
  services reject changes to managed settings and prevent deletion. Projection disables and hides
  revoked models and retains their IDs and names for history. It stores no credentials.
- Cold start checks subscription display once after account restoration. A newly signed-in or
  replaced account loads its own state, while signed-out installations fetch the HMAC model directory
  without querying personal account endpoints. The sidebar overlay reads the current snapshot on
  open. A permanent sidebar checks when it becomes visible in the foreground if the snapshot is
  stale. Concurrent reads share the account/model request. A transient background failure preserves
  the previous confirmed state.
- Sending revalidates stale model access. Inference completion or cancellation marks the sidebar
  quota stale, including if an earlier read is still in progress. The gateway decides whether
  quota permits the request.
- Account or service-address replacement clears the public snapshot synchronously, cancels old
  requests and discards late results. Revocation uses the old session's service; the replacement's
  queries and inference use the new one. Catalog withdrawal disables old rows without
  writing a fabricated empty service address. Projection is serialized and generation-checked in its
  write transaction. Catalog and default-model adoption writes count as storage work. They wait for a backup or restore
  to release the write gate.
- The `/v1/models` catalog can mark defaults with `is_default: true`. For Agent use, Mobile
  considers models that the account can use and whose quota is available. It prefers a non-free
  default and falls back to a free default, preserving catalog order within each group. An
  interactive community sign-in seeds `agent.default_model_id` and the initial seeded Agent
  (earliest unmanaged Agent) when both are unset and the projected provider and model are enabled.
  When the same account gains its first active paid entitlement in-session, Mobile updates each
  of those defaults if it is unset or still points to a free CherryAI model. Third-party and
  non-free selections are preserved. The first confirmed snapshot establishes the entitlement
  baseline, so restoring an already-subscribed account at cold start does not change defaults.
  A committed activation switch emits one model-name notification. Translation and Session
  naming preferences continue to fall back to `agent.default_model_id` when unset.

## Cherry Relay admission

The desktop connection manager receives a backend-only grant provider from bootstrap. The provider
uses the current account's Product Session to sign a zero-byte `POST /api/v1/relay/grants` for the
matching official regional Relay. It can issue grants independently of model and subscription
reads. The session validates audience and expiry, caches the grant in memory, and clears it when
the account scope ends. Self-hosted Relay and direct connections do not use the provider.

## Signed model discovery and guest inference

Guests and members request the full model directory with `GET /v1/models?limit=1000&catalog=full`.
On a guest install, Config Service resolves the regional Cloud origin without creating a login registration.
The client signs the exact raw query `limit=1000&catalog=full` and a zero-byte body with the native
HMAC credential. Guest inference signs the final POST body with the same application credential.
Guest transport omits cookies, Product Bearer and device headers. The gateway rate-limits requests
by IP; Mobile honors its `Retry-After`. Missing signatures stop both guest transports.

Both regions list published models, including plan models the account cannot yet use.
The model list defaults to empty. Mobile reads the fields it uses from each model with an ID.
The display name defaults to the ID and the protocol to the CherryAI provider's default chat
endpoint. Token limits use the mobile defaults. Feature and capability lists default to empty.
Login and plan requirements each default to true. The app prompts for activation when the
gateway sets `activation_required` to true. A guest may call an eligible model with
`requires_login=false`. Login replaces the guest snapshot and transport.
Member requests sign the same directory path and query using a Product Session and v2 device
signature with a fresh nonce. The catalog owns the free badge (`is_free`) and the plan gate
(`requires_plan`). A free plan model still needs an active account entitlement containing its ID.
The picker checks login, plan coverage and activation in order. If activation is required and
the endpoint is empty, the row is unavailable. Locked offers stay visible in the directory.
Only admitted models enter the locally managed provider.

## AMD free models

The community provider accepts AMD rows from the account's `/v1/models` catalog when the supplier
is `amd` and the model uses the OpenAI chat-completions endpoint. The catalog's
`activation_required` flag decides model admission without a paid entitlement or Cherry quota.
Only admitted models are projected for selection. The detail page and conversation picker also
display offered models that still require activation. The gateway applies AMD limits and owns the
AMD key.

The AMD status read at `/api/v1/amd/desktop/status` determines the action offered when the user
presses a model row. A 404 hides the AMD entry. A 503 leaves the row retryable. The registration flag comes from
the current server status. Changes saved in the Cloud admin take effect on the next read.
On confirmation, the same Product Session signs a zero-byte POST to that model’s same-origin `activation_endpoint`. The app
opens the service-provided HTTPS URL in the system browser with its fragment intact. Linked users
can access the same page to view usage. The app takes its full model list from `/v1/models`, and
AMD usage stays on the web. The one-use URL is valid for 60 seconds. Each attempt requests a new URL.

The AMD web page can return to mobile with `cherrystudio://navigate/settings/provider`. The native
intent handler opens chat using the installed app scheme. Development and preview use their existing
`cherrystudio-dev` and `cherrystudio-preview` schemes. A warm return keeps a visible chat mounted.
The app shell refreshes status and models after browser return, so the picker can show newly
available AMD models in the CherryAI group.

All member inference uses the existing streaming path and keeps the idempotency key when re-signing
a retry. It respects `Retry-After` and refreshes account or catalog on entitlement and availability
errors. AMD activation and credential errors also refresh AMD status.
AMD failures leave the Cherry login in place. A credential rejection prompts the user to check AMD
status. The detail page offers re-verification when the server confirms it is needed.
Test and production gateways advertise their own model catalogs.
Live usage and both response modes require a deployed environment and an activated account.

Mobile follows the [Cloud model and AMD client protocol](https://github.com/CherryInternal/cherry-studio-cloud-api/blob/4f5e6946af0015da475f63a94fe59b9b8f83dd56/docs/amd-mobile-integration.md).

Android Alipay quote and purchase requests use the current Cloud session and its signed path,
including the quote query. Check, refresh, and cancel sign an empty body and send no JSON header.
Diagnostic paths omit quote queries and purchase identifiers. The runtime refreshes account,
plans, models, and payment methods after Cloud reports a paid order, and foreground return refreshes
account and entitlement state without persisting pending purchase IDs on the client.

Android WeChat Pay (`wechat_app`, non-Google-Play packages only) uses the same signed session
control-plane flow under `/api/v1/account/billing/wechat/quote` and
`/api/v1/account/billing/wechat/purchases`, returning server-signed OpenSDK parameters for the
native module and confirming `paid` status on the server after return.
