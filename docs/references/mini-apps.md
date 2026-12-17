# Mini Apps

> Source baseline for PR #2554 is `6b262bd74e...8818e8c600`. Native behavior and visual acceptance remain unverified.

Mini Apps (**我的小应用**) save standalone HTML files and HTML code blocks from chat as reusable offline tools. The installed copy owns its HTML versions, data, and undo history independently of the original message or file.

## Scope And Explicit Non-Goals

- **In scope:**
  - Use **Save as Mini App** in the file viewer, the Library, or below a completed HTML block in an assistant answer. Chat keeps its native code rendering and copy actions. Both Markdown fences (`html`, `htm`, `xhtml`) and `data-code` parts feed the shared save sheet.
  - The sheet offers a new app or a specific existing app. A file entry match takes priority over a matching logical Library file. A new AI file version can have a different entry ID while keeping the same logical ID. Inline HTML and unrelated files can update an app by explicit selection. An update appends HTML to the chosen app and leaves its `data.json` intact.
  - **Edit with AI** supplies the app ID and version. Up to 12,000 characters travel inline. Longer sources travel as a managed HTML attachment copied from the installed version, including for imports and deleted source files. Chat can limit the initial excerpt. The Agent can page through the attachment with `read_file`.
  - Pure TypeScript domain module `src/shared/miniApps` (zero React, React Native, Expo, backend, frontend, or Node-only imports; guarded in [oxlint.config.mts](../../oxlint.config.mts)).
  - Durable per-app filesystem persistence under `<profileRoot>/mini-apps/<appId>/` via `FileMiniAppStore` (`src/backend/services/miniApps`, exposed on `Backend['miniApps']`) with **zero `cherry.db` SQLite schema or migration changes**.
  - Built-in Agent tools (`miniapp_list`, `miniapp_query`, `miniapp_mutate`, `miniapp_undo`) with native CherryUI one-tap undo receipts in chat.
  - Full-screen sandboxed Mini App runner (`/mini-apps/[appId]`) with minimal header (Back, Edit with AI, and `···` overflow menu housing History & Undo, View Source, Edit Details, Pin/Unpin, Export, Reload, and Delete) and More Hub integration (`/mini-apps` module + pinned Mini App direct-launch tiles on More Hub).
- **Explicit non-goals:**
  - Chat never executes an HTML code block. HTML runs only in the Mini App runner.
  - Native Generative UI cards (`openui-lang`) contain structured instructions for a native renderer and may depend on host actions and conversation state. The HTML runner has no renderer for that format. Saving a card would require first serializing its behavior and content into standalone offline HTML. Renaming the card source or saving a screenshot would lose its interactions.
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
          ├── src/backend/services/miniApps/           FileMiniAppStore (<profileRoot>/mini-apps/) + createMiniAppsModule + pub/sub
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
- Feature code uses the Mini Apps hooks and the shared `Backend.miniApps` contract. Only the backend opens installed app files.
- Independent feature page trees (`files`, `library`, `more`, `miniApps`) never import each other; shared UI (`MiniAppBadge`, `SaveMiniAppSheet`) lives in `src/frontend/components/MiniAppBadge`.
- `MiniAppQueryBridge` subscribes once for the active backend. Data changes invalidate only that app’s mutation history. Catalog changes refresh lists, source lookups and the affected detail. The runner separately forwards external data changes to its current page.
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
| `window.cherryApp.kv.list(prefix?, options?)` | `Promise<MiniAppKvEntry[]>` | Lists a page of matching keys with optional `limit` and `offset` |
| `window.cherryApp.tables.listTables()` | `Promise<string[]>` | Lists table names currently storing rows for this `appId` |
| `window.cherryApp.tables.list(table, options?)` | `Promise<MiniAppTableRow[]>` | Lists rows in `table` with optional `orderBy`, `orderDirection`, `limit`, `offset` |
| `window.cherryApp.tables.get(table, id)` | `Promise<MiniAppTableRow \| null>` | Fetches a single row by `id` |
| `window.cherryApp.tables.insert(table, data, id?)` | `Promise<{ row, mutationId }>` | Inserts one JSON object row and records undo inverse |
| `window.cherryApp.tables.update(table, id, patch, options?)` | `Promise<{ row, mutationId }>` | Shallow-merges (default) or replaces row data and records undo inverse |
| `window.cherryApp.tables.delete(table, id)` | `Promise<{ deleted, mutationId }>` | Deletes a row and records full previous row in undo inverse |
| `window.cherryApp.tables.clear(table)` | `Promise<{ deletedCount, mutationId }>` | Clears all rows in `table` and snapshots removed rows for undo |
| `window.cherryApp.tables.query(table, filter)` | `Promise<MiniAppTableRow[]>` | Filters rows (`where` equality/contains/numeric comparisons + sort + pagination) |
| `window.cherryApp.undo(mutationId?)` | `Promise<MiniAppUndoResult>` | Reverts only the latest active mutation. An explicit ID must match it. |
| `window.cherryApp.notify(message, tone?)` | `void` | Shows a bounded native Cherry toast notification (`default \| success \| danger`) |

