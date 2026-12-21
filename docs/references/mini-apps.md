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
  - `miniAppArchive.ts`: Reuses shared `zipReader`, `zipWriter`, and `sha256` to enforce Desktop
    archive limits, single wrapper-folder descent, and icon SHA-256 verification.
  - `FileMiniAppStore.ts`: Persists installed apps and per-app KV/file data under
    `storageDirectory()/Data/MiniApps/` (profile-isolated and measured by `Backend.storage`), using
    `.bak` last-known-good backups and corrupt-JSON refusal.
  - `miniAppAiRunner.ts`: Resolves `default` / `quick` model slots without exposing provider IDs,
    model IDs, or credentials to MiniApps; streams deltas via `RuntimeTextGenerator.generateText`
    and attributes usage with `source.type = 'mini-app'`.
  - `miniAppCapabilities.ts`: Host-side permission, quota, rate-limit, foreground-visibility, and
    HTTPS SSRF enforcement (`isPublicWebUrl` + `manifest.network` allowlist).
  - `createMiniAppModule.ts`: Exposed as `Backend.miniApps` via `createBackend.ts`.
- **Authoring & UI**:
  - Built-in Skill `cherry-miniapp` in `packages/mobile-skills/skills/cherry-miniapp/SKILL.md`.
  - Agent tool `mini_app_pack` in `src/backend/ai/agent/tools/miniAppPackTool.ts`.
  - Shared install sheet & chat tool card in `src/frontend/components/MiniApp/`.
  - Hub, Detail sheet, and fullscreen `<WebSurface>` runner in `src/frontend/features/miniApps/`.
