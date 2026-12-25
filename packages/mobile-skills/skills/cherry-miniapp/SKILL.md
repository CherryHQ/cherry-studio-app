---
name: cherry-miniapp
description: Create or update a Cherry Studio MiniApp (.miniapp) package that runs on both Cherry Studio Desktop and Cherry Mobile using the standard manifest.json, window.cherry capabilities, and /__cherry/theme.css theme contract.
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry MiniApp

Build portable, installable `.miniapp` packages that follow the official Cherry Studio MiniApp standard and work seamlessly on both Cherry Mobile and Cherry Studio Desktop.

## When to use this Skill

- Use this Skill when the user explicitly asks to create, design, or modify a MiniApp (小程序 / installable `.miniapp` local app), or after the user chooses a MiniApp when offered the two-option choice.
- When the user asks for a single-page HTML file or an interactive custom tool, app, dashboard, or widget without locking in either a MiniApp or a standalone HTML-only file (and is not editing an existing installed MiniApp), ask the user via `ask_user_question` (or briefly in text if unavailable) to choose between: (1) an installable Cherry MiniApp (`.miniapp`, reusable, pinnable to the bottom dock, with persistent storage, app/AI capabilities, and a custom SVG icon) or (2) a standalone single-page HTML file (`.html`, lightweight one-off page).
- Do not guess by keywords alone; wait for the user's choice before generating the package.

## Package Structure

A `.miniapp` archive is a standard ZIP with `manifest.json` and the entry HTML at its root (plus optional relative assets):

- `manifest.json`: Required metadata and permissions.
- `index.html`: Entry HTML (`manifest.entry`).
- `./icon.svg`: Custom static SVG icon (recommended by default for new MiniApps).
- `./style.css`, `./app.js` (optional): Keep code modular when the app has substantial styling or logic.

## App Icon (`./icon.svg`)

Generate a bespoke static `./icon.svg` by default for new MiniApps (and update it whenever the user asks to design or customize the icon). Declare `"icon": { "path": "icon.svg" }` in `manifest.json` — `mini_app_pack` automatically computes/updates its SHA-256 checksum, rasterizes a universal `128x128` `icon.png` for Cherry Studio Desktop compatibility when Skia is active, and keeps `icon.svg` in the archive for future edits.

SVG icon rules:
- Include `xmlns="http://www.w3.org/2000/svg"` and a square `viewBox="0 0 64 64"`.
- Always draw a **full-bleed `64x64` background plate** first (`<rect width="64" height="64" fill="..." />` using a cohesive solid color or `linearGradient` / `radialGradient`) so the icon reads as a finished App Icon in lists, sheets, and the bottom navigation dock in both Light and Dark modes—never leave a bare transparent background with thin dark strokes.
- Use only pure static vector primitives (`rect`, `circle`, `ellipse`, `path`, `polygon`, `line`, `g`, `defs`, `linearGradient`, `radialGradient`, `clipPath`, `stop`).
- Keep the foreground motif high-contrast and centered within roughly 15% safe padding (`10..54`) on all sides so rounded-square (`25%` radius) clipping never crops it.
- Never use `<script>`, `<foreignObject>`, event-handler attributes (`on*`), `<!DOCTYPE>`/`<!ENTITY>`, or external URLs.
- Keep the icon compact (target <= 8 KB).

### `manifest.json` Schema

```json
{
  "id": "local.cherry.my-tool",
  "name": { "zh": "我的工具", "en": "My Tool" },
  "description": { "zh": "简短说明", "en": "Short description" },
  "version": "1.0.0",
  "entry": "index.html",
  "permissions": ["storage.get", "storage.set"],
  "optionalPermissions": ["ai.chat", "clipboard.write", "notification.show"],
  "network": []
}
```

