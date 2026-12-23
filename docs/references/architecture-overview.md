# Architecture Overview

This is the entry point for Cherry Studio Mobile architecture. Domain language lives in
[Domain Language](./domain-language.md), and implementation detail lives in the topic documents
below.

## Scope

Cherry Mobile runs in one React Native/Hermes runtime. It has an enforced in-process
frontend/backend seam, not Electron processes, IPC, HTTP, independent deployment, or security
isolation.

The separation is structural: calls cross TypeScript interfaces rather than a transport or
serialization layer. It improves dependency direction and test substitution, but does not provide
fault isolation or protection from blocking the JavaScript thread. Contract values may include
`AbortSignal`, callbacks, subscriptions, errors, and session objects.

## Source Ownership

| Directory | Owner |
|---|---|
| `src/app` | Thin Expo Router route files |
| `src/bootstrap/preboot` | Ordered global runtime patches required before composition |
| `src/bootstrap/composition` | Concrete backend graph and workflow wiring |
| `src/bootstrap/runtime` | Initialization, startup gate, splash, host PostReady start, and disposal |
| `src/frontend` | Features, components, React Query, hooks, i18n, styles, UI utils and types |
| `src/backend/ai` | Pi Agent Host, non-conversation AI SDK generation, provider adapters, and MCP runtime |
| `src/backend/data` | Backend cache, preferences, SQLite, schemas, seeders, fixtures, and persistence services |
| `src/backend/services` | Workflow module factories, device adapters, external clients, avatars, and web search |
| `src/shared/contracts` | Workflow-only `Backend` modules, runtime projections, sessions, events, and results |
| `src/shared/data` | Entities, endpoint DTOs, `ApiClient`, preferences, `PreferenceClient`, cache schemas, and data errors (`@/shared/data`) |
| `src/shared/core` / `src/shared/utils` | Cross-layer foundations and mobile-native pure utilities |
| `src/types` | Truly global or generated declarations only |
| `packages/universal` | [Contracts and helpers](./universal-package.md) still used by `packages/ai-runtime` |

