# Desktop AI Reuse

Status: **Mobile declares published `@cherrystudio/ai-core@2.6.6` and
`@cherrystudio/ai-sdk-provider@0.1.16`; Expo and device acceptance
of those artifacts is pending. Mobile does not mirror Desktop's conversation Runtime.
Mobile consumes `@cherrystudio/provider-registry@0.11.0` for catalog schemas, queries, and trusted
provider data. Mobile retains its loader, product extensions, and persisted-data projection.
The registry compatibility baseline is `2.1.11`; device acceptance is separate from package
and Metro checks.**

This reference defines what Mobile may reuse from Cherry Desktop. A Desktop implementation is a
source of behavior to assess, not a tree to copy. Every port needs a concrete Mobile consumer and
must fit one of Mobile's existing execution boundaries.

## Decision

Mobile has two AI execution paths:

- All text generation runs on `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai` under
  `src/backend/ai/agent/runtime/pi`: conversation turns, product model checks, translation, and
  session naming.
- Model listing and image generation run through `AiService` and the AI SDK. AI SDK patches keep
  only hunks on those two paths.

Desktop code is admitted only when all of the following are true:

1. A current Mobile production path consumes the behavior.
2. The behavior belongs to Pi, `AiService`, or the shared provider connection layer without moving
   ownership between those paths.
3. The dependency closure is React Native safe and does not expose Node or Electron code to Metro.
4. The smallest useful implementation and its behavior tests can be ported without importing
   unused Desktop Runtime infrastructure.
5. Provider registry compatibility advances only after Mobile validates every semantic field it
   consumes and explicitly classifies unsupported optional fields as ignored product capabilities.

| Desktop surface | Mobile treatment |
| --- | --- |
| `@cherrystudio/ai-core` | Consume the published package through `AiService` and its provider/tool adapters; keep Mobile conversation execution in Pi |
| `@cherrystudio/ai-sdk-provider` | Consume the published CherryIN and OpenAI-compatible provider package through Mobile's AI SDK path |
| `@cherrystudio/provider-registry` | Consume the published package; retain Mobile snapshot loading, provider extensions, and persisted-data compatibility |
| Desktop custom providers and image transports | Port reusable wire behavior into Mobile's private `@cherrystudio/ai-runtime` when an existing Mobile feature consumes it |
| Desktop Pi Runtime | Do not consume it directly; Mobile owns its Pi host, adapters, persistence, tools, and lifecycle |
| `@cherrystudio/dsh-bridge` | Desktop-only |

Desktop UI and table packages are outside this AI Runtime decision and require separate React
Native and ownership assessments.

## Published AI SDK Reuse

### `@cherrystudio/ai-core`

Mobile imports the published `ai-core` package through the private implementation behind
`AiService`. Production consumers use provider construction, SDK-specific text/model probes,
model discovery and image generation. Translation and session naming instead use the bound Pi
`RuntimeTextGenerator`, as described in [Provider Integration](./provider-integration.md). `packages/ai-runtime` owns Mobile's provider configuration
types that the published package does not expose.

`src/backend/ai/agent/runtime/pi/` owns Mobile conversation execution and context management.
Its compaction adapter uses the package's shared `compactHistory`, prompts, and output-budget
helper. New versions must still be reviewed against the consumed exports, patched AI SDK
dependencies, Metro graph, and Mobile adapters.

Version `2.4.8` includes the resolved model in non-streaming text and image plugin contexts,
removes the unused provider-utils runtime dependency, and requires the GPT Image 2.6-capable
OpenAI adapter. The existing OpenRouter reranking-model factory remains available.

Version `2.5.0` adds chunked context compaction, context-overflow detection, cancellation and
summary completion checks. Version `2.6.2` includes updated context-overflow detection and depends
on DeepSeek SDK `2.0.79` for reasoning replay on follow-up requests in the AI SDK path. Version
`2.6.3` picks up `@cherrystudio/ai-sdk-provider@0.1.14`, `2.6.4` picks up
`@cherrystudio/ai-sdk-provider@0.1.15`, and `2.6.6` picks up
`@cherrystudio/ai-sdk-provider@0.1.16`, forwards `providerMetadata` on image generation completion,
and updates the compaction prompt to preserve explicitly required or excluded user methods and skills.

