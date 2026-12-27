# Data Layer

This reference defines local data ownership across the in-process frontend/backend boundary. Terms
follow [Domain Language](../domain-language.md).

## Runtime Paths

Resource data follows the same public vocabulary as Cherry Desktop:

`frontend owner -> useQuery/useMutation/useInfiniteQuery -> ApiClient -> DataApiService -> endpoint handler -> backend implementation`

Preferences remain a separate channel:

`usePreference/useMultiplePreferences -> PreferenceClient -> PreferenceService -> SQLite`

Multi-step workflows, app-owned runtime projections, and caller-owned sessions use a narrower path:

`frontend owner -> useBackendModule() -> XxxModule contract -> backend runtime/module/session`

The composition path is:

`AppBootstrapProvider -> createAppBootstrapRuntime() -> BackendServices + createBackend() + DataApiService`

`BackendServices` is a private bootstrap implementation graph. It is not placed in React context and
is not importable by frontend code. Bootstrap injects one stable `Backend`, `ApiClient`, and
`PreferenceClient` into separate frontend providers.

## Frontend Data

`src/frontend/data` follows the Cherry Desktop renderer-data vocabulary while remaining mobile-owned.
It contains:

- `DataApiProvider` and typed endpoint hooks: `useQuery`, `useMutation`, and `useInfiniteQuery`.
- `PreferenceProvider`, `usePreference`, and `useMultiplePreferences`.
- `BackendProvider` and `useBackendModule(key)` for workflows only.
- `QueryProvider` and endpoint-specific files under the `queryKeys` registry.
- The frontend `CacheService.ts` and cache hooks; its MMKV adapter is private to the service, while
  pure cache schemas live in `@/shared/data/cache`.

Feature and cross-feature hooks own resource-specific queries and call endpoint paths through the
typed Data API hooks. `frontend/data/queryKeys` supplies one cache-key file per endpoint family
without becoming a second service catalog. There is no generic module selector that exposes a
concrete service graph. Frontend tests inject an `ApiClient`, `PreferenceClient`, or workflow
`Backend` fake through the corresponding real provider.

## Shared Data

`src/shared/data` (`@/shared/data`) contains values both sides may know. It is mobile-owned and
independent of Cherry Desktop — schemas, fields, and routes exist only while mobile code reads
them. The entity types that `packages/ai-runtime` still imports remain temporarily under
[`@cherrystudio/universal/data/types/*`](../../../packages/universal/src/data/README.md).

- `api`: endpoint DTO schemas, pagination shapes, data errors, and `ApiClient`.
- `preference`: preference keys, value schemas, defaults, pure helpers, and `PreferenceClient`.
- `types`: entities and value types such as Agent, Agent Session, Provider, Model, Painting, and
  presentation message parts.
- `presets`: shared catalog data.
- `cache`: cache schemas, shared cache types, and pure template/equality helpers.

Database tables, Drizzle row types, and migrations are not shared contracts. They remain under
`src/backend/data/db`; managed-file persistence lives with the backend data services, while the
frontend and backend cache adapters stay with their respective data owners.

## Backend Data

`src/backend/data` is the mobile counterpart of Cherry Desktop's `src/main/data`:

- [`CacheService`](../../../src/backend/data/cache/index.ts) owns backend memory and disposable persisted cache state.
- [`PreferenceService`](../../../src/backend/data/preference/index.ts) owns cached access to SQLite-backed preferences.
- `db` owns the connection, schemas, migrations, custom SQL, and seeders.
- `services` owns entity persistence and data-specific transformations.
- `fixtures` owns development data consumed by seeders and tests.

The backend `CacheService` corresponds to Desktop Main's cache, while
`src/frontend/data/CacheService.ts` corresponds to Desktop renderer data. The backend keeps the
Main-owned memory and persist semantics and currently stores ProviderService's API-key rotation
cursor. It omits Electron-only IPC, shared-window relay, and BrowserWindow synchronization. The
backend persist tier uses its own `cherry-backend-cache-persist` MMKV store and is not readable
through the frontend cache API.

Both caches use schemas and pure cache helpers from `@/shared/data/cache`, but their concrete
classes, adapters, values, subscriptions, and lifecycles remain independent. Domain-specific
caches, such as MCP tool snapshots, may remain private to the owning backend module when a generic
cache would weaken that module's invariants.

## Data API And Workflow Contracts

`src/backend/data/api/handlers` maps endpoint families from `@/shared/data/api` to persistence or
workflow implementations. `DataApiService` performs typed in-process route dispatch and satisfies
`ApiClient`; it adds no IPC, HTTP, or serialization.

File entry reads remain SQL-only Data API operations. Managed-file import, Expo URI resolution, and
user-triggered deletion use the mobile `FileModule` through `BackendProvider`, which is the platform
adaptation of Cherry Desktop's filesystem-backed File IPC boundary. [File Model](file-model.md) has
the ownership and lifecycle rules those operations follow.

`src/shared/contracts/index.ts` aggregates workflow-only modules. Multi-step behavior belongs in
its owning backend domain, including:

