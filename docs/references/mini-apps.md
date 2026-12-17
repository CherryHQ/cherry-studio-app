# Mini Apps

> Status: implemented in source on branch `feat/m1-mini-apps` (base `cce5bf99ec`); typecheck, Jest test execution, native builds, and simulator/device visual acceptance were intentionally skipped under this task's static-only authorization and remain pending verification.

Mini Apps (**我的小应用**) turn AI-generated standalone HTML pages (produced via Cherry HTML / `write_file`) into persistent, offline-first personal tools inside Cherry Studio Mobile. Each saved Mini App owns isolated structured storage, bounded version snapshots, reversible mutation history, portable `.cherryapp` export/import, and optional Agent read/write integration from chat.

## Scope And Explicit Non-Goals

- **In scope:**
  - Save any complete managed `text/html` file as a persistent Mini App (name, description, icon, badge tone, optional More Hub pin, or save as a new version of an existing Mini App) from `/files/[fileEntryId]` and Library file actions.
  - Pure TypeScript domain module `src/shared/miniApps` (zero React, React Native, Expo, backend, frontend, or Node-only imports; guarded in [oxlint.config.mts](../../oxlint.config.mts)).
  - Durable per-app filesystem persistence under `<documents>/mini-apps/<appId>/` via `FileMiniAppStore` (`src/backend/services/miniApps`, exposed on `Backend['miniApps']`) with **zero `cherry.db` SQLite schema or migration changes**.
  - Built-in Agent tools (`miniapp_list`, `miniapp_query`, `miniapp_mutate`, `miniapp_undo`) with native CherryUI one-tap undo receipts in chat.
  - Full-screen sandboxed Mini App runner (`/mini-apps/[appId]`) with minimal header (Back, Edit with AI, and `···` overflow menu housing History & Undo, View Source, Edit Details, Pin/Unpin, Export, Reload, and Delete) and More Hub integration (`/mini-apps` module + pinned Mini App direct-launch tiles on More Hub).
- **Explicit non-goals:**
  - **No inline HTML sandbox rendering inside chat bubbles.** Existing `GenerativeUI` and chat transcript rendering remain untouched; chat surfaces only native CherryUI `TaskCard.Result` mutation receipts for `miniapp_mutate`.
  - **No edits to `packages/universal`.** The frozen universal inventory stays unchanged.
  - **No remote cloud hosting, external store, or outbound network access for Mini Apps.** Mini Apps execute strictly offline inside their sandboxed WebView.

## Architecture And Package Boundary

```text
src/shared/miniApps (pure TS, zero RN/Expo/backend/frontend)
  ├── types.ts            Core domain types, icon/tone vocabularies, size/retention limits
  ├── validation.ts       Input validation, prototype-key guards, HTML title extractor, FNV-1a hash
  ├── versioning.ts       10-version snapshot retention & rollback planner (preserves user data)
  ├── storageProtocol.ts  Isolated per-appId KV + table query/mutation engine & undo log controller
  ├── codec.ts            .cherryapp v1 portable JSON archive encoder/decoder with checksum
  └── bridge.ts           Offline CSP, network lockdown, window.cherryApp injector & RPC framing
          ▲
          │ imported by
          ├── src/shared/contracts/miniApps.ts         App-wide Backend['miniApps'] & tool receipt contracts
          ├── src/backend/services/miniApps/           FileMiniAppStore (<documents>/mini-apps/) + createMiniAppsModule + pub/sub
          ├── src/backend/ai/agent/tools/miniAppTools.ts Built-in Agent tools (list/query/mutate/undo)
          └── src/frontend/
                ├── components/MiniAppBadge/           Shared icon badge & SaveMiniAppSheet
                ├── hooks/miniApps/                    React Query hooks + WebView bridge controller
                ├── features/miniApps/                 MiniAppsHubScreen, MiniAppRunnerScreen, History/Edit sheets
                ├── features/files/ & library/         Save-as-Mini-App triggers on complete HTML files
                ├── features/more/ & navigationShell/  Mini Apps hub tile + pinned Mini App direct-launch tiles
                └── components/Message/parts/tools/    MiniAppMutationToolPart (native one-tap undo receipt)
```

