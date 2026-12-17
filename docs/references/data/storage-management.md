# Local Storage Management & Safe Cleanup

> Status: as-built architecture and safety audit reference for M10 (`Settings → Data`).

This reference documents Cherry Studio Mobile's categorized local storage inspection, lease-safe
one-tap cache cleanup, extensible hooks for Mini Apps (M1) and Built-in Agent Browser (M3), and
the tokenized CherryUI `StorageBreakdownBar` primitive.

## 1. Architecture & Layer Boundaries

| Layer | Owner | Responsibility |
| --- | --- | --- |
| Shared contract | [`src/shared/contracts/storage.ts`](../../../src/shared/contracts/storage.ts) | Platform- and React-independent types, category IDs, lease kinds, `StorageError`, and `StorageModule` interface exposed via `Backend.storage`. |
| Backend service | [`src/backend/services/storage/`](../../../src/backend/services/storage/README.md) | Asynchronous, cancellable 6-category disk measurement, explicit cache allowlist, symlink & path-boundary guards, active-lease evaluation, and safe cleanup execution. |
| Bootstrap wiring | [`src/bootstrap/composition/createBackend.ts`](../../../src/bootstrap/composition/createBackend.ts) | Lazy composition injecting narrow read/cleanup ports for `agent`, `backup`, `documentExport`, `voice`, pending DeepSeek/Skill work, and optional M1/M3 providers. |
| CherryUI primitive | [`packages/ui/src/components/storage-breakdown-bar/`](../../../packages/ui/src/components/storage-breakdown-bar/storage-breakdown-bar.tsx) | Reusable, domain-agnostic segmented bar + legend + color swatch consuming strictly `packages/design-tokens` semantic color classes. Zero app-store or i18n imports. |
| Feature UI | [`src/frontend/features/settings/data/`](../../../src/frontend/features/settings/data/DataScreen.tsx) | Top **Local Storage** section on `Settings → Data`, React Query `AbortSignal`-cancellable inspection, live voice-model subscription, per-category safe actions, and reclaimed-size toast reporting. |

Dependency direction strictly obeys [`code-organization.md`](../code-organization.md):

- `src/backend/services/storage` never imports from `src/backend/ai/**`; Pi working-storage access
  (`getWorkingStorageSize`, `clearWorkingStorage`) is injected through narrow callbacks from
  `createBackend.ts`.
- `packages/ui` never imports from `src/`; all labels, formatted byte strings, and accessibility
  descriptions are translated by the feature caller.
- `packages/universal` is completely untouched.

## 2. Six-Category Ownership Map

Every byte measured by `Backend.storage.inspect()` belongs to at most one category. No directory
is counted twice, and no directory outside the explicit `tempCache` allowlist can be removed by
One-Tap Clear Cache.

| # | Category ID | Semantic Token | Canonical On-Disk Paths | Auto-Wiped by Clear Cache? | Contextual User Action | Lease / Mutation Owner |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `conversations` | `chart-1` (`bg-chart-1`) | `{databaseDirectory}/cherry.db`, `cherry.db-wal`, `cherry.db-shm`; `{storageDirectory}/user-avatar`, `agent-avatars`, `provider-avatars`; `{profileRoot}/chat-backgrounds`; `{Paths.cache}/FilePreviewImages` | **NEVER** | Read-only display; opens Trash (`/settings/trash`) for user-deleted items | `DbService` / `TrashRuntime` |
| 2 | `files` | `chart-2` (`bg-chart-2`) | `{storageDirectory}/Data/Files` (managed library files, Office exports, paintings, generated artifacts, trashed file blobs pending purge) | **NEVER** | Read-only display; opens File Library (`/library`) | `FileLibraryService` / `fileStorage` |
| 3 | `voiceModels` | `chart-3` (`bg-chart-3`) | `{VoiceInput.modelDirectory()}/sensevoice-int8-2024-07-17` (SenseVoiceSmall INT8 offline recognizer) | **NEVER** (only via explicit per-item confirmation) | Optional per-item confirm delete via `Backend.storage.deleteVoiceModel('sensevoice')` -> `voice.localModel.remove()`, or opens Voice Settings (`/settings/voice`) when not downloaded | `VoiceModel` internal `leases` counter & `VoiceRuntime` |
| 4 | `miniApps` | `chart-4` (`bg-chart-4`) | Extensible provider hook (M1); default fallback probe `{storageDirectory}/Data/MiniApps` (reports `0 B`, `available: false` when absent) | **NEVER** | Read-only display (gracefully shows `0 B` when absent) | M1 Mini Apps provider |
| 5 | `browserData` | `warning` (`bg-warning`) | Extensible provider hook (M3) distinguishing `cacheBytes` vs `cookieBytes` (`preservesSessions: true`); default fallback probe `{Paths.cache}/AgentBrowserCache` (cache only; reports `0 B`, `available: false` when absent) | **NEVER** (cookies & persistent logins strictly preserved) | Read-only display with explicit login/cookie preservation note (gracefully shows `0 B` when absent) | M3 Agent Browser provider |
| 6 | `tempCache` | `chart-5` (`bg-chart-5`) | Rebuildable Pi working storage (`pi-agent.db`, `-wal`, `-shm`) + allowlisted scratch/cache directories under `{Paths.cache}` (see Section 3) | **YES** (One-Tap Clear Cache, strictly lease-safe) | **Clear Cache** confirmation -> deletes unleased `tempCache` entries only and reports exact reclaimed bytes via `toast` | Per-target lease matrix (Section 3) |