### 2. Built-In Agent Tools

Registered in [builtInTool.ts](../../src/shared/data/types/builtInTool.ts), [builtInToolTitles.ts](../../src/shared/data/types/builtInToolTitles.ts), and [miniAppTools.ts](../../src/backend/ai/agent/tools/miniAppTools.ts). All four are deferred tools discovered via tool search and enforce portable JSON Schema (`assertPortableToolSchema`).

| Tool | Approval | Effect | Purpose |
| --- | --- | --- | --- |
| `miniapp_list` | `auto` | `read` | Lists saved Mini Apps (`id`, `name`, `description`, `icon`, `tone`, `pinnedToMore`, `currentVersion`, `updatedAt`) with optional `search` and `pinned_only` filters and `limit`/`offset` pagination (50 by default, maximum 100) |
| `miniapp_query` | `auto` | `read` | Reads KV (`kv_get`, `kv_list`) or table data (`tables_list`, `table_get`, `table_list`, `table_query`) scoped strictly to one `app_id` |
| `miniapp_mutate` | `ask` | `write` | Executes one validated KV/table write (`kv_set`, `kv_delete`, `table_insert`, `table_update`, `table_delete`, `table_clear`) as `actor: 'agent'` and returns a structured undoable receipt |
| `miniapp_undo` | `ask` | `write` | Reverts only the latest active mutation for `app_id`. Supplying `mutation_id` guards against a newer edit. |

A successful `miniapp_mutate` receipt offers **Open**. **Undo** appears only while the receipt matches the latest active change. The history sheet follows the same rule.

KV and table list queries default to 50 entries. The byte budget can shorten a page. Advance `offset` by the actual number returned until the page is empty or the reported `total` is reached. The WebView API returns arrays. Query results for the Agent also include `total`. Requests and injected response scripts have a 512 KiB limit. An oversized response returns `quota_exceeded`.

## Persistence, Versioning, And Undo Model

### Per-App Filesystem Layout (`<profileRoot>/mini-apps/<appId>/`)

The backend injects `profileRoot()` from [storagePaths.ts](../../src/backend/data/storage/storagePaths.ts) into [FileMiniAppStore.ts](../../src/backend/services/miniApps/FileMiniAppStore.ts). Local apps remain under Documents. Enterprise profiles use `Documents/profiles/<profileId>`. Mini Apps require no SQLite schema changes or migrations.

```text
<profileRoot>/mini-apps/<appId>/
  ├── manifest.json          Metadata (`MiniAppRecord`) + bounded version index (newest-first, max 10)
  ├── versions/v<n>.html     Standalone UTF-8 HTML snapshots (written before manifest commit)
  ├── manifest.json.bak      Last validated manifest before replacement
  ├── data.json              Isolated KV map, tables, and undo history
  └── data.json.bak          Last validated data before replacement
```

1. `validateMiniAppId` checks each directory name. `sourceFileEntryId` refers to the exact file version. `sourceLibraryFileId` comes from `FileLibraryService.fileForEntry`. Neither reference is required to open an installed app or exported in the portable archive.
2. All writes for one app run under the same lock. Expo may remove a destination before moving a staged file. The store first writes the verified previous JSON to its sibling `.bak`, then replaces the primary. Backup and primary write failures propagate. HTML is staged before publishing its manifest. An explicit delete removes the entire app directory.
3. A missing primary loads its validated backup and keeps that backup during the next write. An empty or truncated primary with a valid backup permits reads from the backup. Writes fail with `corrupt_storage` to preserve the damaged original. Invalid structures or unreadable backups fail explicitly. An unknown schema fails with `unsupported_schema` even when a usable older backup exists. Only absence of both data files initializes an empty store.
4. The complete serialized `data.json`, including undo history, has a 4 MiB UTF-8 budget. Writes and imports exceeding it fail with `quota_exceeded` before rotating the data files.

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
- Within the write lock, `undoMutation` checks the app ID and rejects double undo (`already_undone`) and stale targets (`not_latest`) before applying the inverse. For example, after an Agent sets a goal to 10 and the user changes it to 25, undoing the first operation cannot delete the new value.
- History stores the operation kind, key or table, inverse, and any supplied note. Undo releases the spent inverse so restored values count only once against the budget. The UI translates the default description at display time. Version numbers and `restoredFromVersion` supply the default version labels.
- Mutation logs retain the latest **100 entries** per app (`MINI_APP_MAX_MUTATION_LOG = 100`).