### `@cherrystudio/ai-sdk-provider`

Mobile uses the published package for CherryIN and OpenAI-compatible provider behavior, including
reranking, reasoning-model token conversion, and embedding. New versions require consumer and
dependency review before the pinned version changes.

Version `0.1.11` requires the GPT Image 2.6-capable OpenAI adapter. CherryIN's Anthropic endpoint
continues to omit the unsupported strict-tool field. Version `0.1.14` routes Gemini Nano Banana
image requests (including `gemini-nano-banana-2.1`) through `generateContent` while preserving the
full model ID when CherryIN uses its default chat endpoint, and `0.1.15` extends CherryIN's Gemini
image handling for Nano Banana 3 (`8K`, `background`, `UPSCALE`, `SVG_LAYERING`, and hard masks).
Version `0.1.16` fixes CherryIN's default Gemini base URL (`.../v1beta`) and `models/google/` prefix
stripping, includes Gemini `toolUsePromptTokenCount` in usage, and clamps `qwen/qwen4-max` output
tokens to `131072` when thinking is disabled.
Mobile's conversation tools remain on the Pi path.

### Dependency resolution

The published `ai-core@2.6.6` and `ai-sdk-provider@0.1.16` require OpenAI SDK `3.0.137` or newer
within AI SDK 6. Mobile pins `3.0.137` with Azure `3.0.148`, which uses that same OpenAI version,
and carries the matching image-URL response patch across all four published JavaScript entries.
The shared SDK dependencies are pinned to `@ai-sdk/provider@3.0.19` and
`@ai-sdk/provider-utils@4.0.64`, as required by the OpenAI adapter. Google remains at `3.0.132`
with the model-path and image-routing patch, extended for Nano Banana 3 (`gemini-nano-banana-3`)
with `8K` `imageSize`, `background`, `task` (`UPSCALE` and `SVG_LAYERING`), `imageMetadata`
(`BASE_IMAGE` / `MASK`), and hard-mask support.
Mobile uses Zod `4.6.6`, matching `ai-core` and supporting the registry's published schema types.
Expo-specific dependency choices and Pi patches remain Mobile-owned. A later Desktop version bump
by itself is not a reason to change the Mobile graph.

## Published Provider Registry

`@cherrystudio/provider-registry@0.11.0` supplies pure schemas, reasoning rules, and `createRegistry`
through its root entry. Mobile bundles trusted providers through `./data/providers`; the `./node`
filesystem loader and the complete model catalog stay outside the application bundle. Test-only
fixtures use the package's JSON exports.

`MobileRegistryLoader` owns download readiness, snapshot replacement, and Mobile compatibility
checks, delegating model queries to the package. `mobileProviderCatalog.ts` adds Mobile-only presets,
OAuth metadata, adapter differences, and legacy flags. `providerRegistryProjection.ts` retains the
existing persisted endpoint and feature shapes. Portable URL rules live in the existing
`@cherrystudio/universal/utils/url` owner. Mobile does not retain the upstream source or generator.

The `0.11.0` upgrade adds the `amd-tokenlab` (AMD GPU Cloud Global) provider and its 8 models, declares `zai` `web-search` server-tool eligibility, and exports `hasServerToolDeclarations`. The `0.10.4` upgrade adds dedicated reasoning effort inference and catalog definitions for `gpt-6.3-astra` (omitting unsupported `none` effort and restricting efforts to `low`/`medium`/`high`/`xhigh`/`max`). The `0.10.2` upgrade adds Google `gemini-nano-banana-3` with `8K` resolution, `background`
(`auto`/`transparent`/`opaque`), `outputFormat` (`auto`/`svg`), and an `upscale` mode
(`requirePrompt: false`, `maxInputImages: 14`), consumed across `AiService`, `ai-runtime`, and
`paintingGenerationStrategy`. The `0.10.1` upgrade aligns Seedream 5.5's `addWatermark` default to `false` (matching Mobile's
request contract), adds `MiniMax-M4` (with five reasoning efforts and strict sampling restrictions,
including `topK: { supported: false }` and `stopSequences: false` honored by Pi) and
`MiniMax-H3-Image` (generation and `/images/edits` form-data support in Mobile's MiniMax H3
adapter), configures always-on effort reasoning and native web search for `GLM-5.4`, adds StepFun
`step-5` with 5-level reasoning effort, and updates AMD GPU Cloud (`radeon-cloud`) sign-up
attribution links and its 13 served model mappings.

