# App Bootstrap

`src/bootstrap` is the application's composition root and startup owner. It is the only source
layer allowed to know both concrete backend implementations and frontend providers. It creates one
in-process runtime, makes that runtime ready before opening the app gate, and releases app-lifetime
resources when the root provider unmounts.

Mobile now runs Desktop's lifecycle framework — container, dependency graph, and phases — from
`src/backend/core`. What it does not copy is the Electron process model: two phases (`Gate`,
`PostReady`) instead of Desktop's three, and an `ApplicationHost` that can be replaced in place so
Fast Refresh and service tests get a fresh generation. See
[docs/references/lifecycle/](../../docs/references/lifecycle/).

This directory is what remains outside that framework: the composition root.

| Mobile | Desktop responsibility |
| --- | --- |
| `preboot` | `main/core/preboot`: mandatory global setup before composition |
| `composition` | the workflow surface assembled over host-resolved services |
| `runtime` | application bootstrap/shutdown plus the renderer startup gate |

## Layout

```text
bootstrap/
├── preboot/       # ordered global runtime patches
├── composition/   # concrete backend graph and workflow wiring
├── runtime/       # initialize, ready gate, post-ready work, and dispose
└── index.ts       # public React bootstrap interface
```

The root stays intentionally small. New files belong in one of the three ownership modules; do not
restore flat `create*`, provider, runtime-task, or polyfill files beside `index.ts`.

## Startup Sequence

Before importing Expo Router, `index.ts` selects the installation's active profile and clears
caches owned by a different profile. If selection fails, only the startup failure root is
registered. It uses the device language and offers a manual reload. It cannot open a database,
sign out, upload a diagnostic bundle, or assume the local profile. Reloading repeats selection
and any unfinished cleanup before the router and profile-owned stores can load.

1. `src/app/_layout.tsx` imports each required `preboot` module for side effects.
2. `AppBootstrapProvider` creates one stable `AppBootstrapRuntime`, which constructs an
   `ApplicationHost` and assembles stable workflow, data, and preference ports. Services that
   need startup configuration are resolved up front. Other workflow services resolve on first
   use or when the host starts their lifecycle phase.
3. `initialize()` installs the host, running the `Gate` phase — cache, SQLite, preferences — ordered
   by the dependency graph, not by the order written here.
4. Once preferences are cached, i18n, initial Agent, and boot theme initialize.
5. `AppBootstrapGate` opens after required startup work succeeds.
6. Bootstrap configures the remaining lifecycle bindings and runs the best-effort `PostReady`
   phase. On iOS, the Live Activity presenter loads its widget when it first presents an activity
   or retires an orphan from a previous process.
7. Provider unmount starts one idempotent asynchronous shutdown. Bootstrap drains its workflows
   and any enterprise sync it configured. The host then tears down its services in reverse
   dependency order, so the chat and job runtimes drain before the database they write through.

## Ownership Rules

- `preboot` owns only mandatory global setup that must run before the runtime is composed.
- `composition` connects host-resolved services into the workflow surface; it does not start
  resources or implement product behavior. A collaborator that owns a resource or needs ordered
  teardown belongs in the container, not here.
- `runtime` owns host construction and installation, the initial-render gate, status, post-ready
  work, and app-lifetime disposal.
- Backend business behavior stays in `src/backend`; frontend navigation, cache updates, translation,
  and user feedback stay in `src/frontend`.
- Resource and workflow interfaces exposed to frontend remain in `src/shared/data` and
  `src/shared/contracts`.
- Do not introduce IPC or compatibility adapters. The ban this line used to place on service
  locators and lifecycle phase registries was lifted: both now exist deliberately, in
  `src/backend/core`, for the reasons the lifecycle docs record.
- Frontend must not call `application.get()`. It reaches the backend through the three providers
  this directory installs, the mobile equivalent of Desktop's renderer/IPC boundary.

`index.ts` exports only the root React integration. Internal composition and runtime functions are
imported from their concrete paths so their ownership remains visible.