### Dependency Rules

- `src/shared/miniApps/**` is pure TypeScript with zero imports from `react`, `react-native`, `expo`, `@expo/*`, `@/backend/*`, `@/frontend/*`, `@/app/*`, or `@/bootstrap/*` (enforced in [oxlint.config.mts](../../oxlint.config.mts)). Root `package.json`, `tsconfig.json`, `jest.config.js`, and `packages/universal` remain untouched.
- `src/frontend/**` accesses Mini Apps exclusively through `useBackendModule('miniApps')` wrapped by hooks in `src/frontend/hooks/miniApps/` — never touching Mini App storage files or backend services directly.
- Independent feature page trees (`files`, `library`, `more`, `miniApps`) never import each other; shared UI (`MiniAppBadge`, `SaveMiniAppSheet`) lives in `src/frontend/components/MiniAppBadge`.
- All `useEffect` subscriptions and WebView message bridge wiring live inside `src/frontend/hooks/miniApps/`, keeping `src/frontend/features/miniApps/**` free of raw effects and timers per `cherry-page/no-use-effect`.
- All UI controls use CherryUI primitives (`WebSurface`, `Button`, `Section`, `BottomSheet`, `SheetContent`, `IconPickerBottomSheet`, `ShortcutGrid`, `TaskCard`, `Tabs`, `Chip`, `Badge`, `Typography`, `Glyph`, `ContentState`, `Dialog`) and semantic design tokens with zero hardcoded colors.

## Public Contracts

### 1. Injected `window.cherryApp` WebView Bridge

Injected before authored HTML scripts execute inside the sandboxed runner (`createMiniAppHtml` in [bridge.ts](../../src/shared/miniApps/bridge.ts)). The object is deeply frozen (`Object.freeze`) and holds the session `nonce` privately inside its closure so user scripts cannot forge raw host messages.

| Surface | Signature | Semantics |
| --- | --- | --- |
| `window.cherryApp.version` | `'1.0'` | Bridge protocol version |
| `window.cherryApp.app` | `{ id, name, version }` | Immutable active Mini App metadata |
| `window.cherryApp.theme` | `{ colorScheme: 'light' \| 'dark', tokens: MiniAppThemeColorTokens }` | Live Cherry semantic tokens; also written to `:root` as `--cherry-*` CSS custom properties and `data-cherry-theme` |
| `window.cherryApp.onThemeChange(cb)` | `(cb: (theme) => void) => () => void` | Fires live when app light/dark theme changes |
| `window.cherryApp.onDataChange(cb)` | `(cb: (event) => void) => () => void` | Fires when chat Agent or host mutates/undoes this app's data |
| `window.cherryApp.kv.get(key)` | `Promise<JsonValue \| null>` | Reads one isolated KV value for this `appId` |
| `window.cherryApp.kv.set(key, value)` | `Promise<{ mutationId: string }>` | Sets one KV value and appends an undo log entry |
| `window.cherryApp.kv.delete(key)` | `Promise<{ mutationId: string \| null }>` | Deletes one KV key (returns `null` if absent) and logs undo inverse |
| `window.cherryApp.kv.list(prefix?)` | `Promise<MiniAppKvEntry[]>` | Lists KV entries for this `appId`, optionally filtered by prefix |
| `window.cherryApp.tables.listTables()` | `Promise<string[]>` | Lists table names currently storing rows for this `appId` |
| `window.cherryApp.tables.list(table, options?)` | `Promise<MiniAppTableRow[]>` | Lists rows in `table` with optional `orderBy`, `orderDirection`, `limit`, `offset` |
| `window.cherryApp.tables.get(table, id)` | `Promise<MiniAppTableRow \| null>` | Fetches a single row by `id` |
| `window.cherryApp.tables.insert(table, data, id?)` | `Promise<{ row, mutationId }>` | Inserts one JSON object row and records undo inverse |
| `window.cherryApp.tables.update(table, id, patch, options?)` | `Promise<{ row, mutationId }>` | Shallow-merges (default) or replaces row data and records undo inverse |
| `window.cherryApp.tables.delete(table, id)` | `Promise<{ deleted, mutationId }>` | Deletes a row and records full previous row in undo inverse |
| `window.cherryApp.tables.clear(table)` | `Promise<{ deletedCount, mutationId }>` | Clears all rows in `table` and snapshots removed rows for undo |
| `window.cherryApp.tables.query(table, filter)` | `Promise<MiniAppTableRow[]>` | Filters rows (`where` equality/contains/numeric comparisons + sort + pagination) |
| `window.cherryApp.undo(mutationId?)` | `Promise<MiniAppUndoResult>` | Reverts the specified or latest non-undone data mutation for this `appId` |
| `window.cherryApp.notify(message, tone?)` | `void` | Shows a bounded native Cherry toast notification (`default \| success \| danger`) |