### Explicitly Excluded Durable Data (Never Touched)

The following durable assets and secrets are outside `tempCache` and are **never** modified or
deleted by storage inspection or cleanup:

- Main conversation database (`cherry.db`, `-wal`, `-shm`) and user preferences
- Managed user files, Office exports, paintings, and trashed blobs (`Data/Files`)
- Installed Agent Skills (`Data/Skills`)
- Storage generation control metadata and alternate stores (`storage-control/`, `stores/`)
- SSH MMKV profile store (`ssh/`) and all `expo-secure-store` credentials / OAuth tokens / cloud
  backup credentials
- Persistent WebView cookies, browser login sessions, and Mini Apps user data
- Chat/library derived preview thumbnails (`{Paths.cache}/FilePreviewImages`, owned by
  `conversations` so history thumbnails stay intact and double-counting is impossible)

## 3. Lease-Safe Deletion & Path-Boundary Invariants

### Hard Safety Invariant

> One-Tap **Clear Cache** MUST ONLY remove allowlisted `tempCache` items that are **not** held by
> an active execution, download, export, import, skill-staging, diagnostic, voice, or backup lease.
> It MUST NEVER touch user chats, saved files, backups, credentials, voice models, Mini App data,
> or browser cookies/sessions, and MUST report exact reclaimed bytes (`max(before - after, 0)`).

### Allowlisted `tempCache` Targets & Active Lease Matrix

One-Tap Clear Cache operates strictly on an explicit allowlist rather than blanket-deleting
`Paths.cache`:

| Target | Location | Active Lease Guard(s) | Behavior When Leased |
| --- | --- | --- | --- |
| Pi durable working DB | `pi-agent.db`, `-wal`, `-shm` via `agent.clearWorkingStorage()` | `storageMutationGate.isFrozen`, `backup` non-idle, `configuredAgent?.hasPendingStorageWork()`, or `DurableAgentHost` busy (`BackupError('busy')`) | Skipped safely; `'agent-working-storage'` (or `'backup'` / `'storage-gate'`) recorded in `skippedLeases`. Remaining unleased cache targets still clean cleanly. |
| Export & Agent turn staging | `{Paths.cache}/DocumentExport`, `DocumentExportStitch`, `HtmlConversion`, `ImageExports`, `FileExports`, `OfficeJobs`, `WecomFiles` | `documentExport.hasActiveWork()` (`sessions`, `conversion`, `htmlArtifacts`), `hasPendingAgentWork()` (`FileExports`, `OfficeJobs`, `WecomFiles`), `storageMutationGate.isFrozen` (`OfficeJobs`), or live active download inside target | Skipped with `'document-export'`, `'agent-working-storage'`, `'storage-gate'`, or `'download'`. |
| Download & transfer scratch | `{Paths.cache}/app-updates`, `RemoteAttachments`, `SshTransfers`, `SshPreviews`, root `deepseek-import-*`, root `mcp-*` | Live `getActiveDownloadDestinations()` prefix match re-evaluated before each delete; `hasPendingDeepseekImport()` for `deepseek-import-*`; `storageMutationGate.isFrozen` for `SshTransfers` / `mcp-*` | Skipped with `'download'`, `'deepseek-import'`, or `'storage-gate'`. |
| Voice ASR temp audio | `{Paths.cache}/deepseek-asr-*.wav` | `voice.getActivity().kind !== 'idle'` | Skipped with `'voice'`. |
| Image decode, provider upload & OCR/text caches | `{Paths.cache}/ModelImages`, `ImageEdits`, `ImagePicker`, `DocumentPicker`, `ImageManipulator`, `PdfText`, `DeepseekFiles`, `RemoteAgentAvatars`, `mcp-tool-catalog` | `hasPendingAgentWork()` for `ModelImages` / `DeepseekFiles`; `backup` non-idle for `DocumentPicker`; `storageMutationGate.isFrozen` for `ModelImages` / `ImageEdits` | Skipped with `'agent-working-storage'`, `'backup'`, or `'storage-gate'`. |
| Backup scratch | `{Paths.cache}/backups`, root `backup-schema-*` | `backup.getState().phase !== 'idle'` OR `storageMutationGate.isFrozen` | Skipped completely with `'backup'` / `'storage-gate'`. |
| Diagnostic scratch | `{Paths.cache}/Diagnostics` (uncommitted `DiagnosticScreenshots` drafts stay outside `tempCache`) | Live `getActiveDiagnosticTemporaryRootUri()` re-evaluated per entry (preserved while clearing older abandoned `run-*` dirs) | Current process's active diagnostic root skipped with `'diagnostics'`. |
| Skill staging | `{Paths.cache}/SkillStaging` | `hasPendingSkillStorageWork()` OR `storageMutationGate.isFrozen` | Skipped with `'skill-staging'` / `'storage-gate'`. |

All lease probes (`getActiveDownloadDestinations`, `getActiveDiagnosticTemporaryRootUri`, and per-spec
blocking leases) are re-evaluated live right before each file or directory deletion—including a
post-children re-check before unlinking an emptied directory—across cooperative `yieldToRuntime()`
boundaries so work that starts mid-sweep is never disrupted.

### Voice Model Per-Item Deletion Lease

Voice model deletion is **never** performed by One-Tap Clear Cache. When the user explicitly
confirms deleting `SenseVoiceSmall`:

1. `Backend.storage.deleteVoiceModel('sensevoice')` delegates directly to `voice.localModel.remove()`.
2. `voiceModel.ts` enforces `if (leases || active) return Promise.reject(new VoiceError('busy', ...))`,
   guaranteeing that an active offline dictation or audio-file transcription session can never have
   its ONNX weights unlinked underneath native sherpa-onnx.
3. `DataScreen` maps `VoiceError('busy')` to the localized `voice.error.busy` toast and preserves the
   model untouched.

### Symlink & Path-Boundary Guards (`storagePathGuard.ts`)

Both measurement and deletion enforce strict containment:

1. **Scheme & Lexical Sanitization**: Only `file://` URIs are admitted. URIs containing NUL bytes
   (`\0`), backslashes (`\`), raw or percent-encoded dot-dot traversal (`..`, `%2e%2e`, `%2f..`),
   or malformed percent encoding are rejected immediately.
2. **Strict Root Containment**: Every deletable path must normalize strictly *inside* canonical
   `Paths.cache.uri` (`canonicalChild.startsWith(canonicalCacheRootWithSlash)`). Deleting a root
   directory itself (`Paths.cache`, `Paths.document`, `storageDirectory()`, `databaseDirectory()`)
   is unconditionally forbidden.
3. **Symlink Non-Traversal, Non-Following & Runtime Adapter Capabilities**:
   - On the default `expo-file-system` JS adapter (`createExpoStorageFileSystem`), `stat()` uses
     O(1) `Paths.info()` + `Directory`/`File` handles (deliberately avoiding `directory.info()`,
     which synchronously walks and sums the full subtree on the JS thread). Because
     `expo-file-system` JS does not expose native `lstat` or `realpath` metadata, runtime safety on
     the default adapter rests on explicit cache allowlisting, lexical URI sanitization, strict
     non-root containment, and depth/visited-set traversal bounds.
   - Whenever a `StorageFileSystem` adapter supplies `isSymbolicLink` or
     `canonicalUri`/`resolveCanonicalUri` (e.g., native metadata adapters or unit tests), entries
     reporting `isSymbolicLink === true` are **never** descended into during measurement and
     **never** followed during deletion, and any entry whose canonical URI escapes its allowed root
     is skipped and counted in `skippedBoundaryViolations`.
4. **Cycle & Depth Bounds**: Recursive directory measurement tracks canonical visited directory
   URIs in a `Set<string>` and enforces `MAX_TRAVERSAL_DEPTH = 16`, guaranteeing termination even
   against filesystem cycles.
5. **Non-Blocking & Cancellable**: Traversal yields cooperatively via shared
   `yieldToRuntime()` (`src/shared/utils/yieldToRuntime.ts`) every 64 visited entries and checks
   `signal?.throwIfAborted()` at every category and yield boundary.

### Concurrency Serialization

`createStorageModule` holds a single-flight `clearing` guard so concurrent `clearTempCache()` calls
reject cleanly with `StorageError('busy')` rather than racing two cache sweeps against each other.

## 4. Extensible Hooks for M1 (Mini Apps) & M3 (Browser Data)

To keep storage inspection decoupled from future or parallel feature modules, `createStorageModule`
accepts optional typed providers in `StorageModuleDependencies.providers`:

```ts
export interface StorageCategoryProvider {
  measure(options?: StorageRequestOptions): Promise<{
    bytes: number;
    itemCount: number;
    available: boolean;
  }>;
}

export interface BrowserDataStorageProvider {
  measure(options?: StorageRequestOptions): Promise<{
    cacheBytes: number;
    cookieBytes: number;
    itemCount: number;
    available: boolean;
  }>;
}
```

- **M1 (`miniApps`)**: When M1 lands, `createBackend.ts` can pass `providers.miniApps` reading the
  Mini Apps manifest/KV/table directory. Until then, `createDefaultMiniAppsProvider` probes
  `{storageDirectory()}/Data/MiniApps` and gracefully reports `{ bytes: 0, itemCount: 0, available: false }` when absent.
- **M3 (`browserData`)**: When M3 lands, `createBackend.ts` can pass `providers.browserData`
  reporting `cacheBytes` (HTTP/page cache) separately from `cookieBytes` (persistent sessions/cookies).
  `preservesSessions: true` is baked into the contract so One-Tap Clear Cache can never wipe login
  cookies. Until then, `createDefaultBrowserDataProvider` probes `{Paths.cache}/AgentBrowserCache`
  for cache-only footprint and reports `0 B` (`available: false`) when absent.

## 5. `StorageBreakdownBar` Design Token Rules

`packages/ui/src/components/storage-breakdown-bar/storage-breakdown-bar.tsx` follows [`DESIGN.md`](../../../DESIGN.md) and [`ui-development.md`](../../guides/ui-development.md):

- **Zero color literals**: No `#hex`, `rgb()`, `rgba()`, `hsl()`, or `oklch()` literals anywhere in
  production component code. Zero entries added to `colorLiteralAllowlist`.
- **Semantic token mapping** (complete static Tailwind class names for Uniwind build-time scanning):
  - `chart-1` → `bg-chart-1` (`--indigo-700`, Conversations)
  - `chart-2` → `bg-chart-2` (`--violet-700`, Files)
  - `chart-3` → `bg-chart-3` (`--cyan-700`, Voice Models)
  - `chart-4` → `bg-chart-4` (`--blue-900`, Mini Apps)
  - `warning` → `bg-warning` (`--amber-900`, Browser Data)
  - `chart-5` → `bg-chart-5` (`--gray-900`, Temporary Cache)
  - Empty/track surface → `bg-secondary` (never retired `bg-muted` or `bg-accent`)
  - Text hierarchy → `Typography` roles (`text-foreground`, `text-muted-foreground`) with
    `tabular-nums` (`format="numeric"`)
- **Light/Dark parity**: All six segment fills and track/text surfaces resolve through
  `packages/design-tokens` mode-aware CSS variables.
- **Non-color cues & Accessibility**: Every segment pairs color with a labeled legend entry and
  formatted byte value; the bar container exposes a localized `accessibilityLabel` summary, and
  each legend item exposes an explicit label + value for screen readers.
- **Minimum visible share**: `computeSegmentShares()` applies a small visual floor (`2.5%`) to any
  non-zero segment (normalizing totals cleanly) so a multi-megabyte category remains distinguishable
  beside a multi-gigabyte library without distorting zero-byte categories.

## 6. Files Changed & Audit Checklist

### Planned / Delivered Files
- `docs/references/data/storage-management.md` — this architecture & safety audit reference
- `docs/references/ui-capabilities.md` & `docs/references/shared-building-blocks.md` — public export & owner registry updates
- `src/shared/contracts/storage.ts`, `src/shared/contracts/backend.ts`, `src/shared/contracts/index.ts` — shared storage contract
- `src/backend/services/download/downloadFile.ts`, `src/backend/services/download/index.ts` — read-only `getActiveDownloadDestinations()` lease probe
- `src/backend/services/documentExport/DocumentExportRuntime.ts` — read-only `hasActiveWork()` lease probe
- `src/backend/utils/diagnosticTemporaryFiles.ts` — read-only `getActiveDiagnosticTemporaryRootUri()` lease probe
- `src/backend/services/storage/{storagePathGuard,storageFileSystem,storageProviders,tempCacheTargets,createStorageModule,index}.ts` + `README.md`
- `src/backend/services/storage/__tests__/{storagePathGuard,createStorageModule}.test.ts`
- `src/bootstrap/composition/createBackend.ts` — lazy `Backend.storage` composition
- `packages/ui/src/components/storage-breakdown-bar/{storage-breakdown-bar.tsx,index.ts}` + `__tests__/storage-breakdown-bar.test.tsx`
- `packages/ui/src/components/index.ts` — export `StorageBreakdownBar` and types
- `src/frontend/features/settings/data/{DataScreen.tsx,LocalStorageSection.tsx,formatLocalStorageSize.ts,README.md}`
- `src/frontend/i18n/locales/*.json` (all 13 locales, sorted flat keys, zero placeholders)

### Audit Checklist
- [x] 6-category breakdown (`conversations`, `files`, `voiceModels`, `miniApps`, `browserData`, `tempCache`) with zero double-counting
- [x] One-Tap Clear Cache strictly restricted to allowlisted unleased `tempCache` targets
- [x] Never touches chats, files, skills, backups, credentials, voice models, Mini App data, or browser cookies/logins
- [x] Voice model delete delegates through `voice.localModel.remove()` respecting active `VoiceRuntime` leases
- [x] Symlink & path-boundary guards reject traversal, non-`file://`, root deletion, and symlink escapes/cycles
- [x] Non-blocking & cancellable inspection (`AbortSignal` + `yieldToRuntime`)
- [x] Extensible M1/M3 provider hooks gracefully report `0 B` when absent
- [x] `StorageBreakdownBar` in `packages/ui` uses zero literal colors, zero `src/` imports, and full accessibility labels
- [x] `DataScreen` places **Local Storage** at top with zero `useEffect`, zero presentation props, and reclaimed-size `toast`
- [x] All 13 locale JSON catalogs updated with sorted flat keys and native translations; superseded `settings.data.runtimeCache.*` / `settings.data.storage` keys removed
- [x] `packages/universal` completely untouched; zero out-of-scope features (no HyperOS/test notifications, settings search, or AI diagnostics)

## 7. Verification & Intentionally Skipped Checks

Static checks executed in this implementation pass (see handoff report for exact outputs):
- `npx oxlint` on all changed/added source and test files
- `npx oxfmt --check` on all changed/added files
- `git diff --check`

Intentionally skipped checks (strictly forbidden by the current task's authorization guardrails; to be run by CI or an authorized verification step):
- `pnpm test` / Jest test execution (`storagePathGuard.test.ts`, `createStorageModule.test.ts`, `storage-breakdown-bar.test.tsx`)
- `pnpm typecheck` / `pnpm check:changed` / `pnpm i18n:check` / `pnpm design:check` / `pnpm ui:check-boundaries`
- Native builds, Expo dev-client packaging, and iOS/Android simulator/device visual verification in Light, Dark, and Reduce Motion modes
