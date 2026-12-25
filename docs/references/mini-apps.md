# Cherry Mobile MiniApps

Cherry Mobile supports installing, authoring, running, and exporting portable `.miniapp` packages
aligned with Cherry Studio Desktop's `.miniapp` specification and `window.cherry` capability
contract. A MiniApp runs independently of any Agent. The user can create or edit one with the
authoring tools. Each running document can only use the grants held by its installation.

## Architecture

- **Shared contract & runtime helpers** (`src/shared/miniApp/`):
  - `manifest.ts`: Desktop-aligned `manifest.json` and HTTPS distribution manifest validator,
    wildcard permission expansion, semver comparison, and `MiniAppError` (7 standard error codes).
  - `themeCss.ts`: Generates `/__cherry/theme.css` from Cherry Mobile's Geist/Shadcn light and dark
    semantic palette.
  - `htmlAssembler.ts`: Pure-TS static loader that replaces `/__cherry/theme.css`, inlines relative
    `./` stylesheets, scripts, and small images, injects strict CSP + viewport metadata, and wraps
    standalone HTML files into standard `.miniapp` packages.
  - `bridgeProtocol.ts`: Frozen `window.cherry` injection script (`app`, `ai`, `storage`, `db`, `voice`, `media`, `host`, `file`,
    `network`, `clipboard`, `notification`, `on`), package-relative `fetch('./...')` bridge shim,
    reload generation guards, and runtime error forwarding.
- **Backend workflow** (`src/backend/services/miniApps/`):
  - `miniAppArchive.ts`: Reuses shared `zipReader`, `zipWriter`, `sha256`, `imageFileTypes`, and
    `isStaticDownloadedSvg` to enforce Desktop archive limits, single wrapper-folder descent, icon
    SHA-256 and raster magic-byte verification, and static SVG icon safety
    (`xmlns="http://www.w3.org/2000/svg"`, no scripts or external references).
  - `miniAppIconRasterizer.ts`: Rasterizes static `icon.svg` files into universal `128x128`
    `icon.png` assets via offscreen Skia when active so packages authored on Mobile display crisp
    icons on both Mobile and Desktop while keeping `icon.svg` for future edits.
  - `MiniAppStore.ts` serializes changes for each app and publishes packages through
    `MiniAppService`. A new archive is written under a fresh key before the database transaction.
    The previous archive is removed after commit. A failed commit leaves the previous app usable.
  - `miniAppAiRunner.ts`: Resolves `default` / `quick` model slots without exposing provider IDs,
    model IDs, or credentials to MiniApps; streams deltas via `RuntimeTextGenerator.generateText`
    and attributes usage with `source.type = 'mini-app'`.
  - `miniAppCapabilities.ts`: Host-side permission, quota, rate-limit, foreground-visibility, and
    HTTPS SSRF enforcement (`isPublicWebUrl` + `manifest.network` allowlist).
  - `miniAppHostCapabilities.ts`: Exposes selected mobile app capabilities via
    `window.cherry.host.*` (web search/fetch, translation, image generation, and enabled
    MCP/built-in plugins) while stripping
    internal endpoint URLs/connection keys and redacting secrets from returned errors and values so
    API keys and credentials never reach MiniApp JS.
  - `createMiniAppModule.ts`: Exposed as `Backend.miniApps` via `workflows/index.ts`.