Rules:
- `id`: lowercase reverse-DNS (`a-z0-9.-`, at least 2 segments, <= 120 chars). Never use the reserved `com.cherrystudio.*` prefix.
- `name` / `description` / optional `releaseNotes`: provide localized `{ "zh": "...", "en": "..." }` maps by default so the package works seamlessly across Chinese (Simplified & Traditional fallback via `"zh"`, plus optional `"zh-TW"` when dedicated Traditional copy is needed) and international users on both Mobile and Desktop. Keep `name` <= 64 chars, `description` <= 200 chars, and `releaseNotes` <= 500 chars.
- `version`: valid semver (e.g. `1.0.0`).
- `permissions` / `optionalPermissions`: only request permissions the app actually uses; never overlap between the two lists.
  - Leaves: `ai.chat`, `storage.get`, `storage.set`, `storage.delete`, `storage.keys`, `file.save`, `file.load`, `file.list`, `file.delete`, `file.export`, `notification.show`, `network.fetch`, `clipboard.read`, `clipboard.write`.
  - Wildcards: `ai.*`, `storage.*`, `file.*`, `notification.*`, `network.*`, `clipboard.*`.
- `network`: list exact bare HTTPS hostnames (e.g. `api.github.com`) only if `network.fetch` is requested. No protocols, ports, wildcards, or IP literals.

## `window.cherry` Capabilities

Every method returns a Promise (except `cherry.on`, which returns an unsubscribe function). Errors reject with `{ name, message }` where `name` is one of `PermissionDenied`, `QuotaExceeded`, `RateLimited`, `Unavailable`, `InvalidArgument`, `Cancelled`, `Internal`.

- `cherry.app.getInfo()` -> `{ appId, version, hostVersion, locale }`
- `cherry.app.getPermissions()` -> `Record<string, boolean>`
- `cherry.ai.getCapabilities({ model?: 'default' | 'quick' })` -> `{ available: false } | { available: true, reasoning, contextWindow }` (`contextWindow` is `number | null`)
- `cherry.ai.chat({ messages: [{ role, content }], reasoning?: 'on' | 'off', model?: 'default' | 'quick' }, { onChunk: (text) => ..., onReasoningChunk?: (text) => ..., callId? })` -> streams plain text deltas to `onChunk` (Desktop-compatible) and optional reasoning deltas to `onReasoningChunk`, resolves `{ ok: true }`. Never ask the user for API keys or model IDs — Cherry routes slots securely.
- `cherry.ai.cancel(callId)` -> cancels an active AI stream.
- `cherry.storage` supports `get(key: string)` -> `{ value: string | null }`, `set(key: string, value: string)` -> `{ ok: true }`, `delete(key: string)`, `keys()` -> `{ keys: string[] }`, and `usage()`.
- `cherry.file`: `save(name, base64)`, `load(name)` -> `{ data }`, `list()` -> `{ names }`, `delete(name)`, `usage()`, `export(name, { suggestedName? })`.
- `cherry.network.fetch({ url, method?, headers?, body? })` -> `{ status, headers, body }` (base64 body; HTTPS hosts declared in `manifest.network` only).
- `cherry.clipboard`: `read()` -> `{ text }`, `write({ text })`.
- `cherry.notification.show({ title, body? })`.
- `cherry.on('app.visibilityChange', ({ visible }) => ...)` / `cherry.on('app.localeChange', ({ locale }) => ...)` / `cherry.on('app.topInsetChange', ({ topInset }) => ...)` / `cherry.on('app.dockInsetChange', ({ dockInset }) => ...)`.

### Saving and restoring state on Mobile and Desktop

Use `cherry.storage` for preferences and small saves. Use nonempty string keys up to 256 UTF-8 bytes.
**Values must be strings.** Passing a plain object directly to `set` triggers `InvalidArgument` on
Mobile and can save `[object Object]` on Desktop. Store plain text directly. For objects and arrays,
serialize once with `JSON.stringify` before writing and parse the returned `value` when reading.

```js
const SAVE_KEY = 'progress.v1';

async function loadProgress() {
  const { value } = await cherry.storage.get(SAVE_KEY);
  return value === null ? { level: 1 } : JSON.parse(value);
}

async function saveProgress(progress) {
  await cherry.storage.set(SAVE_KEY, JSON.stringify(progress));
}
```

