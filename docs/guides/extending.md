# Extending Cherry Mobile

This is a placement guide for extending the in-process frontend/backend architecture. Prefer an
existing deep module over a new registry or pass-through wrapper. Read
[Code Organization](../references/code-organization.md), the
[Architecture Overview](../references/architecture-overview.md), and
[Data Layer](../references/data/README.md) before introducing a new cross-layer interface.

## Add A Resource Endpoint

1. Put entities and DTO schemas in `src/shared/data` (`@/shared/data`) when both sides need them;
   the data layer is mobile-owned, so add only what mobile code reads.
2. Define the endpoint under `src/shared/data/api/schemas` and add it to [`schemas/index.ts`](../../src/shared/data/api/schemas/index.ts).
3. Implement simple persistence directly in `src/backend/data/services`.
4. Add an endpoint-family handler under `src/backend/data/api/handlers` and register it in
   [`registry/index.ts`](../../src/backend/data/api/registry/index.ts).
5. Call it from the owning frontend hook or page through `useQuery`, `useMutation`, or
   `useInfiniteQuery`.
6. Add its key factory under `src/frontend/data/queryKeys` when frontend invalidation or direct
   cache access needs one.

Frontend tests inject an `ApiClient` fake through `DataApiProvider`. Handler and persistence tests
exercise observable endpoint and storage behavior independently.

For resources an organization can own, enforce [Enterprise Edition](../references/enterprise.md)
rules at the final persistence operation, including authorization, import, batch and tool-driven
writes. Read ownership inside the write transaction; hiding a page action is not a write guard.
Cover local data, user-created enterprise resources and organization-managed resources in the
owning service's regressions.

## Add A Workflow Capability

1. Define or extend a narrow `XxxModule` interface in `src/shared/contracts` only when the behavior
   coordinates multiple steps, projects a backend-owned runtime, owns a caller-scoped session, or
   cannot be expressed as an ordinary resource endpoint.
2. Implement it under `src/backend/services` and keep concrete AI/data/platform dependencies behind
   constructor interfaces.
3. Compose the production implementation in `src/bootstrap/composition/workflows/index.ts`.
4. Call it through `useBackendModule(key)` from the owning frontend page.

Frontend tests inject a workflow fake through `BackendProvider`. Backend tests exercise the same
workflow interface and observable results.

## Add Persistent Data

- Add Drizzle schemas under `src/backend/data/db/schemas` and register them in its barrel.
- Run `pnpm db:generate` to append a migration under `migrations/sqlite-drizzle`. Register its SQL
  in `src/backend/data/db/migrations.ts`. Preserve released entries so installed databases and
  older backups can upgrade. See [Database Migrations](../../migrations/README.md).