### 2. Built-In Agent Tools

Registered in [builtInTool.ts](../../src/shared/data/types/builtInTool.ts), [builtInToolTitles.ts](../../src/shared/data/types/builtInToolTitles.ts), and [miniAppTools.ts](../../src/backend/ai/agent/tools/miniAppTools.ts). All four are deferred tools discovered via tool search and enforce portable JSON Schema (`assertPortableToolSchema`).

| Tool | Approval | Effect | Purpose |
| --- | --- | --- | --- |
| `miniapp_list` | `auto` | `read` | Lists saved Mini Apps (`id`, `name`, `description`, `icon`, `tone`, `pinnedToMore`, `currentVersion`, `updatedAt`) with optional `search` and `pinned_only` filters |
| `miniapp_query` | `auto` | `read` | Reads KV (`kv_get`, `kv_list`) or table data (`tables_list`, `table_get`, `table_list`, `table_query`) scoped strictly to one `app_id` |
| `miniapp_mutate` | `ask` | `write` | Executes one validated KV/table write (`kv_set`, `kv_delete`, `table_insert`, `table_update`, `table_delete`, `table_clear`) as `actor: 'agent'` and returns a structured undoable receipt |
| `miniapp_undo` | `ask` | `write` | Reverts a specific `mutation_id` or the latest un-undone mutation for `app_id` |

When `miniapp_mutate` resolves with `status: 'ok'`, `partitionMessageParts` promotes the completed receipt into the message body and `MiniAppMutationToolPart` renders a native CherryUI `TaskCard.Result` with a one-tap **Undo** button (`miniApps.undoMutation`) and an **Open** button (`/mini-apps/[appId]`).

## Persistence, Versioning, And Undo Model

### Per-App Filesystem Layout (`<documents>/mini-apps/<appId>/`)

Implemented by [FileMiniAppStore.ts](../../src/backend/services/miniApps/FileMiniAppStore.ts) over `expo-file-system` (`Directory` / `File` / `Paths.document`) with **zero SQLite schema or migration changes** to `cherry.db`. Keeping standalone HTML blobs and per-app isolated state on the filesystem keeps `cherry.db` slim and avoids unnecessary database migrations.

```text
<documents>/mini-apps/<appId>/
  ├── manifest.json          Metadata (`MiniAppRecord`) + bounded version index (newest-first, max 10)
  ├── versions/v<n>.html     Standalone UTF-8 HTML snapshots (written before manifest commit)
  └── data.json              Isolated per-app KV map, lightweight tables, and ordered undo ledger
```

1. **Path Safety:** Every `appId` is validated by `validateMiniAppId` (`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$`) before constructing paths, structurally preventing path traversal. `sourceFileEntryId` is a soft reference so trashing or deleting the original HTML file never breaks or deletes a saved Mini App.
2. **Atomic Write-And-Move:** Every write (`manifest.json`, `versions/v<n>.html`, `data.json`) writes to a unique sibling `.tmp` file and atomically moves it into place (`{ overwrite: true }`), cleaning up the `.tmp` on failure so partial writes never corrupt existing files.
3. **Serialized Per-App Concurrency:** Every mutating operation for an `appId` (version saves, metadata updates, rollbacks, deletes, imports, and `withWrite` data mutations/undos) acquires a per-`appId` async mutex in `FileMiniAppStore`. Concurrent mutations on the same app execute strictly in FIFO order, while distinct apps remain isolated and concurrent.
4. **Transactional Rollback & Clean Deletes:** Data writes stage into an in-memory snapshot and flush `data.json` once on commit; a thrown error leaves on-disk `data.json` untouched. Version saves write `versions/v<n>.html` before committing `manifest.json` (removing the new HTML file if manifest commit fails). Deleting a Mini App removes `<documents>/mini-apps/<appId>/` cleanly inside its per-app lock.

