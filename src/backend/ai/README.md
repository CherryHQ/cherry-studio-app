# Mobile AI Adapters

Status: as-built.

## Choose an entry point

Start from the operation. [Bootstrap](../../bootstrap/composition/workflows/index.ts) supplies
the narrow dependency a service needs. Frontend callers use [workflow contracts](../../shared/contracts/README.md).

| Operation | Entry point | Scope and result |
| --- | --- | --- |
| Chat and tools | [MobileAgentHost](./agent/host/MobileAgentHost.ts) through `Backend.agent` | Cherry owns the complete transcript. Pi maintains the resumable working copy and tool loop. |
| Translate, name a Session, auto-configure an Agent or stream MiniApp text | [RuntimeTextGenerator.generateText](./agent/runtime/types.ts) → [generatePiText](./agent/runtime/pi/generatePiText.ts) | One language invocation with the bound provider and account. No stored conversation or tools. [Workflow language](./createWorkflowLanguage.ts) records each reported invocation for translation, Agent configuration and MiniApps. The Host owns Session naming usage. |
| Check a chat model | [Backend.models](../services/models/index.ts) → [checkChatModel](./agent/modelCheck/checkChatModel.ts) | `checkHealth` and `checkChat` open an isolated probe through `AgentRuntime.open()`. An explicit test key disables key switching. |
| Discover models | [ModelsModule.pull](../services/models/index.ts) | Bootstrap first asks [the bound runtime](./agent/runtime/pi/PiRuntimeService.ts) for an authenticated catalog. Otherwise [AiService.listModels](./AiService.ts) uses the provider ID to select registry or remote discovery. |
| Generate or edit images | [AiService.generateImage](./AiService.ts) | Accepts an explicit model ID. The [painting job](../services/paintings/tasks/generate/index.ts) or calling capability owns output import and recovery. |
| Generate video | [AiService.openVideoSession](./AiService.ts) | Binds one enabled account to one [video protocol](./generation/video). The caller owns admission, durable task IDs, polling, file import and receipts. |

