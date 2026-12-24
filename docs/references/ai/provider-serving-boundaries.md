# Provider Serving Boundaries

Status: as-built. [Migration history](#migration) records earlier proposals and their disposition.

This reference defines how Cherry Mobile shares Provider connection facts without turning image,
language, embedding, rerank, audio, or video execution into one universal adapter. It complements
[AI Provider Integration](./provider-integration.md), which remains the current runtime inventory.

## Decision

Cherry Mobile uses one Provider control plane and capability-specific execution planes:

```text
Provider + Model records
        |
        v
ResolvedProviderConnection
        |
        +-- Language serving
        |     `-- Pi binding (conversation, tool loop, product chat checks, translation, and naming)
        |
        `-- Image serving
              `-- image parameters, edit input, transport, polling, and artifact handling
```

Image execution remains independent. It reuses Provider identity and connection facts, but it does
not consume a language request abstraction. Future embedding, rerank, audio, and video capabilities
follow the same rule: share connection facts, then own their request and result semantics.

DeepSeek's application services follow this boundary in Mobile: OCR, ASR and TTS directly use the
DeepSeek model Provider's address and `ProviderService` credential selection. Feature choices stay
with built-in file tools and voice settings; no separate service binding is stored. File
uploads belong to the managed-file service; the private Pi adapter supplies the credential of the
actual model attempt and translates prepared references into native input blocks. This is separate
from model listing/image execution and adds no shared package or alternate chat loop. See
[DeepSeek Services](../deepseek-services.md).

Pi remains the sole local conversation Runtime. The AI SDK remains a non-conversation capability
adapter and must not become a second conversation or tool-loop owner.

## Ownership

### Provider and model records

Persisted Provider rows own provider identity, preset lineage, endpoint configurations,
default endpoint, authentication method, extra headers, endpoint dialect, service-tier
selection and cost-reporting trust. Persisted Model rows supply the wire ID, endpoint
declarations, capabilities, modality, limits and pricing.

The Provider registry supplies catalog defaults and remains authoritative for request-only wire
metadata that is deliberately not persisted, including reasoning dialects and service-tier
wire mappings. The Runtime rehydrates those facts at request time. Runtime code must not
create a second Provider-id catalog to repeat them.

### `ResolvedProviderConnection`

The shared, credential-selection-free connection description owns facts that every capability can
derive in the same way:

- effective endpoint type and raw base URL;
- endpoint-scoped `adapterFamily`;
- normalized wire model id;
- mobile application headers merged with Provider extra headers.

It does not select API keys, OAuth tokens, or IAM credentials, and it does not own request
parameters, retries, timeouts, or stream state. Provider-configured extra headers may themselves
contain sensitive values, so the resolved object is ephemeral and must not be persisted or logged.
Selected credentials are materialized in memory by the capability executor at its existing request
or connection boundary so credential rotation and usage attribution keep one owner.

### Language serving

Language support is protocol-oriented, not Provider-id-oriented. Standard Providers should become
usable by declaring a supported endpoint and adapter family in the registry; adding a Provider must
not require another entry in a Pi-specific Provider table.

The [provider layer](../../../src/backend/ai/provider/providerConnection.ts) supplies
`ResolvedProviderConnection`. The [Pi binding](../../../src/backend/ai/agent/runtime/pi/piLanguageBinding.ts)
uses those facts to decide protocol compatibility. System model support asks the bound Runtime
through `LanguageServingSupport`. Image execution also consumes the connection facts.
Discovery starts with a provider ID and can run before a model has been added.

Mobile's standard configurable chat protocol vocabulary lives in
`shared/utils/providerEndpoints.ts`. Forms and data integrity checks share it; it is not a Runtime
allowlist. Data checks configured routing references and preserves opaque desktop-compatible
endpoints outside that vocabulary. Pi derives its supported endpoints from its actual API adapter
map and still checks adapter family, authentication, and connection details independently.

Both settings `models.checkHealth()` and onboarding `models.checkChat()` probe the bound
conversation Runtime with no transcript or tools. Settings retains its selected API key, timeout,
cancellation, and incremental results. A probe key is an ephemeral request override; credential
selection still belongs to the binding, and neither traces nor persisted messages may contain it.

Translation and automatic session naming use the bound `RuntimeTextGenerator` to share the selected
model's OAuth and protocol adapters with chat. Each makes one provider invocation with its own
instructions and source text, without creating a conversation or exposing tools. Normal terminal
completion is required before saving a translation or summary title; cancellation, provider failures,
and invocation usage remain part of the text-generation contract.

`ProviderService` rotates enabled keys in their saved array order. The cursor stores the last used
key ID, so a reorder applies to the next request, which takes the key after it in the new order;
when that key is gone, rotation restarts at the first enabled key. Probe overrides never move the
cursor. Already materialized credentials remain with their active request.

Pi selects the first API key through `ProviderService`'s per-provider round-robin cursor. When an
eligible request fails before substantive content or a tool-call event is emitted, Pi tries every other
enabled key at most once within the request's shared 30-minute waiting budget, in cyclic order
starting after the key that failed, and reports the last failure if none succeeds. Network failures,
provider timeouts, streams that end without a terminal event, errors inside an HTTP 200 stream and
failures to resolve a credential can trigger another attempt. [Pi key fallback](../../../src/backend/ai/agent/runtime/pi/piApiKeyFallback.ts)
stops on HTTP 400, an equivalent structured code without an explicit error status, local context
overflow or unsupported values, and classified non-streaming protocol failures. It uses structured
diagnostics to make that decision.
Empty text/thinking events are buffered until content, a tool-call event, or successful completion
commits the response, and discarded when switching keys. Signed or redacted content remains
substantive even without visible text. The working key serves subsequent tool steps in the turn; a
later failure walks the full ring again from that key, so earlier failed keys are revisited. Keys
are never persistently disabled. Explicit probe-key overrides disable failover. Cancellation and
errors after substantive content or tool-call events do not advance keys.
The binding updates usage attribution to the serving key and redacts every candidate credential.
This policy belongs to Pi; non-conversation AI SDK and image calls retain their existing behavior.

The idle timer wraps the complete key-failover sequence and is the only request bound; the
provider SDK's own connection timeout is not configured. Credential switching, stream-start events,
and empty text/thinking events do not reset it, so the budget is identical for single-key and
multi-key providers: a request that keeps failing or produces no content ends after 30 minutes
total, rather than waiting 30 minutes per key. Once content events reach the caller, each event
resets the idle timer so ongoing generation can continue. Expiry ends the request and aborts the
active transport without trying another key. Cancellation, source creation/iteration failures, and
streams closed without a terminal event all settle the final result, including when source creation
is still pending or the source ignores cancellation. Tool execution is outside this timer; each
subsequent model request starts a fresh budget.

Provider-configured authentication headers disable Pi key failover and leave credential attribution
unknown, because the selected API key may not be the credential serving the request. Each Pi adapter
declares the relevant header names: `Authorization` for all supported protocols, plus `x-api-key`
for Anthropic, `x-goog-api-key` for Google, and `api-key` for Azure. Matching is case-insensitive and
includes empty values, which can suppress SDK-generated authentication. These headers remain
unchanged and redacted; unrelated custom headers do not disable failover.

Device interconnection already exports the full enabled API-key list, including IDs and labels.
Mobile provider imports preserve that list and its order, so imported keys participate in the same
rotation and failover policy without a separate synchronization protocol.

The Pi binding owns only Pi mechanics:

- endpoint/protocol family to Pi API-family mapping;
- Pi-specific base URL formatting;
- `PiModel` construction and `streamFn` loading;
- Pi context, reasoning, tools, events, cancellation, and usage conversion.

The AI SDK serves model listing and image generation only. Its Provider construction owns AI SDK
mechanics: Provider selection and settings, SDK-specific auth materialization and request hooks,
and AI SDK result, error, and usage behavior.

### Managed Cloud inference

The [Pi resolver](../../../src/backend/ai/agent/runtime/pi/piModelResolver.ts) and
[SDK configuration](../../../src/backend/ai/generation/providerConfig.ts) select
`CloudRuntime.createModelFetch` by `CLOUD_PROVIDER_ID`. [CloudRuntime](../../../src/backend/services/cloud/CloudRuntime.ts)
checks current entitlement, origin, route and model, signs the request bytes, and keeps account
cancellation linked until the body completes. Account changes retire the previous identity.
Protocol parsing and stream events stay with the executor. Account and catalog reads use the
[shared HTTP client](../../../src/backend/services/http/README.md). See the
[Cloud session contract](../../../src/backend/services/cloud/README.md#session-and-transport).

### Image serving

Image generation keeps its existing independent pipeline:

- creator/model metadata declares provider-neutral parameter support;
- Provider-model overrides declare Provider delivery routing;
- the image executor owns generate/edit inputs, canonical parameter splitting, vendor options,
  submit/poll/cancel behavior, downloads, and managed artifacts.

`AiService.generateImage` resolves the connection, selected credentials, and wire model through
`resolveAiSdkServing`, then builds image parameters from that result. `AiImageRequest` accepts
transport options only; language options such as `store` or reasoning controls must not be merged
into image requests.

An image-only transport must not be added to the language binding. A language-only transport must
not acquire image parameter or artifact responsibilities.

## Compatibility Rules

Provider onboarding should follow this matrix:

| Provider behavior | Required implementation |
| --- | --- |
| Existing language protocol and ordinary API-key auth | Registry/provider data only |
| Existing protocol with Provider-specific request shaping | Keep it with the binding until two consumers require the same transformation. Share it in the owning domain. |
| A genuinely new language wire protocol | A binding in each Runtime that can speak it; unsupported Runtimes fail explicitly |
| A non-standard image API | One image transport; no language adapter change |

Full execution unification is intentionally not a goal. Pi and AI SDK use different model objects,
base-URL conventions, tool and reasoning representations, stream events, and error contracts.
Those projections remain explicit and small.

## Mobile And Desktop Relationship

Cherry Desktop is a semantic reference for:

- one authoritative owner per Provider fact;
- the `provider.id` -> `endpointType` -> `adapterFamily` identity stack;
- Runtime drivers owning native mechanics rather than Provider catalogs;
- image metadata and delivery transport remaining capability-specific.

Mobile does not copy Desktop's local HTTP API Gateway as the default Pi bridge. A loopback server
adds lifecycle, authentication, protocol-conversion, and suspension costs that are materially
different on iOS and Android. Any future in-process AI SDK bridge requires a separate design and
must prove tool calls, reasoning, images, usage, cancellation, and error parity before adoption.

Mobile's remote registry protocol is a model-data distribution mechanism, not a replacement for
the shared control plane. Unsigned snapshots may update model metadata and Provider-model
overrides, including selecting an endpoint type already declared by the bundled Provider and
updating image-generation `vendorTransport` relative paths and sync/async behavior. Provider
definitions, base URLs, adapter families, headers, and credential behavior remain bundled. Mobile
may accept a Desktop snapshot only after its schemas and Runtime interpreters implement that
snapshot's semantics.

## Migration

### Phase 1: shared connection facts — landed

`resolveProviderConnection()` now owns the effective endpoint, adapter family, normalized wire
model id, and common request headers consumed by Pi and AI SDK request construction. Existing
credential selection and capability executors remain unchanged.

### Phase 2: language serving materialization — landed, reshaped

The typed supported-or-unsupported Pi binding is classified before credential selection or network
execution, with stable compatibility codes and unchanged user-facing messages. The plan wrapper was
later dissolved by the target architecture: the decision (`resolvePiLanguageBinding`) moved into
the Pi adapter, the provider layer keeps only runtime-agnostic facts, and system model support
reaches the decision through the Runtime binding (`LanguageServingSupport`). Native model/config
projections remain client-specific.

The binding that materializes a credential owns selection and its non-secret receipt.
The [Vertex client](../../../src/backend/services/providers/vertex/README.md) supplies
service-account tokens to discovery and Pi without rotating API keys.

### Phase 3: shared transport policies — superseded

The earlier proposal for a general language transport policy described CherryAI signing.
[Managed Cloud inference](#managed-cloud-inference) now owns that behavior because the
current identity determines admission, signing and cancellation. SDK-specific hooks stay
with their bindings.

Endpoint-dialect, reasoning-wire, service-tier, and actual-cost facts are now declared in the
registry and consumed by the Mobile request path. The compatibility projection into persisted
`apiFeatures` is intentionally sparse: it projects only explicit declarations so schema defaults
cannot silently replace newer local state. Full Desktop registry admission remains blocked on a
catalog compatibility review. [Provider-native web tools](../web-search.md) require trusted
bundled declarations and a supported Pi adapter.

## Acceptance Criteria

- A standard compatible Provider can be added without editing Pi Provider-id dispatch code.
- Pi and AI SDK resolve the same endpoint, adapter family, wire model id, and Provider extra headers.
- Credentials are selected once at the owning request or connection boundary and never persisted in
  `ResolvedProviderConnection`.
- Unsupported protocol or authentication combinations fail explicitly before network execution.
- Adding a custom image transport does not require a language adapter change.
- Pi remains the sole local conversation Runtime.
