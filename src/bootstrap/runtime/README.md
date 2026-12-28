# App Bootstrap Runtime

Runtime owns the app-lifetime instance assembled at startup and the React gate that controls when
feature UI may render.

## Current Modules

| File | Responsibility |
| --- | --- |
| [`index.ts`](./index.ts) | Creates the stable `Backend`, `ApiClient`, and `PreferenceClient`; defines initialize and dispose ordering |
| `initializeAppRuntime.ts` | Applies cached boot preferences, initializes i18n, and seeds localized first-run data |
| `diagnosticRecording.ts` | App-entry process logger and JavaScript exception observers, independent of host or database readiness |
| [`../components/AppBootstrapProvider/index.tsx`](../components/AppBootstrapProvider/index.tsx) | Owns one runtime per startup attempt, injects its interfaces, tracks startup status, triggers `AppBootstrapPostReady` after splash dismissal when deferred, and disposes it |
| [`../components/AppBootstrapGate/index.tsx`](../components/AppBootstrapGate/index.tsx) | Renders nothing while loading and a retryable failure screen after initialization fails |

## Startup Contract

Required initialization runs in this order:

1. initialize backend cache;
2. initialize SQLite, including migrations;
3. initialize cached preferences;
4. initialize i18n and seed localized first-run data;
5. apply the boot theme and font-size preferences;
6. set status to `ready` and open the gate.

Only work required for a correct first render may block the gate. The runtime's
`runPostReadyTasks()` method delegates to the host's fire-and-forget PostReady phase. Route data,
provider catalogs, transcript history, diagnostics, and other feature work stay outside the
critical path unless a separate startup decision proves otherwise.

The process log sink is installed before router imports to capture startup failure. It holds no
open file handles or timers and survives application-host replacement. Source collection, ZIP
creation, and upload still run only on an explicit feedback submission.

## Ownership Rules

- The provider context exposes only `loading`, `ready`, or `error`; concrete backend objects remain
  behind `BackendProvider`, `DataApiProvider`, and `PreferenceProvider`.
- Runtime may coordinate frontend and backend startup, but it must not implement feature behavior.
- Navigation, toast, translation decisions, and React Query invalidation remain frontend-owned.
- Every app-lifetime resource added here must identify its initialization order and disposal point.
- Disposal is idempotent and asynchronous. Host dependency order first drains Agent turns and jobs,
  then closes MCP, web search, cache, and SQLite infrastructure.
- Runtime must not import app route modules or trigger preboot side effects.
- Mobile uses `Gate` and `PostReady` lifecycle phases around its first-render boundary; Electron
  readiness phases do not apply.