Only `bootstrap` may import both frontend and backend. Frontend consumes the interfaces below.
Oxlint restricts direct access to backend implementations, database and model SDKs, and HTTP
transports. See [Automated dependency boundaries](./code-organization.md#automated-dependency-boundaries).

Inside backend, static imports flow from `ai` to `services` or `data`, and from `services` to `data`;
`data` imports neither general services nor AI. A workflow module or runtime that needs AI receives
a narrow dependency interface, and bootstrap supplies the concrete implementation.

`app` imports only bootstrap, frontend, and shared modules. Backend does not import React UI, Expo
Router, TanStack Query, translations, or toast implementations. Shared modules do not import upper
layers. The layout follows Cherry Desktop vocabulary where responsibilities match. Mobile adapts
its lifecycle framework and service container to replaceable hosts and `Gate` / `PostReady` phases;
Electron's process topology and readiness phases do not apply.

Direct Cherry Desktop counterparts retain their `Service` names and public methods. Mobile-only
workflow and lifecycle code is named by ownership as `Module`, `Runtime`, `Session`, `Client`,
`Adapter`, or `Manager`; statefulness alone does not imply `Service`.

## Frontend Interfaces

- Resource CRUD and pagination use typed React Query hooks backed by `ApiClient` from
  `@/shared/data/api`. Request callbacks, retained resource consumers, and custom Query windows may
  use `useApiClient` from `@/frontend/data`; their owners handle cancellation, cache keys, and refresh
  participation as described in [Frontend Data](../../src/frontend/data/README.md).
- Preference reads, writes, and subscriptions use `PreferenceClient` from
  `@/shared/data/preference`.
- Multi-step workflows, app-owned runtime projections, and caller-owned sessions use
  `useBackendModule(key)` and the workflow-only `Backend` from `@/shared/contracts`.

`DataApiService` dispatches resource calls directly to backend handlers in-process. Workflow events
and results describe what happened; frontend owners perform navigation, cache invalidation,
translation, and user feedback. Concrete backend classes never enter frontend state, and there is no
compatibility adapter or generic frontend selector for persistence services.

## Request Routing

Status: as-built.

Mobile has no local HTTP gateway. For a page, start with the user action and import hooks from
[`@/frontend/data`](../../src/frontend/data/index.ts). Inside a workflow, choose the owner
that knows when the operation succeeded and whether repeating it is safe.
[Bootstrap](../../src/bootstrap/composition/README.md) wires these dependencies.

| Task | Start here | What decides the result |
| --- | --- | --- |
| Read or change a saved resource | [Data API](./data/README.md) via `useQuery`, `useInfiniteQuery` or `useMutation` | Backend handlers read and commit local records. Frontend queries cache the projection. |
| Change a setting | [`usePreference` or `useMultiplePreferences`](../../src/frontend/data/hooks/usePreference.ts) | [PreferenceService](../../src/backend/data/PreferenceService.ts) persists changes and notifies subscribers, including rollback on failed optimistic writes. |
| Coordinate a user action across services | `useBackendModule(key)` with a [workflow key](../../src/shared/contracts/backend.ts) | The [owning module](../../src/shared/contracts/README.md) validates current state and returns a result, event or session. |
| Call a remote API or integrate a fetch-based SDK | [HTTP transport](../../src/backend/services/http/README.md) | The service owns destination, authorization, response validation and retry. Use `createHttpClient` or `createFetchBridge` for finite responses. |
| Transfer a file with progress | [Native download](../../src/backend/services/download/README.md) | The transfer owner handles cancellation and integrity checks before publishing the file. |
| Send a local chat turn or run tools | [Agent Host](./agent/README.md) | Cherry persists the transcript. Pi handles unfinished execution. Leaving the page releases observation. |
| Generate text once, check a model, discover models or generate images | [AI entry points](../../src/backend/ai/README.md#choose-an-entry-point) | The caller selects the capability. The bound executor resolves the connection and credentials needed for the request. |
| Continue work across page changes | [JobRuntime](./job-runtime.md) | The SQLite job ledger tracks execution. The handler decides recovery. The domain record holds the product result. |
| Pair a desktop, sync configuration or open remote chat | [Remote access](./remote-access/README.md) | The desktop owns its conversations. The connection manager shares authenticated sessions after pairing. |
| Show local, desktop or Team conversations together | [Conversation sources](../../src/frontend/appShell/conversation/README.md) | Each source retains its own commands and persistence. The shared projection supplies display values and available actions. |

For example, [pulling models](../../src/backend/services/models/createModelsModule.ts) produces
a preview. A registry update can arrive while it is visible. On confirmation, `reconcile` resolves
defaults again before writing and the [frontend](../../src/frontend/data/providers/useProviderModelPull.ts)
refreshes affected queries. A transport retry cannot perform that reconciliation.

For a new integration, follow [Extending Cherry Mobile](../guides/extending.md#add-an-external-request).

## Topic Documents

- [Data Layer](./data/README.md): Data API, preferences, workflow contracts, SQLite services, schemas, and seeding.
- [Universal Package](./universal-package.md): `@cherrystudio/universal` consumers, ownership and imports.
- [Storage Engine](./data/storage-engine.md): current SQLite constraints and migration criteria.
- [Runtime Ownership](./runtime-ownership.md): app bootstrap, runtimes, sessions, cleanup, and startup gates.
- [Lifecycle](./lifecycle/README.md): implemented service container, hosts, phases, and resource-scope coordination.
- [Remote Conversation Ownership](./remote-access/service-ownership.md): current frontend/backend
  dependencies, desktop transport ownership, active consumers and migration gaps.
- [Job Runtime](./job-runtime.md): durable enqueue, dispatch, cancellation, recovery, and painting generation.
- [AI Provider Integration](./ai/provider-integration.md): provider/model records and AI adapters.
- [Agent Architecture](./agent/README.md): Pi-only conversation Runtime, Agent Protocol, tools,
  controlled resources, Skills, and persistence.
- [Chat Streaming And Rendering](./chat/streaming-and-rendering.md): Agent Protocol observation,
  transcript windows, live projection, and rendering.
- [Web Search](./web-search.md): external providers versus provider-native web search.
- [Navigation And Insets](./navigation-and-insets.md): Expo Router, tabs, stacks, sheets, and insets.
- [UI Components](./ui-components.md): shared controls and feature-local UI.
- [System Integration Design](./system-integration-design.md): system sharing, composer handoff,
  and native-extension boundaries.
- [Domestic Android Store Updates](../guides/domestic-store-updates.md): query sources, store actions
  and integration status for the domestic Android channel.
- [Extending Cherry Mobile](../guides/extending.md): how to extend data, workflows, backend behavior, and UI.

## Current Baseline

- `AppBootstrapProvider` owns one `AppBootstrapRuntime`; its context exposes startup status only.
- `DataApiProvider` supplies `ApiClient` to endpoint hooks and the public `useApiClient` entry.
  Ordinary resource callers use `useQuery`/`useMutation`/`useInfiniteQuery`; direct provider imports
  remain private to injection, data internals, and client-injecting tests.
- `PreferenceProvider` supplies the separate `PreferenceClient` only to preference hooks.
- `BackendProvider` holds the workflow-only `Backend` and exposes `useBackendModule(key)`.
- `frontend/data` owns these providers, `QueryProvider`, endpoint query keys, data/preference/cache
  hooks, and the frontend `CacheService`.
- `backend/data` owns an independent backend `CacheService` used by the private service graph.
- `shared/data` owns frontend/backend data vocabulary; database rows remain under `backend/data`.
- Agent chat uses one app-owned `MobileAgentHost`; the route provider observes Session state through
  `Backend.agent` and combines it with Data API transcript reads.
- Pi is the only local Agent Runtime. Conversation turns use the durable Host/Harness path.
  Translation and naming use `RuntimeTextGenerator`. Chat checks open isolated probe sessions.
  [Provider Integration](./ai/provider-integration.md) describes account-aware model discovery
  and the separate image generation path.
- The Agent Host resolves immutable per-turn `RuntimeTool` snapshots from persisted bindings and
  live application capability adapters. [Agent Tools And Controlled Resources](./agent/agent-tools-and-resources.md)
  owns the current capability inventory and permission rules.
- Painting generation is enqueued into the app-owned `JobRuntime`; the durable ledger outlives the
  initiating route and remains observable through the Jobs Data API.
- App shutdown closes Agent Runtime sessions and awaits tracked Agent turns before disposing lower
  infrastructure.
- Navigation, translation, toast, and React Query invalidation stay in frontend owners.
- Bottom sheets own their card shape and safe-area spacing; context menus use Expo UI directly.

Simple persistence classes sit behind Data API handlers. A workflow contract is introduced only
when it hides meaningful orchestration, lifetime, platform, or third-party complexity.
