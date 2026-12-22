# Cherry Mobile MiniApps

Cherry Mobile supports installing, authoring, running, and exporting portable `.miniapp` packages
aligned with Cherry Studio Desktop's `.miniapp` specification and `window.cherry` capability
contract, using a pure-TypeScript runtime without native custom-scheme modules or SQLite schema
changes.

## Architecture

- **Shared contract & runtime helpers** (`src/shared/miniApp/`):
  - `manifest.ts`: Desktop-aligned `manifest.json` and HTTPS distribution manifest validator,
    wildcard permission expansion, semver comparison, and `MiniAppError` (7 standard error codes).
  - `themeCss.ts`: Generates `/__cherry/theme.css` from Cherry Mobile's Geist/Shadcn light and dark
    semantic palette.
  - `htmlAssembler.ts`: Pure-TS static loader that replaces `/__cherry/theme.css`, inlines relative
    `./` stylesheets, scripts, and small images, injects strict CSP + viewport metadata, and wraps
    standalone HTML files into standard `.miniapp` packages.
  - `bridgeProtocol.ts`: Frozen `window.cherry` injection script (`app`, `ai`, `storage`, `file`,
    `network`, `clipboard`, `notification`, `on`), package-relative `fetch('./...')` bridge shim,
    reload generation guards, and runtime error forwarding.
- **Backend workflow** (`src/backend/services/miniApp/`):
  - `miniAppArchive.ts`: Reuses shared `zipReader`, `zipWriter`, `sha256`, and
    `isStaticDownloadedSvg` to enforce Desktop archive limits, single wrapper-folder descent, icon
    SHA-256 verification, and static SVG icon safety (`xmlns="http://www.w3.org/2000/svg"`, no
    scripts or external references).
  - `FileMiniAppStore.ts`: Persists installed apps and per-app KV/file data under
    `storageDirectory()/Data/MiniApps/` (profile-isolated and measured by `Backend.storage`), using
    `.bak` last-known-good backups and corrupt-JSON refusal.
  - `miniAppAiRunner.ts`: Resolves `default` / `quick` model slots without exposing provider IDs,
    model IDs, or credentials to MiniApps; streams deltas via `RuntimeTextGenerator.generateText`
    and attributes usage with `source.type = 'mini-app'`.
  - `miniAppCapabilities.ts`: Host-side permission, quota, rate-limit, foreground-visibility, and
    HTTPS SSRF enforcement (`isPublicWebUrl` + `manifest.network` allowlist).
  - `miniAppHostCapabilities.ts`: Exposes selected mobile app capabilities via
    `window.cherry.host.*` (web search/fetch, translation, image generation, and enabled
    MCP/built-in plugins; device and file-library tools are intentionally excluded) while stripping
    internal endpoint URLs/connection keys and redacting secrets from returned errors and values so
    API keys and credentials never reach MiniApp JS.
  - `createMiniAppModule.ts`: Exposed as `Backend.miniApps` via `createBackend.ts`.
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
  - Agent tools `mini_app_pack` (`src/backend/ai/agent/tools/miniAppPackTool.ts`) and
    `mini_app_read` (`src/backend/ai/agent/tools/miniAppReadTool.ts`) for conversational creation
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