Initialize defaults only when `value === null` (missing key). If reading or parsing fails, preserve
the existing save and surface the error. Confirm a save only after `set` resolves. Treat
`InvalidArgument` as an input error and fix the arguments before retrying. Avoid relying on WebView
`localStorage` for recovery because a package update can change the page origin.

### Mobile records, voice and media

Mobile-only permissions require a mobile manifest. For a portable package, stick to the common
permission list above. A MiniApp can run independently of an Agent. Only ask for capabilities the
user needs. Check `await cherry.app.getPermissions()` at the point of use. A user can disable any
grant, including after restore. Offer a manual alternative when appropriate.

- For structured records, declare `db.read` and/or `db.write` (`db.*` for both). The host supplies the app identity. Never pass SQL or an app ID.
- `await cherry.db.insert('expenses', { amount: 20, category: 'food' })` returns `{ id }`. Use `update(collection, id, completeData)` to replace the object or `delete(collection, id)` to remove it.
- `await cherry.db.query('expenses', { where: { category: 'food' }, orderBy: { field: 'amount', direction: 'desc' }, limit: 50, offset: 0 })` returns an array of `{ id, data, createdAt, updatedAt }`. Options are optional. Filters match top-level scalar fields by equality. The default page has 50 records and the maximum is 500.
- `count(collection, { where })` returns a number. `aggregate(collection, { where, op: 'sum', field: 'amount' })` accepts `sum`, `avg`, `min`, or `max` on numeric fields and returns a number or null.
- `batch([{ op: 'insert', collection: 'expenses', data: { amount: 20 } }])` commits up to 500 insert, update or delete operations together and returns `{ ids }`. Updates and deletes need an `id`.
- Declare the matching `media.pickImage`, `media.takePhoto` or `media.pickFile` permission plus `file.save`. Each method opens the system chooser or camera and returns `{ name, size, mediaType }` for the private copy, or null on cancellation. Start it on an explicit user action.
- With `file.load` and `ai.chat`, check `inputModalities` from `ai.getCapabilities()` for `image`. A user message can carry `{ role: 'user', content: 'Describe this', images: [photo.name] }`. Supply private filenames for JPEG, PNG, GIF or WebP images, up to 10 MiB in total.
- Declare `voice.speak` for `cherry.voice.speak(text)`, `stopSpeaking()` and `listVoices()`. Declare `voice.dictate` for `dictate()` and `stopDictation()`. The pending dictation resolves to `{ text }` after capture ends. With `voice.transcribe` and `file.load`, `transcribe(name)` returns `{ text, durationSeconds }` for a private audio file. Check `cherry.voice.getCapabilities()` for `speak`, `dictate` and `transcribe` availability. Voice and media namespaces also accept `voice.*` and `media.*`.

### Existing App Capabilities (`window.cherry.host.*`) — Mobile Extension

On Cherry Mobile, MiniApps can also call existing app capabilities safely without ever seeing API keys, OAuth tokens, or raw provider credentials (Desktop simply lacks `window.cherry.host`, so feature-detect `window.cherry.host` when cross-platform compatibility matters):

- `cherry.host.getCapabilities()` -> lists available built-in tools (`web_search`, `web_fetch`, `translate`, `generate_image`) with their JSON schemas. Declare the matching permission for each tool, respectively `host.webSearch`, `host.webFetch`, `host.translate` and `host.generateImage`. Only granted tools are listed.
- `cherry.host.invoke(capabilityId, args)` -> executes an allowed built-in tool.
- Shorthands: `cherry.host.webSearch(args)`, `cherry.host.webFetch(args)`, `cherry.host.translate({ text, language? })`, `cherry.host.generateImage(args)`.
- `cherry.host.listMcpTools()` -> requires `host.mcp` and lists enabled MCP servers and built-in plugins (Feishu, Notion, GitHub, Amap, DingTalk, WeCom, etc.) with credential fields stripped.
- `cherry.host.callMcpTool({ serverId, toolName, args })` -> requires `host.mcp` and per-call user confirmation. Image generation also requires per-call confirmation.
- Local file tools such as `query_data` are build-time Agent tools, not runtime `window.cherry.host` APIs. When pre-aggregating local CSV/XLSX/SQLite tables into a MiniApp before packaging, compare `rows.length` against `total` and `matched` (`query_data` defaults to 20 rows and caps at 100) and label any Top-N subset explicitly.