### Version Snapshot Retention And Rollback

- Saving a new HTML version increments `currentVersion` monotonically (`currentVersion + 1`), commits `versions/v<n>.html` and `manifest.json` under the app's lock, and prunes any evicted `versions/v<old>.html` files beyond the newest **10 versions** (`MINI_APP_MAX_VERSIONS = 10`).
- **Rollback preserves all user data:** rolling back to version `V` copies version `V`'s HTML into a new head version (`currentVersion + 1`, `restoredFromVersion: V`) in `versions/v<next>.html` and updates `manifest.json`, **without ever touching `data.json`**. Because rollback appends a new head version, the rollback itself is reversible.

### Mutation Undo Model

- Every KV or table write captures its exact pre-mutation inverse inside the same locked `withWrite` transaction on `data.json`:
  - `kv.set` on new key → inverse `kv.delete`; on existing key → inverse `kv.restore(previousValue)`.
  - `kv.delete` on existing key → inverse `kv.restore(previousValue)`; on absent key → no-op (no log entry).
  - `table.insert` → inverse `table.deleteRow(table, rowId)`.
  - `table.update` → inverse `table.restoreRows(table, [previousRow])`.
  - `table.delete` / `table.clear` → inverse `table.restoreRows(table, removedRows)`.
- `undoMutation(appId, mutationId?)` validates `entry.appId === appId`, rejects double-undo (`already_undone`), replays the exact inverse inside one locked `withWrite` commit, and sets `undoneAt`.
- Mutation logs retain the latest **100 entries** per app (`MINI_APP_MAX_MUTATION_LOG = 100`).

### `.cherryapp` Portable Archive Codec

- Single UTF-8 JSON file (`*.cherryapp`) validated by `encodeCherryAppArchive` / `decodeCherryAppArchive` in [codec.ts](../../src/shared/miniApps/codec.ts).
- Carries `format: 'cherry-mini-app'`, `formatVersion: 1`, `manifest`, active `html`, optional version history (capped at 10), optional `data` (`kv` + `tables`), and an FNV-1a integrity `checksum`.
- Export uses the existing `shareTextFile` helper ([shareFile.ts](../../src/frontend/appShell/fileExport/shareFile.ts)); import reads a picked `.cherryapp` file via `expo-document-picker` and `readMiniAppArchiveFile` ([readMiniAppArchiveFile.ts](../../src/frontend/hooks/miniApps/readMiniAppArchiveFile.ts), enforcing the 6 MiB `MINI_APP_MAX_ARCHIVE_BYTES` budget), validates checksum and quotas, and installs it under a fresh local `appId` so imported apps never collide with existing data.

## Security And Offline Isolation