Video support requires both the catalog capability and an executable [mode profile](../../shared/utils/videoCapabilities.ts).
The three aggregator routes mirror [Desktop's registry](https://github.com/CherryHQ/cherry-studio/blob/c64578706ff7b64d1200c15e96d2ac7c029878a9/src/main/ai/provider/custom/videoTransportRegistry.ts).
Native requests use [Ark tasks](https://console.volcengine.com/ark/region%3Acn-beijing/docs/create-video-generation-task-api),
[xAI video](https://docs.x.ai/developers/model-capabilities/video/generation) and
[Gemini Omni](https://aistudio.google.com/docs/omni) with [background interactions](https://aistudio.google.com/docs/background-execution).
Timed scripts are prompt directions. The model owns cut timing. Managed Cloud and unknown
transports stay unavailable until they provide their own authorized submit and recovery path.

For an endpoint or adapter change, start with [Provider Integration](../../../docs/references/ai/provider-integration.md).
The [vendor package](../../../packages/ai-runtime/README.md) supplies portable connection,
image and discovery adapters. [CloudRuntime](../services/cloud/README.md#session-and-transport)
owns managed Cloud admission and inference requests.

## Model request failures

Chat, connection checks and catalog discovery share
[`classifyAiFailureReason`](../../shared/utils/aiFailure.ts). At the point of failure, pass the
Runtime error directly or use [`normalizeAiError`](../utils/normalizeAiError.ts) on the original
exception. Copying an exception first can lose its non-enumerable cause and account diagnostics.

- Chat stores the source and product reason in the existing [failure snapshot](../../shared/utils/createAiFailure.ts).
  Pi uses the [direct attempt](./agent/runtime/pi/piModelError.ts) for retry and
  [overflow recovery](./agent/runtime/pi/piCompaction.ts), including summary requests.
  A wrapped 413 can explain a rejection without triggering compaction or another request.
  The terminal projection records missing status and allowlisted provider fields in the context
  without replacing the source code or the original redacted body.
- Checks return the closed reason to the caller. Individual and batch results use the same contract.
- Discovery uses `createModelPullFailure` for remote errors. A missing catalog endpoint can prompt
  connection editing. A server error retains the onboarding recovery action. Local reads and incomplete configuration stay separate from remote failures.

[Model workflows](../../shared/contracts/models/index.ts) expose no provider message or body to
settings. Screens select copy and recovery actions from the result. The runtime still owns key and
model fallback, Cloud owns cooldowns, and each operation owns cancellation and deadlines.

## Backend Ownership

- `generation/` is the private implementation of `AiService`: AI SDK request assembly, provider
  configuration, model listing, execution, and mobile usage capture. [VertexAuthClient](../services/providers/vertex/README.md)
  supplies tokens for discovery and Pi. Keep generation internals behind `AiService`.
- `agent/runtime/` owns the independent Agent Runtime contract, its FakeRuntime test double, and the
  Pi Runtime implementation. The portable contract stays independent of persistence and mobile
  services. [piModelResolver](./agent/runtime/pi/piModelResolver.ts) binds saved configuration
  and native transport. [PiProviderAccountAdapter](./agent/runtime/pi/PiProviderAccountAdapter.ts)
  binds account storage and OAuth flows. These two production adapters have explicit import
  exceptions in [Oxlint](../../../oxlint.config.mts).
- `agent/host/` owns the Mobile Agent Host, the only adapter between the Agent Protocol
  (`@/shared/contracts/agent`) and the Runtime contract, plus Agent definition and protocol
  projection policy. The concrete Runtime enters through the composition root's `AgentRuntime`
  registration; the Host never constructs one.
  It also retains a small status snapshot for each Session that runs in the current generation,
  with status-only subscriptions for individual rows and collapsed catalog groups. The catalog
  can enumerate only those status-bearing Session IDs; transcript observation remains route-scoped.
  Automatic summary naming uses the bound text generator with lifecycle cancellation and usage
  capture; incomplete output leaves the temporary title intact.
- `agent/modelCheck/` runs a bounded, cancellable chat connection probe through that same bound
  Runtime, without a persisted Session, history, or tools. Bootstrap injects it into the models
  workflow with the workflow language usage callback; only a closed failure category reaches the setup UI.
- `agent/diagnostics/` runs one transient diagnostic turn with explicitly supplied read-only tools.
  Pi owns the model/tool loop in memory; no ordinary Agent tools or conversation storage are used.
- `agent/sessionStore/`, `agent/resources/`, and `agent/tools/` respectively own transcript
  persistence, managed turn resources, and executable Agent capabilities. The mobile provider/model
  adaptation required to construct Pi lives with Pi itself, in `agent/runtime/pi/`.
- `provider/` is the runtime-agnostic connection-fact layer, and nothing more: it resolves
  credential-selection-free connection facts shared by Pi and AI SDK request construction, and
  declares the system model support factory whose language answer comes from the bound Runtime.
  Anything used by only one execution path belongs to that path — AI SDK provider configuration
  lives in `generation/`, and the Pi language compatibility decision lives in `agent/runtime/pi/`.
- `mcp/` owns the mobile Streamable HTTP transport and pooled connection/catalog lifecycle.
  `McpAppAccess` owns App source/permission/consent policy and `McpAppRuntime` owns live views.
  Agent and App calls share the invocation path and uncertain-outcome classification. See
  [MCP Ownership](../../../docs/references/runtime-ownership.md#mcp-ownership).
- `observability/` owns local diagnostic traces: explicit span handles, bounded metadata capture,
  retained JSONL files, and stable snapshots for future diagnostic packages. `TraceStorageService`
  is lifecycle-owned and flushes on backgrounding and stop; the public instrumentation surface is
  platform-independent. See [its contract](observability/README.md).

Pure provider implementations, request types, and parameter policies must not be duplicated here.

Current execution and tool boundaries live in
[Agent Architecture](../../../docs/references/agent/README.md) and
[Agent Tools And Controlled Resources](../../../docs/references/agent/agent-tools-and-resources.md).
For recovery and working-copy ownership see [Pi Durable Migration](../../../docs/references/agent/pi-durable-migration.md).
[Backend AI Target Architecture](../../../docs/references/ai/target-architecture.md) records the earlier migration.