The `0.6.1` upgrade adds Gemini 4 Carbon/Hydrogen reasoning controls and Hydrogen native-tool
eligibility and function-tool mixing rules. It also removes several Gemini TTS/Live models from
the mixing list. Mobile consumes those rules through the existing registry and Pi adapters.
The public types, trusted provider connections, v4 schema and `2.1.11` reader baseline are unchanged
from `0.5.0`. Updated model metadata still arrives through the remote snapshot flow; the npm
upgrade does not replace saved model data or user configuration.

The saved Model schema retains the legacy `web-search` capability so existing user data remains
readable. The published package models native search through `serverTools`; the Pi runtime consumes
the bundled declarations and eligibility as described in [Web Search](../web-search.md). Mobile
excludes `ultra` from selectable reasoning efforts and rejects
`adaptive-between-tools` entries until the native runtime supports them.

The `0.3.4` update adds OpenRouter's optional reranker model-list URL. Mobile preserves this
connection metadata but currently lists OpenRouter chat, embedding, and image models only.

The `0.4.0` package includes GPT Image 2.6 scene complexity, animated GIF format, frame count,
and frame duration, following the `0.3.5` model additions and `0.3.6` stable Hunyuan 4 metadata.
Mobile downloads those controls from the upstream v4 stream with a Desktop `2.1.11` reader baseline.
Older cached snapshots remain usable offline while startup attempts the v4 upgrade. The producer
version records provenance and may predate the declared minimum reader; compatibility compares the
reader baseline with `minAppVersion` independently.

Mobile exposes GIF for generation using the pinned SDK's existing support and the API's default
frame count and duration. Catalog projection omits custom frame controls and the GIF edit option;
static-image editing retains PNG, JPEG and WebP. GIF controls use automatic sizing to stay within
the default frame budget and exclude transparent backgrounds. Changing output format reconciles
those dependent controls; shared request admission rejects incompatible explicit parameters.
Native OpenAI adapters receive the SDK's
`outputFormat` option, while compatible adapters receive the catalog's `output_format` wire name.
No additional SDK patch is needed for this generation-only scope. GIF playback and original-file
export remain Mobile-owned; execution and device acceptance of the v4 integration remain pending.

The `0.3.3` update includes LongCat-2.5 endpoint and reasoning declarations, Qwen 3.8 Flash Next
effort inference, and corrected MiMo API model IDs. Model data still arrives through remote catalog
updates; upgrading the package does not replace the saved snapshot. Mobile resolves the six legacy
MiMo preset IDs to their API names on read, including copied presets and older cached catalogs,
while preserving stored model identities, Agent references, and user overrides. Other custom
provider aliases remain authoritative. Model-list reconciliation recognizes both stored identities
and resolved API names, so corrected catalog entries do not duplicate or retire saved MiMo models.

The `0.3.1` update adds these Mobile adaptations:

- Native-tool eligibility receives the actual endpoint, keeping QwenCloud's Chat, Responses and
  Anthropic model declarations separate. Pi owns the Qwen-specific system identifier, paired
  search/fetch selection, exact hosted-model restrictions and replay of multi-URL fetch inputs.
- QwenCloud image generation reuses the existing DashScope adapter and parameter namespace,
  independently of its text endpoint. The image origin follows the configured Chat host, including
  proxy prefixes; credentials, headers and injected fetch stay with that provider. The native
  transport also admits Qwen Image 2.0 and its Pro variant.
- Grok Imagine aspect-ratio controls and the xAI image adapter come from the published declarations.
  Manually added Step-5 Preview models receive the shared effort inference.
- Qwen AI Platform's new defaults apply through the bundled provider catalog. Saved endpoint
  overrides remain authoritative; the upgrade does not rewrite stored provider settings.

The earlier registry behavior remains in place:

- DeepSeek's bundled Responses reasoning mappings and downloaded V4 Flash endpoint contracts flow
  through `ProviderRegistryService` into the shared reasoning interpreter and Pi request adapter.
- GPT-6.1 Terra model metadata and provider overrides arrive through normal remote catalog updates;
  upgrading the package alone does not replace a saved model snapshot. API-key providers consume
  these records. Codex account requests still require an entry in Pi's official model catalog;
  pinned Pi `1.4.0` does not include Terra, so its Codex account path remains unsupported pending a
  separate Pi catalog adaptation or upgrade tracked in
  [#1513](https://github.com/CherryHQ/cherry-studio-app/issues/1513). The materialization regression
  covers registry data, not account-call availability.
- Native-tool eligibility follows the package's trusted declarations, including GPT-6.1 Terra
  support and the narrowed DashScope GLM/Kimi search list. Mobile's DeepSeek and Poe endpoint
  corrections remain in `mobileProviderCatalog.ts`.

Regression cases cover these Mobile adapters. Execution, type checking, Metro and device acceptance
of this upgrade remain pending; dependency resolution used `--lockfile-only --ignore-scripts`
without installing packages or running lifecycle build scripts.

### Current migration ledger

Implementation does not mean admission. Implemented rows still require the repository tests, type
check, platform exports, and device acceptance before the registry compatibility version advances.

| Registry concern | Mobile state | Runtime scope |
| --- | --- | --- |
| Remote manifest compatibility | Implemented with an independent registry compatibility version; v4 validation pending | Downloads v4; older cached schemas remain readable offline; baseline `2.1.11` |
| Model and override lookup | Implemented with parameter-size-preserving normalized indexes | Shared model materialization used by Pi and AI SDK paths |
| Reasoning support metadata | Implemented in materialized Model data | Pi consumes supported/default thinking levels |
| Reasoning wire dialects | Implemented for Pi request serialization | Pi translates the shared interpreter's emissions into native endpoint payloads |
| Service tiers | Materialized in Model data only | No request path sends a service tier |
| Endpoint dialect and actual-cost reporting | Partially implemented | Cost trust is shared; stream usage and reasoning summary are AI SDK concerns |
| Server tools and model eligibility | Implemented for the Pi conversation path from the bundled declarations; live-provider validation pending | Downloaded catalogs cannot grant a native tool; endpoints without an adapter keep the application Web Search |
| Compatibility validator and catalog publishing tools | Desktop/shared-package responsibility | Their audit differences do not represent missing Mobile runtime behavior |
| V3 reader migration | Implemented; validation pending | Unknown vocabulary and incompatible entries are dropped individually; unsupported native tools and reasoning dialects remain excluded |
| V4 image controls | Implemented; validation pending | GIF generation with API frame defaults and complexity; GIF editing and custom frame controls remain excluded |
| Mobile-only presets and OAuth | Retained as product extensions | Trusted connection data stays local; models use a complete cached or downloaded snapshot |

### Remote catalog policy

Mobile activates a complete compatible saved snapshot before model use. When none is usable,
model workflows wait for a shared download of `models.json` and `provider-models.json` and offer
retry after failure; these model files are not bundled. Startup downloads an absent or older-schema
snapshot in the background; later refreshes follow explicit model-list access. Network failures
retain any compatible saved catalog. GitCode uses its file API with the registry branch in `ref`,
and GitHub remains the other source. Before it admits a newer Desktop snapshot, the Runtime must
understand every required field it consumes and
explicitly classify unsupported optional fields as ignored product capabilities.

The remote payload is unsigned, so `providers.json` stays bundled and trusted. Remote data may
refine model descriptions, capabilities, and Provider-model overrides. Those overrides may select
an endpoint type already declared by the bundled Provider and may update image-generation
`vendorTransport` relative paths and sync/async behavior. They cannot add or replace Provider
definitions, base URLs, adapter families, headers, or credential behavior. Incompatible manifests
are rejected before download and activation. The Mobile-owned provider extensions affect connection metadata only; remote snapshots replace
all model rows, including the `github` namespace.

The current download lane is v4. Unknown capabilities and efforts are dropped at the smallest list
item; entries with an unsupported protocol are omitted. `serverTools` in a downloaded catalog and
`ultra` have no Mobile consumer. The `adaptive-between-tools` model dialect is also excluded while the
pinned Anthropic SDK lacks `between_tools`. Always-on adaptive reasoning uses the shared interpreter.
Provider connection and authentication behavior stays bundled. Old snapshots remain usable offline
while startup attempts the schema upgrade; schema version takes priority over workflow revision.

## Pi Boundary

Mobile conversation execution remains based on `@earendil-works/pi-agent-core` and
`@earendil-works/pi-ai`. Desktop application code owns different filesystem sessions, workspaces,
Shell tools, skills, approvals, MCP adaptation, and Electron services. Mobile must not copy those
owners into its local Runtime.

A reusable provider fact can cross the boundary only after a Pi adapter consumes it. For example,
endpoint type, base URL, headers, model limits, capability flags, and cost metadata currently feed
`piModelResolver.ts`. AI SDK request-body transforms, provider plugins, and context middleware do
not become Pi behavior merely because both applications call the same provider.

Mobile continues to own its Agent Host, Pi Runtime, provider/model resolver, persistence, device
tools, managed files, and lifecycle.

## Image Generation Boundary

Image generation has a reusable AI SDK surface because Mobile already executes it through
`AiService`. The `@cherrystudio/ai-runtime/image` entry is the explicit consumption boundary for
canonical parameter splitting, the shared wire-profile engine, model routing metadata, and
submit/poll/cancel transport contracts. Provider factories and result normalization remain in the
same package where the current Mobile path consumes them.

Desktop jobs, `AiService`, `FileManager`, Node `Buffer`, and persistence do not cross that boundary.
Mobile retains scheduling, storage, download, presentation, and recovery. Fetch, credentials,
OAuth, timeout, logging, and translation enter through Mobile-owned adapters.

## Synchronization Procedure

Desktop changes are reviewed by hand against this document. Blanket copying into the former
`src/aiCore` layout is not a supported synchronization path.

1. In a clean Desktop checkout, list the unreviewed changes with
   the release diff for the pinned registry package, adding any other path this document admits
   for the behavior under review. Never record a local absolute checkout path.
2. Inventory each candidate behavior's Mobile callers and classify it as Pi conversation behavior,
   non-conversation `AiService` behavior, or shared provider data.
3. Reject behavior outside that consumer closure. In particular, do not route Desktop context,
   host, persistence, lifecycle, or tool-loop code into the Pi path.
4. Update the published package only with the smallest Mobile adapter change and tests that protect
   the consumed behavior.
5. Retain Mobile's snapshot loader, Expo transport, persisted-data compatibility, and
   product-specific providers.
6. Change AI SDK dependencies and patches only when required by the selected behavior, then
   regenerate the lockfile with `pnpm@12.2.1`.
7. Run the owning package tests, `pnpm typecheck`, `pnpm lint`, and `pnpm format:check`, followed by
   the required production platform exports and device acceptance.
8. Advance the registry compatibility version only after all consumed required semantics are
   implemented, unsupported optional semantics are explicitly classified, and every required gate
   passes.
9. After the package update passes its gates, record the admitted package version above.

## Published Package Admission

Changing a Mobile dependency from `workspace:*` to a published package additionally requires:

1. The tarball contains the entry points, declarations, and catalog data Mobile consumes.
2. Its React Native export graph contains no `node:*`, Electron, `@main`, `@application`, or Desktop
   data-service imports.
3. The root barrel does not re-export a Node entry or unused Desktop Runtime surface into Metro.
4. AI SDK and Pi dependencies use compatible peer ranges and resolve to Mobile-controlled patched
   versions.
5. Provider request fixtures and error, cancellation, tool, stream, and image-result contracts
   agree for the Mobile execution path that consumes them.
6. A packed artifact is consumed by a minimal Expo application before the local package is removed.

An Electron build does not demonstrate React Native compatibility.

## Related

- [Backend AI Target Architecture](./target-architecture.md)
- [AI Provider Integration](./provider-integration.md)
- [Provider Serving Boundaries](./provider-serving-boundaries.md)
- [Agent Runtime](../agent/agent-runtime.md)