- Follow [Database Access](../../src/backend/data/services/README.md#database-access) for reads.
  Keep related queries together and release the read before network work or writes.
- Keep Drizzle row types backend-only; expose entities/DTOs from `@/shared/data`.
- Expose frontend access through a Data API endpoint, not a new `Backend` module.
- Keep resource-specific composition in the owning frontend hook or page, not in shared or
  backend code.
- Resolve profile-owned files through `storagePaths` and name profile-owned key-value stores and
  credentials with `profileScopedName`. Installation-wide state needs an explicit owner and reason.
  Backup restore must invalidate device authorization references so another profile cannot inherit
  their credentials. See [Enterprise Edition](../references/enterprise.md#data-profiles).

Define new Agent message parts in [uiParts.ts](../../src/shared/data/types/uiParts/index.ts).
[MessagePartRenderer.tsx](../../src/frontend/components/Message/parts/MessagePartRenderer/index.tsx)
selects the renderer. Adding a JSON part needs no table migration. Agent Session search indexes
only searchable text parts.

## Add An External Request

1. Find the [owner of the user action](../references/architecture-overview.md#request-routing).
   Extend its backend client. A new route at the same service can reuse that client when its
   credentials and defaults apply. Keep separate origins or authentication policies on separate
   clients. The [public HTTP entry](../../src/backend/services/http/index.ts) is `@/backend/services/http`.
2. For finite JSON, text or bytes, use `createHttpClient`. Pass a relative path, forward the
   caller's signal and validate the response in the domain. See the
   [web search adapter](../../src/backend/services/webSearch/transport.ts) for an SDK that
   interprets every HTTP status and redacts the request path.
3. If an SDK requires a fetch function for GET/POST text, use `createFetchBridge`. Supply the
   destination check, response bound and unsupported-method error. See
   [region resolution](../../src/backend/services/region/configServiceResolve.ts).
   For live events or native transfer progress, use the matching
   [response owner](../../src/backend/services/http/README.md#native-response-owners).
4. Keep retries with the owner that knows whether the operation took effect. For example,
   [painting recovery](../references/job-runtime.md#production-handler-paintinggenerate)
   leaves an interrupted receipt for explicit retry because the provider might already have
   charged for generation. Persist confirmed results before publishing changes.

## Add AI Or Backend Service Behavior

Choose the [AI entry point](../../src/backend/ai/README.md) first. Declare only the operations
the workflow needs and inject them in [createBackend](../../src/bootstrap/composition/workflows/index.ts).
For example, [translation](../../src/backend/services/translation/index.ts)
selects the model from preferences and receives a text generator. Pi resolves its credentials.
For a new Provider, follow the [compatibility rules](../references/ai/provider-serving-boundaries.md#compatibility-rules).

Pi conversation adaptation and AI SDK provider/service adapters live under `src/backend/ai`. Device
and third-party capabilities live in their owning domain under `src/backend/services`, such as
`permissions`, `models`, and `webSearch`.
Portable provider/runtime rules belong in `packages/ai-runtime`. Place pure helpers shared by
the app's frontend and backend in `src/shared/utils`. The [universal package](../references/universal-package.md)
is frozen. Reuse its existing model and URL helpers where applicable.

Keep a direct Cherry Desktop service counterpart's `Service` name and public methods. Name
mobile-only owners by role: `Module`, `Runtime`, `Session`, `Client`, `Adapter`, or `Manager`; never
add an `Impl` suffix or a forwarding `Service` wrapper. See
[Runtime Ownership](../references/runtime-ownership.md#role-names).

New Agent tools require an application-owned JSON-Schema contract, approval and permission policy,
capability adapter, and Pi `RuntimeTool` projection. Add shared tools to the system capability
catalog; use an Agent-owned binding only for MCP configuration. Follow
[Agent Tools And Controlled Resources](../references/agent/agent-tools-and-resources.md); do not
expose AI SDK `ToolSet` as the Agent Host contract or restore the retired Chat `ToolResolver`.
Provider-native plugins remain provider adapter concerns.

The external web-search stack is a workflow precedent: desktop-aligned provider drivers and
`WebSearchService` under `backend/services`, a narrow `WebSearchModule` for provider checks,
frontend settings, and thin Expo Router routes. Agent turns expose `web_search` and `web_fetch` as
temporary system capabilities selected by the composer for one submission.

### Add A Job Handler

1. Register the payload through `JobRegistry` declaration merging.
2. Implement the typed handler in its owning backend domain.
3. Declare its execution class, recovery policy, idempotency rule, timeout, cancellation behavior,
   and resource scopes.
4. Add it to `JobHandlerRegistry`; a payload declaration alone does not register execution.
5. Use `enqueueTx()` when business intent and work must commit atomically.
6. Expose observation through the Jobs Data API and keep navigation, cache invalidation,
   translation, and user feedback in the frontend owner.

Until resource-scope cancellation intent is persisted, do not register a scoped handler with
`recovery: 'retry'`: a process restart could otherwise revive work cancelled for a deleted resource.
See [Job Runtime](../references/job-runtime.md).

## Change A Resource Or Async Write Owner

Before changing file identity, trash, workspace binding or parent resources, trace admission,
execution, cancellation, deletion and restart recovery together. State which identity is persisted
and which availability/permission checks stay live. Update the
[ownership matrix](../references/runtime-ownership.md#admission-identity-and-live-resources) and
cover the affected transition at its owner; import layering alone does not prove this contract.
Parent deletion fences the parent before draining, and registrations last through actual settlement.

For work that can commit after its initiating UI action returns, identify the lifetime signal,
transaction guard and settlement promise. Integrate persistent work with the explicit backup owner
list in `createAppBootstrapRuntime`, check `StorageMutationGate` before admission, and drain accepted
writes before their dependencies stop. Disposable staging or read-only inspection need not block
backup. See [Async Storage Admission And Teardown](../references/runtime-ownership.md#async-storage-admission-and-teardown).
Publish affected file IDs/resource paths once after commit through the Data API bus; do not add a
second event protocol or invalidate unrelated Session queries.

## Add UI

- Route files stay thin under `src/app` and import the exact page boundary.
- Route-bound UI belongs in the matching tree under `src/frontend/features/<name>`.
- Cross-page React modules belong in `src/frontend/components` or `src/frontend/hooks` only after
  a second independent owner appears.
- Shared query infrastructure and key factories belong in `src/frontend/data`; resource-specific
  query behavior stays with its frontend owner.
- A page that owns a backend session, or subscribes to an app-owned runtime, keeps navigation,
  toast, and query invalidation in its frontend provider or hook. Unsubscribing from a runtime is not
  the same as disposing it.

## When To Revisit The Architecture

- A real process or network transport is introduced.
- A capability requires a common package shared with Cherry Desktop.
- Explicit tool/plugin assembly grows enough to justify a registry.