- the app-owned Mobile Agent Host under `src/backend/ai`;
- painting node creation and durable job orchestration;
- provider/model pull, reconcile, health, and avatar workflows;
- MCP runtime coordination;
- permission policy and profile avatar workflows.

Workflow module factories and runtimes receive narrow coordinated dependencies instead of importing
the concrete graph. Bootstrap supplies production implementations. Platform adapters and external
clients may use their concrete SDK dependencies when those dependencies are part of the boundary.

Painting and Provider Data API handlers call the desktop-aligned `PaintingService` and
`ProviderService` directly; their workflow modules do not repeat CRUD. Model CRUD and the
`models:resolve` endpoint remain Data API concerns. Provider model reconciliation is exposed only
through `Backend.models.reconcile()`, which refreshes registry defaults before persistence. The MCP handlers and Agent tools use
`createMcpServerMutations` from the MCP service. Version checks stay in the database transaction.
After commit, the operation releases affected runtime connections and publishes changed resources.
OAuth owns token exchange and reuses the same change publisher.

## Database

`DbService` owns the Expo SQLite database `cherry.db` and Drizzle's Expo adapter. Startup:

- configures WAL, `synchronous=NORMAL`, and foreign keys;
- runs bundled migrations from `src/backend/data/db/migrations.ts`;
- runs idempotent custom FTS SQL from `src/backend/data/db/customSql.ts`;
- runs versioned seeders through `SeedRunner`.