1. **Offline CSP Lockdown:** `createMiniAppHtml` scans only the leading HTML preamble while skipping HTML comments, `<!`/`<?` declarations, and quoted attributes—stopping immediately before any non-`html`/`head` start tag (including raw-text elements like `<style>`, `<title>`, `<textarea>`, or `<script>`) or text node—so a strict `<meta http-equiv="Content-Security-Policy">` (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';`) and the `window.cherryApp` bootstrap ALWAYS land outside comments and ahead of any `<script>` tag. Mini Apps cannot phone home, load remote scripts/tracking pixels, submit forms, or nest iframes.
2. **Runtime Network API Lockdown:** Before authored scripts execute, the injected bootstrap shadows `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, and `window.open` with non-writable stubs that reject/throw an explicit offline-sandbox error.
3. **WebView Container Hardening:** The runner wraps `WebSurface` with `baseUrl: 'https://mini-app.invalid/'`, `incognito`, `sharedCookiesEnabled={false}`, `thirdPartyCookiesEnabled={false}`, `allowFileAccess={false}`, `allowFileAccessFromFileURLs={false}`, `allowUniversalAccessFromFileURLs={false}`, `geolocationEnabled={false}`, `mediaCapturePermissionGrantType="deny"`, `javaScriptCanOpenWindowsAutomatically={false}`, `setSupportMultipleWindows={false}`, and an `onShouldStartLoadWithRequest` gate that allows only `about:blank`, `https://mini-app.invalid/`, and same-document `#` fragments.
4. **Nonce-Authenticated Bridge & Method Allowlist:** Each mount generates a fresh random UUID `nonce` captured privately in the bridge closure. Host `onMessage` rejects payloads over 512 KiB, verifies exact `nonce`, validates RPC method and parameters through `src/shared/miniApps`, and ALWAYS binds the request to the host-owned `appId` (the WebView never chooses or supplies an `appId`).
5. **Per-`appId` Storage Isolation:** Each Mini App lives in its own validated directory (`<documents>/mini-apps/<appId>/`) with isolated `data.json`, and `FileMiniAppStore.createStorageAdapter().withWrite` rejects any attempt to span multiple `appId`s (`isolation_violation`). Cross-app reads, writes, or undos are structurally impossible from `window.cherryApp`, and `undoMutation` verifies `entry.appId === appId`.
6. **Input & Archive Hygiene:** Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) are rejected in table rows, filters, and `.cherryapp` archives. Strict byte limits bound HTML (`2 MiB`), KV/row payloads (`256 KiB`), archive imports (`6 MiB`), and bridge responses.

## Files Changed And Audit Checklist

### Shared Pure-TS Domain Core & Boundary Guard
- `src/shared/miniApps/README.md`
- `src/shared/miniApps/{types,validation,versioning,storageProtocol,codec,bridge,index}.ts`
- `src/shared/miniApps/__tests__/{codec,bridge,storageProtocol,versioning}.test.ts`
- `oxlint.config.mts`, `docs/references/shared-building-blocks.md`

### Backend, Persistence & Agent Tools
- `src/shared/contracts/miniApps.ts`, `src/shared/contracts/backend.ts`, `src/shared/contracts/index.ts`
- `src/backend/services/miniApps/{FileMiniAppStore,createMiniAppsModule,readMiniAppHtmlFile,index}.ts`
- `src/backend/services/miniApps/__tests__/{FileMiniAppStore,miniAppsModule}.test.ts`
- `src/bootstrap/composition/createBackend.ts`, `src/bootstrap/runtime/__tests__/createAppBootstrapRuntime.test.ts`, `src/backend/ai/agent/host/AgentHostDependencies.ts`
- `src/backend/ai/agent/tools/miniAppTools.ts`, `src/backend/ai/agent/tools/builtInToolSource.ts`, `src/backend/ai/agent/tools/__tests__/{miniAppTools,builtInToolSource}.test.ts`
- `src/shared/data/types/builtInTool.ts`, `src/shared/data/types/builtInToolTitles.ts`