### `.cherryapp` Portable Archive Codec

- Single UTF-8 JSON file (`*.cherryapp`) validated by `encodeCherryAppArchive` / `decodeCherryAppArchive` in [codec.ts](../../src/shared/miniApps/codec.ts).
- Carries `format: 'cherry-mini-app'`, `formatVersion: 1`, `manifest`, active `html`, optional version history (capped at 10), optional `data` (`kv` + `tables`), and an FNV-1a integrity `checksum`.
- Export uses the existing `shareTextFile` helper ([shareFile.ts](../../src/frontend/appShell/fileExport/shareFile.ts)); import reads a picked `.cherryapp` file via `expo-document-picker` and `readMiniAppArchiveFile` ([readMiniAppArchiveFile.ts](../../src/frontend/hooks/miniApps/readMiniAppArchiveFile.ts), enforcing the 6 MiB `MINI_APP_MAX_ARCHIVE_BYTES` budget), validates checksum and quotas, and installs it under a fresh local `appId` so imported apps never collide with existing data.

## Security And Offline Isolation

1. **Offline CSP Lockdown:** `createMiniAppHtml` scans only the leading HTML preamble while skipping HTML comments, `<!`/`<?` declarations, and quoted attributes—stopping immediately before any non-`html`/`head` start tag (including raw-text elements like `<style>`, `<title>`, `<textarea>`, or `<script>`) or text node—so a strict `<meta http-equiv="Content-Security-Policy">` (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';`) and the `window.cherryApp` bootstrap ALWAYS land outside comments and ahead of any `<script>` tag. Mini Apps cannot phone home, load remote scripts/tracking pixels, submit forms, or nest iframes.
2. **Runtime Network API Lockdown:** Before authored scripts execute, the injected bootstrap shadows `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, and `window.open` with non-writable stubs that reject/throw an explicit offline-sandbox error.
3. The runner derives `https://<digest>.miniapp.cherrystudio.invalid` from the profile ID and app ID. The navigation gate permits the current shell, `about:blank` and local fragments only in the top frame. File access, shared and third-party cookies, geolocation, media capture and new windows remain disabled. The runner keeps `incognito`. This separates browser `localStorage` origins, but its lifetime depends on the platform. Use `window.cherryApp` for durable, undoable and exportable data on both platforms.
4. Each keyed WebView owns its bridge, random nonce and ref. Load start and unmount invalidate pending responses. Requests are checked against the nonce and method allowlist and run against the host-selected app ID.
5. **Per-`appId` Storage Isolation:** Each Mini App lives in its own validated directory (`<profileRoot>/mini-apps/<appId>/`) with isolated `data.json`, and `FileMiniAppStore.createStorageAdapter().withWrite` rejects any attempt to span multiple `appId`s (`isolation_violation`). Cross-app reads, writes, or undos are structurally impossible from `window.cherryApp`, and `undoMutation` verifies `entry.appId === appId`.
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
- `src/bootstrap/composition/createBackend.ts`, `src/bootstrap/runtime/AppBootstrapProvider.tsx`, `src/bootstrap/runtime/__tests__/{AppBootstrapProvider.test.tsx,createAppBootstrapRuntime.test.ts}`, `src/backend/ai/agent/host/AgentHostDependencies.ts`
- `src/backend/ai/agent/tools/miniAppTools.ts`, `src/backend/ai/agent/tools/builtInToolSource.ts`, `src/backend/ai/agent/tools/__tests__/{miniAppTools,builtInToolSource}.test.ts`
- `src/shared/data/types/builtInTool.ts`, `src/shared/data/types/builtInToolTitles.ts`

### Frontend UI, Navigation, Receipts & Locales
- `packages/app-icons/src/icons/{nav-mini-apps,nav-mini-apps-filled}.tsx`
- `packages/ui/src/components/shortcut-grid/shortcut-grid.tsx`, `packages/ui/src/components/index.ts` (`secondaryTitle`/`secondaryChildren` + `ShortcutGrid.StaticTile`)
- `src/shared/data/preference/preferenceSchema.ts` (`'miniApps'` in `NAVIGATION_PINNABLE_TAB_IDS`)
- `src/frontend/appShell/navigationShell/{navRouteManifest,dockTabs,NavIcon,NavCardBadge}.ts(x)` + `MainTabsNavigator/{MainTabsNavigator,MainTabsNavigator.ios}.tsx` + updated tests (`dockTabs.test.ts`, `mainTabStackLayouts.test.tsx`, `MainTabsNavigator.ios.test.tsx`, `sidebarDestination.test.ts`)
- `src/frontend/appShell/feedback/feedbackContext.ts`
- `src/frontend/data/queryKeys/{miniApps,index}.ts`, `src/frontend/data/MiniAppQueryBridge.tsx`, `src/frontend/utils/miniAppFeedback.ts`
- `src/frontend/components/MiniAppBadge/{miniAppIcons,MiniAppBadge,MiniAppMetadataSheet,SaveMiniAppSheet,index}.ts(x)`
- `src/frontend/hooks/miniApps/{readMiniAppArchiveFile,useMiniApps,useMiniAppWebViewBridge,index}.ts`
- `src/frontend/features/miniApps/{MiniAppsHubScreen,MiniAppRunnerScreen,prepareMiniAppEdit,index}.ts(x)` + `components/{MiniAppHistorySheet,MiniAppEditSheet}.tsx`
- `src/frontend/features/files/components/FileTextViewer.tsx`
- `src/frontend/features/library/{FileLibraryScreen.tsx,hooks/useFileLibraryItemActions.ts,__tests__/FileLibraryScreen.test.tsx}`
- `src/frontend/features/more/MoreScreen.tsx` + `__tests__/MoreScreen.test.tsx`
- `src/frontend/components/Message/parts/{CodePart.tsx,TextPart.tsx,partitionMessageParts.ts,tools/toolPartState.ts,tools/ToolPartRenderer.tsx,tools/builtInTool/definitions.ts,tools/MiniAppMutationToolPart.tsx,tools/__tests__/MiniAppMutationToolPart.test.tsx,tools/__tests__/ToolPartRenderer.test.tsx,tools/__tests__/ToolParts.test.tsx}`
- `src/app/_layout.tsx`, `src/app/mini-apps/[appId].tsx`, `src/app/(drawer)/(content)/(main)/(tabs)/mini-apps/{_layout,index}.tsx`
- All 13 locale catalogs in `src/frontend/i18n/locales/*.json`

### Audit Checklist
- [x] Pure TS domain module `src/shared/miniApps` contains zero RN/Expo/backend/frontend/Node-only imports and is guarded by Oxlint boundary rules; root `package.json`, `tsconfig.json`, and `jest.config.js` remain untouched.
- [x] `packages/universal` is untouched and inline chat HTML rendering is not introduced.
- [x] Zero SQLite schema or migration changes (`migrations/` and `src/backend/data/db/` untouched vs `origin/main`); `FileMiniAppStore` stores each app under `<profileRoot>/mini-apps/<appId>/` with per-app serialized writes.
- [x] Version rollback preserves user KV and table data; retention caps snapshots at 10.
- [x] Every mutation records a deterministic inverse and prevents double-undo or cross-app undo.
- [x] WebView enforces offline CSP, runtime network lockdown, nonced bridge, disabled file/cookie/media access, and navigation blocking.
- [x] Built-in tools (`miniapp_list`, `miniapp_query`, `miniapp_mutate`, `miniapp_undo`) have portable schemas, titles, icons, and native one-tap undo receipts.
- [x] All 13 locale catalogs updated with sorted flat keys and zero placeholders.
- [x] Static checks (`oxlint`, `oxfmt --check`, `git diff --check`) verified clean.

## Intentionally Skipped Checks

Per the active task's strict static-only authorization guardrails, the following checks were **NOT executed** by the author and must be run in authorized verification:

- `pnpm typecheck` / `pnpm typecheck:app`
- `pnpm test` / `jest` (including `src/shared/miniApps/__tests__/*`, `src/backend/services/miniApps/__tests__/{FileMiniAppStore,miniAppsModule}.test.ts`, `src/backend/ai/agent/tools/__tests__/miniAppTools.test.ts`, `navRouteManifest.test.ts`, `dockTabs.test.ts`, `NavIcon.test.tsx`, `MoreScreen.test.tsx`, and `builtInToolSource.test.ts`)
- `pnpm check:changed` / `pnpm i18n:check` / `pnpm design:check` / `pnpm docs:check-links` / `pnpm ui:check-boundaries`
- Native builds, simulator runs, and Light/Dark/Reduce-Motion device visual verification.

Related: [File Preview And Viewer](./file-preview-and-viewer.md), [Code Organization](./code-organization.md), [Shared Building Blocks](./shared-building-blocks.md), [Design Spec](../../DESIGN.md).