Expo cannot read a migration directory at runtime, so SQL and the journal are bundled in
`migrations.ts`. Writes go through `DbService.withWriteTx()`, which serializes `BEGIN IMMEDIATE`
transactions on the long-lived connection. Use `withReadDb` for standalone Drizzle reads.
Inside a read or transaction, pass the supplied database to helpers. Re-entering the queue
can deadlock. See [Database Access](../../../src/backend/data/services/README.md#database-access).

See [Storage Engine](./storage-engine.md) for the current engine constraints and migration criteria.

## Schema And Message Persistence

The active schema includes app state/preferences, Agent and Agent Session data, provider/model,
MCP, plugin authorization, desktop connection, file, painting board, painting node, completed creation, job, and AI usage
tables. Agent Session messages are linear and use stable protocol message ids. The initial
migration creates the v0.1.0 baseline. Each later migration upgrades an existing database in
place. See [Database Migrations](../../../migrations/README.md) for the append-only history
shared by startup and backup restore.

Usage behavior was compared against Desktop commit `ea2f6bc3befd7a028c2e2b2a4310e5cceba1b676`
on 2026-09-07. AI usage keeps Desktop's 37-column `ai_usage_record` contract, including immutable pricing and
credential snapshots, per-currency cost, cache/reasoning counts, and optional provider metrics.
Each successful provider call is one `invocation`; tool loops and context compaction contribute
separate records. Input-token tiers select one rate set for the entire request using all-in input
(including cached tokens). Missing rates remain unpriced, and trusted provider-reported cost takes
precedence. The shared usage contract also represents `legacy-aggregate` records whose individual
provider boundaries are unknown; new Mobile calls write `invocation` records.

Provider model creation and editing expose `pricing.inputTokenTiers` alongside base and cache rates.
The editor preserves unknown prices and per-image/per-minute rates, and validates increasing tier
thresholds before saving. Neither bundled catalog currently supplies tiers; catalog tier ingestion
remains a separate follow-up feature.

New usage facts and their Agent message projections commit together. Message `stats` includes token
details, request/estimated/unpriced counts, costs grouped by currency, and measured provider
performance; the Session store owns runtime timing. Agent image tools carry the same source/message
attribution, so a message's `usage` and `stats` sum every record attributed to it, including image
calls its tools made, rather than the language-model calls alone.

Committed usage writes publish the `/ai-usage-records*` endpoint paths on the Data API change bus
(`src/backend/data/dataApiChanges.ts`); `DataApiService` exposes it as `subscribeChanges`, and
`DataApiProvider` coalesces invalidation for 300 ms so background execution refreshes mounted
statistics. The bus is shared: any persistence service may publish the paths its committed write
invalidated, and only published paths refresh. Usage writes for terminal Agent messages also publish
the affected `/agent-sessions/:sessionId/messages` paths. The Agent protocol still refreshes active
messages at finalization, after the Host's tracked Runtime usage writes settle. Independently
recorded tool calls can commit later, including after cancellation; post-commit transcript
invalidation exposes their updated projections. The chat client releases a terminal live copy once
the durable transcript has the same status and an equal or newer timestamp. Table shape and
existing list/stats/timeline query contracts remain unchanged. No Desktop compatibility baseline is
advanced by this selective port.

`ai_usage_record` grows by one row per provider call, including compaction and image calls,
and every row carries pricing and credential snapshots. There is no retention or rollup policy yet.
Follow-up product work must define the retention window and which historical totals remain
available before automatic deletion or aggregation is introduced.

`MobileAgentHost` persists Agent Session reservations and terminal messages through
`AgentSessionStore`; `/agent-sessions/:sessionId/messages` exposes newest-first cursor pagination to
the frontend. Its optional `ids` query resolves up to 200 messages within the requested Session in
the same order, without pagination; it cannot be combined with window or pagination options.
Live deltas are protocol events and do not write every token to SQLite.

## Service Graph

`createBackendServices()` exposes concrete backend classes such as `MobileAgentHost`, `CacheService`,
`PreferenceService`, `ProviderService`, `McpRuntimeService`, `WebSearchService`, and `AiService`.
The graph is private to bootstrap. `createBackend()` builds the
factory-shaped workflow modules and returns the workflow-only `Backend` plus the MCP mutation
coordinator needed by Data API handlers.
`createAppBootstrapRuntime()` wires those handlers into `DataApiService` and exposes
`PreferenceService` only through the `PreferenceClient` interface. The concrete graph and caches are
never exposed to frontend code.

Lifecycle-owned services are declared once in `src/backend/core/application/serviceRegistry/index.ts` and
instantiated per `ApplicationHost` generation; `MobileAgentHost` is among them, and
`createBackend()` exposes the instances rather than constructing them. See
[Lifecycle](../lifecycle/README.md).

There is no IPC handler layer or frontend DI container for these concrete classes. Mobile does have
an application singleton and a lifecycle service registry — they are backend-private, and frontend
code reaches this graph only through `Backend`, `ApiClient`, and `PreferenceClient`.

## Seeding And Compatibility

Seeders apply default preferences, a small recommended provider set on fresh installs, and the
managed CherryAI default model. Later catalog versions refresh only preset providers already present
in `user_provider`; they do not install the entire catalog into an existing database, including one
whose providers were all removed by the user. The complete trusted provider catalog remains
bundle-owned and is imported explicitly through `ProvidersModule`. Seeders do not create Agents,
Sessions, or chat messages; first-run Agent creation remains user-driven. Seeder versions are
journaled under `app_state` keys prefixed with `seed:`.

Enterprise profiles seed preferences only; their providers and models come from organization
synchronization. Keep this exception when adding seeders or import paths. See
[Enterprise Edition](../enterprise.md) for profile scope and managed-resource write rules.

Fresh-install recommendations and new-provider discovery share the same egress-region policy in
all distributions, including domestic-store builds. A detected `GLOBAL` region permits global
entries, including through an overseas VPN exit; detected `CN` selects domestic entries. An unknown
region uses the device region (`getLocales()[0]?.regionCode`) for these two catalog decisions:
CN selects domestic entries, other regions select global entries, and a missing region retains the
domestic default. The unknown result remains `null` in region detection. Existing saved providers
are preserved; mirror selection, Jina and voice retain their existing CN fallback.

`ProviderRegistryUpdaterService` activates the newest complete compatible saved model catalog.
When no saved snapshot is usable, model selection, editing and calls wait for a shared download of
`models.json` and `provider-models.json`; failed first downloads expose the existing retry action.
These model files are not bundled. Welcome, provider configuration and history remain accessible.
Downloaded metadata passes Mobile capability admission before activation. Startup refreshes an
absent or older-schema saved snapshot from v4 in the background. The detected network region selects
GitCode in CN or when unknown, and GitHub when `GLOBAL`, with fallback to the other source. GitCode
uses `api.gitcode.com/api/v5/repos/CherryHQ/cherry-studio/raw/{encoded-file-path}` with
`ref=x-files/provider-registry`; its preview raw host is not used for model metadata. A failed,
partial or incompatible update retains any compatible local catalog. Once a v4 snapshot is saved, opening a
provider's model list is the later refresh trigger; a successfully applied update refreshes mounted
projections and can show the existing success toast.

Complete, validated snapshots occupy two alternating files in persistent document storage. Writes
replace the inactive slot, preserving the active snapshot even when the filesystem's overwrite/move
is interrupted. Startup can fall back to the previous valid slot. Mounted model projections
refresh after activation. User-model overrides and custom records are never rewritten by catalog
updates; unset preset fields inherit the current snapshot.

`providers.json` remains bundled: the unsigned model channel cannot change provider API destinations,
authentication modes, or importable providers. Schema and minimum-reader compatibility checks remain
in place; newer readers can still use older compatible saved catalogs. Schema upgrades take priority
over workflow revisions, and restoration prefers a valid v4 snapshot over an older-schema slot.
Model metadata fixes and ordinary updates belong upstream, while Mobile owns interpretation and
provider connection support.

Mobile keeps shared entity and service semantics aligned with Cherry Desktop where practical, but it
does not share the physical SQLite file or Drizzle migration timeline.

## Startup Gate

`AppBootstrapGate` waits for backend cache initialization, database initialization and seeding,
preference initialization, boot theme, and i18n only. The root route keeps the
native splash visible until initialization settles.
The bootstrap runtime's `runPostReadyTasks()` starts the host PostReady phase after the gate opens;
Agent reconciliation, MCP initialization, jobs, and other host-owned work remain off first paint.