### Frontend UI, Navigation, Receipts & Locales
- `packages/app-icons/src/icons/{nav-mini-apps,nav-mini-apps-filled}.tsx`
- `packages/ui/src/components/shortcut-grid/shortcut-grid.tsx`, `packages/ui/src/components/index.ts` (`secondaryTitle`/`secondaryChildren` + `ShortcutGrid.StaticTile`)
- `src/shared/data/preference/preferenceSchema.ts` (`'miniApps'` in `NAVIGATION_PINNABLE_TAB_IDS`)
- `src/frontend/appShell/navigationShell/{navRouteManifest,dockTabs,NavIcon,NavCardBadge}.ts(x)` + `MainTabsNavigator/{MainTabsNavigator,MainTabsNavigator.ios}.tsx` + updated tests (`dockTabs.test.ts`, `mainTabStackLayouts.test.tsx`, `MainTabsNavigator.ios.test.tsx`, `sidebarDestination.test.ts`)
- `src/frontend/appShell/feedback/feedbackContext.ts`
- `src/frontend/data/queryKeys/{miniApps,index}.ts`
- `src/frontend/components/MiniAppBadge/{miniAppIcons,MiniAppBadge,MiniAppMetadataSheet,SaveMiniAppSheet,index}.ts(x)`
- `src/frontend/hooks/miniApps/{readMiniAppArchiveFile,useMiniApps,useMiniAppWebViewBridge,index}.ts`
- `src/frontend/features/miniApps/{MiniAppsHubScreen,MiniAppRunnerScreen,index}.ts(x)` + `components/{MiniAppHistorySheet,MiniAppEditSheet}.tsx`
- `src/frontend/features/files/components/FileTextViewer.tsx`
- `src/frontend/features/library/{FileLibraryScreen.tsx,hooks/useFileLibraryItemActions.ts,__tests__/FileLibraryScreen.test.tsx}`
- `src/frontend/features/more/MoreScreen.tsx` + `__tests__/MoreScreen.test.tsx`
- `src/frontend/components/Message/parts/{partitionMessageParts.ts,tools/toolPartState.ts,tools/ToolPartRenderer.tsx,tools/builtInTool/definitions.ts,tools/MiniAppMutationToolPart.tsx,tools/__tests__/MiniAppMutationToolPart.test.tsx,tools/__tests__/ToolPartRenderer.test.tsx,tools/__tests__/ToolParts.test.tsx}`
- `src/app/_layout.tsx`, `src/app/mini-apps/[appId].tsx`, `src/app/(drawer)/(content)/(main)/(tabs)/mini-apps/{_layout,index}.tsx`
- All 13 locale catalogs in `src/frontend/i18n/locales/*.json`

### Audit Checklist
- [x] Pure TS domain module `src/shared/miniApps` contains zero RN/Expo/backend/frontend/Node-only imports and is guarded by Oxlint boundary rules; root `package.json`, `tsconfig.json`, and `jest.config.js` remain untouched.
- [x] `packages/universal` is untouched and inline chat HTML rendering is not introduced.
- [x] Zero SQLite schema or migration changes (`migrations/` and `src/backend/data/db/` untouched vs `origin/main`); `FileMiniAppStore` stores each app atomically under `<documents>/mini-apps/<appId>/` with per-app serialized writes.
- [x] Version rollback preserves user KV and table data; retention caps snapshots at 10.
- [x] Every mutation records a deterministic inverse and prevents double-undo or cross-app undo.
- [x] WebView enforces offline CSP, runtime network lockdown, nonced bridge, disabled file/cookie/media access, and navigation blocking.
- [x] Built-in tools (`miniapp_list`, `miniapp_query`, `miniapp_mutate`, `miniapp_undo`) have portable schemas, titles, icons, and native one-tap undo receipts.
- [x] All 13 locale catalogs updated with sorted flat keys and zero placeholders.
- [x] Static checks (`npx oxlint`, `npx oxfmt --check`, `git diff --check`) verified clean.

## Intentionally Skipped Checks

Per the active task's strict static-only authorization guardrails, the following checks were **NOT executed** by the author and must be run in authorized verification:

- `pnpm typecheck` / `pnpm typecheck:app`
- `pnpm test` / `jest` (including `src/shared/miniApps/__tests__/*`, `src/backend/services/miniApps/__tests__/{FileMiniAppStore,miniAppsModule}.test.ts`, `src/backend/ai/agent/tools/__tests__/miniAppTools.test.ts`, `navRouteManifest.test.ts`, `dockTabs.test.ts`, `NavIcon.test.tsx`, `MoreScreen.test.tsx`, and `builtInToolSource.test.ts`)
- `pnpm check:changed` / `pnpm i18n:check` / `pnpm design:check` / `pnpm docs:check-links` / `pnpm ui:check-boundaries`
- Native builds, simulator runs, and Light/Dark/Reduce-Motion device visual verification.

Related: [File Preview And Viewer](./file-preview-and-viewer.md), [Code Organization](./code-organization.md), [Shared Building Blocks](./shared-building-blocks.md), [Design Spec](../../DESIGN.md).