- **Bottom-Bar Pinning & Authoring / UI**:
  - `ui.navigation.pinned_tabs` accepts both static module IDs and `miniApp:<appId>` dock pins
    (without modifying the sidebar). Tapping a pinned MiniApp opens `/mini-apps/pinned/[appId]`
    with the floating bottom dock visible.
  - The Runner renders `<WebSurface>` edge-to-edge from `y = 0` with CherryUI floating glass
    capsule controls (`Surface` + `HeaderIconButton` + `ActionMenu`: leading back/drawer circle on
    the left, `Edit with AI` + `More` pill on the right) and injects live `--cherry-top-inset` and
    `--cherry-dock-inset` CSS variables via the bridge.
  - Built-in Skill `cherry-miniapp` in `packages/mobile-skills/skills/cherry-miniapp/SKILL.md`
    (with static `./icon.svg` authoring spec: `viewBox="0 0 64 64"`, pure static SVG primitives,
    centered safe padding).
  - Explicit MiniApp vs standalone single-page HTML selection: `turnPreparation.ts` offers
    `cherry-miniapp` whenever `mini_app_pack` is available (no keyword matching), and
    `agentSystemPrompt.ts` instructs the Agent to ask the user to choose between an installable
    `.miniapp` and a standalone `.html` file via `ask_user_question` when the request is ambiguous.
  - Agent tools `mini_app_pack` (`src/backend/ai/agent/tools/miniApp/pack/index.ts`) and
    `mini_app_read` (`src/backend/ai/agent/tools/miniApp/read/index.ts`) for conversational creation
    and in-place iteration. `mini_app_pack` accepts either inline `{ path, content }` or authorized
    `{ path, file_entry_id }` references (for large multi-file apps written via `write_file` with
    `save_to_library: false` so intermediate sources stay conversation-only), writes
    canonical `<slug>.miniapp` archives, refreshes icon SHA-256 hashes (auto-wiring `icon.svg` when
    omitted), and publishes a new version of the logical `.miniapp` file verified by `manifest.id`
    (the library lists only the latest version while preserving older `fileEntryId` versions for
    earlier chat messages). Supports incremental updates via `base_app_id` + `remove_paths`.
  - Shared `MiniAppIcon`, install sheet, and chat tool card (with one-tap **Update** when no new
    permissions, network hosts, or downgrade are introduced) in `src/frontend/components/MiniApp/`.
  - Hub, Detail sheet, and fullscreen/docked `<WebSurface>` runner (with permanent `Edit with AI`
    action) in `src/frontend/features/miniApps/`.


## Data ownership

The active profile's `cherry.db` owns the following tables. The first three follow the desktop
catalog, installation and grant names. Mobile supports packaged apps. Desktop preset sites and
rollback snapshots are outside the mobile model.

| Table | Key | Owned data |
| --- | --- | --- |
| `mini_app` | `app_id` | Catalog name, entry URL, kind, status, order key and last open time |
| `mini_app_installation` | `app_id` | Version, desktop tree digest, source origins, manifest, expanded declarations, AI slots and mobile resource keys |
| `mini_app_grant` | `id`, unique `(app_id, permission)` | Individual grants and the version at which the user granted each one |
| `mini_app_storage` | `(app_id, key)` | String values for `cherry.storage` |
| `mini_app_record` | `(app_id, collection, id)` | JSON objects, creation and update times for `cherry.db` |

The catalog stores a stable English name. Display names resolve from `manifest_json` at the
current locale. The manifest declares permissions, while grant rows decide which declared leaves
are active. New optional permissions start off. One-tap updates check the incoming package against
current grants, confirmed declarations and network hosts inside the install transaction. Only
granted optional capabilities carry forward automatically. A running document owns its verified
package resources. Replacing the archive or clearing private data invalidates that document.
Queued writes recheck the current grants and document identity before executing. Cancellation
can roll back pending writes. A committed write returns its result even if the app loses focus.

Program bytes live in `Data/MiniApps/packages/<package_key>.miniapp`, packaged icons in
`Data/MiniApps/icons/<package_key>.<ext>`, and private files in `Data/MiniApps/data/<data_key>/`.
Updates preserve user data by default. Clearing data deletes KV and record rows and rotates the
private file key. Uninstall cascades to all child rows. Exporting a package shares only the program.
Full backup v4 includes the database, current packages, icons and private files. Restore keeps
app-private grants and requires new consent for external access.

## Mobile capabilities

The native bridge chooses the app identity. Record queries accept equality filters on scalar
top-level fields, ordering and pagination. Each write batch runs in one transaction. A collection
belongs to one app and never maps to an SQL identifier. An app can store up to 50,000 records and
50 MiB of record data, separate from 5 MiB of KV storage and 50 MiB of private files.

The system picker copies one user-selected item into private storage. AI user messages can include
`images` containing private filenames, with a combined limit of 10 MiB. Both the model and the
app's file-read grant must support the request. Speech uses Cherry's selected engines. Private
audio transcription uses a temporary copy so overwrites cannot change the input between chunks.
It returns the text directly without creating documents in the user's library.
Dictation, cloud speech operations, image generation and each MCP execution require confirmation.
See the [authoring guide](../../packages/mobile-skills/skills/cherry-miniapp/SKILL.md) for calls
and permission names.