## Theming, Localization & Mobile Ergonomics

1. Include `<link rel="stylesheet" href="/__cherry/theme.css" />` in `<head>` and style with Cherry semantic tokens (`var(--background)`, `var(--foreground)`, `var(--card)`, `var(--primary)`, `var(--primary-foreground)`, `var(--muted)`, `var(--muted-foreground)`, `var(--border)`, `var(--destructive)`, `var(--success)`, `var(--warning)`, `var(--info)`). Both Light and Dark modes follow automatically.
2. Follow the host UI language inside the MiniApp (`zh` / `en` bilingual UI by default, unless the user explicitly asks for another language set): read `(await cherry.app.getInfo()).locale` on startup (`locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'`), subscribe to `cherry.on('app.localeChange', ({ locale }) => ...)` to update visible labels/placeholders live, and instruct `cherry.ai.chat` system prompts to reply in the user's input language (falling back to the active host `locale`).
3. Design mobile-first responsive layouts (`min-height: 100dvh`, touch targets >= 44px, readable typography, no horizontal overflow on 375px viewports). The WebView renders edge-to-edge under floating glass top capsule buttons and (when pinned) the bottom dock: full-bleed hero backgrounds may extend to `y = 0`, while top titles/controls should clear `var(--cherry-top-inset, env(safe-area-inset-top, 0px))` and bottom actions/content should clear `max(env(safe-area-inset-bottom, 0px), var(--cherry-dock-inset, 0px))`.
4. Never rely on external CDN scripts, external fonts, or unguarded `fetch('https://...')` — the WebView enforces strict CSP (`connect-src 'none'`). Use pure vanilla HTML/CSS/JS and `window.cherry.*`.
5. Always handle permission denials (`err.name === 'PermissionDenied'`) and AI unavailability (`!caps.available`) gracefully in the UI, and provide a Stop button wired to `cherry.ai.cancel(callId)` during streaming.
6. Escape user or AI text safely (use `textContent` instead of raw `innerHTML` for untrusted text).

## Editing Existing MiniApps & Delivery

When updating an installed MiniApp, call `mini_app_read` first (with `appId`, or omit `appId` to list installed apps) to inspect its current files, `manifest.id`, and `storageKeys`. Keep the same `manifest.id`, bump `version`, and preserve existing `cherry.storage` key schemas so user data survives upgrades.

Once the files are ready, call `mini_app_pack` with the `files` array (`manifest.json`, `index.html`, `./icon.svg`, and any local `./` assets). When updating an installed MiniApp, prefer passing `base_app_id` (plus only the changed `files` and optional `remove_paths`) so untouched binary/text assets are preserved automatically. For small MiniApps, pass inline `{ path, content }` entries directly. For large multi-file MiniApps (such as 3D games), author/edit intermediate source files via `write_file` (passing `save_to_library: false` so they stay conversation-only and do not clutter the user's File Library) / `edit_file`, and pass `{ path, file_entry_id }` references to `mini_app_pack` so large source files are packed instantly without re-emitting them inline and only the final `.miniapp` archive enters the File Library.

Because `save_to_library: false` requires a plain filename (no `/` separators) and repeated same-turn writes with the same filename update the draft in place, flatten nested source filenames uniquely when authoring multiple files that share a basename:

| Conversation-only `write_file` filename | `mini_app_pack` package path |
| --- | --- |
| `src-index.js` | `src/index.js` |
| `vendor-index.js` | `vendor/index.js` |

For segmented writes (`mode: "part"` / `"finish"`), `save_to_library: false` set on `part: 1` is isolated from library writes and inherited on subsequent calls (you may also repeat `save_to_library: false` on `finish`). The tool validates the manifest and static SVG icon, publishes a new version of the logical `.miniapp` file for the same `manifest.id` (the library lists only the latest version while keeping history for earlier chat references), and renders an install / one-tap update card directly in chat.
