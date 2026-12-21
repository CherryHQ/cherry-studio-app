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

- Use this Skill when the user asks to create, design, or modify a MiniApp (小程序 / interactive local app / AI-powered mini tool) that they want to install, reuse, persist data in, or call Cherry's AI from.
- For one-off static pages or reports with no persistence or `window.cherry` capabilities, prefer `cherry-html` or plain chat responses instead.

## Package Structure

A `.miniapp` archive is a standard ZIP with `manifest.json` and the entry HTML at its root (plus optional relative assets):

- `manifest.json`: Required metadata and permissions.
- `index.html`: Entry HTML (`manifest.entry`).
- `./style.css`, `./app.js`, `./icon.svg` (optional): Keep code modular when the app has substantial styling or logic.

### `manifest.json` Schema

```json
{
  "id": "local.cherry.my-tool",
  "name": { "en": "My Tool", "zh-CN": "我的工具" },
  "description": { "en": "Short description", "zh-CN": "简短说明" },
  "version": "1.0.0",
  "entry": "index.html",
  "permissions": ["storage.*"],
  "optionalPermissions": ["ai.chat", "clipboard.write", "notification.show"],
  "network": []
}
```

Rules:
- `id`: lowercase reverse-DNS (`a-z0-9.-`, at least 2 segments, <= 120 chars).
- `version`: valid semver (e.g. `1.0.0`).
- `permissions` / `optionalPermissions`: only request permissions the app actually uses; never overlap between the two lists.
  - Leaves: `ai.chat`, `storage.get`, `storage.set`, `storage.delete`, `storage.keys`, `file.save`, `file.load`, `file.list`, `file.delete`, `file.export`, `notification.show`, `network.fetch`, `clipboard.read`, `clipboard.write`.
  - Wildcards: `ai.*`, `storage.*`, `file.*`, `notification.*`, `network.*`, `clipboard.*`.
- `network`: list exact bare HTTPS hostnames (e.g. `api.github.com`) only if `network.fetch` is requested. No protocols, ports, wildcards, or IP literals.

## `window.cherry` Capabilities

Every method returns a Promise (except `cherry.on`, which returns an unsubscribe function). Errors reject with `{ name, message }` where `name` is one of `PermissionDenied`, `QuotaExceeded`, `RateLimited`, `Unavailable`, `InvalidArgument`, `Cancelled`, `Internal`.

- `cherry.app.getInfo()` -> `{ appId, version, hostVersion, locale }`
- `cherry.app.getPermissions()` -> `Record<string, boolean>`
- `cherry.ai.getCapabilities({ model?: 'default' | 'quick' })` -> `{ available: false } | { available: true, reasoning, contextWindow }`
- `cherry.ai.chat({ messages: [{ role, content }], reasoning?, model?: 'default' | 'quick' }, { onChunk, callId? })` -> streams `{ delta?, reasoningDelta? }` to `onChunk`, resolves `{ ok: true }`. Never ask the user for API keys or model IDs — Cherry routes slots securely.
- `cherry.ai.cancel(callId)` -> cancels an active AI stream.
- `cherry.storage`: `get(key)` -> `{ value }`, `set(key, value)`, `delete(key)`, `keys()` -> `{ keys }`, `usage()`.
- `cherry.file`: `save(name, base64)`, `load(name)` -> `{ data }`, `list()` -> `{ names }`, `delete(name)`, `usage()`, `export(name, { suggestedName? })`.
- `cherry.network.fetch({ url, method?, headers?, body? })` -> `{ status, headers, body }` (base64 body; HTTPS hosts declared in `manifest.network` only).
- `cherry.clipboard`: `read()` -> `{ text }`, `write({ text })`.
- `cherry.notification.show({ title, body? })`.
- `cherry.on('app.visibilityChange', ({ visible }) => ...)` / `cherry.on('app.localeChange', ({ locale }) => ...)`.

## Theming & Mobile Ergonomics

1. Include `<link rel="stylesheet" href="/__cherry/theme.css" />` in `<head>` and style with Cherry semantic tokens (`var(--background)`, `var(--foreground)`, `var(--card)`, `var(--primary)`, `var(--primary-foreground)`, `var(--muted)`, `var(--muted-foreground)`, `var(--border)`, `var(--destructive)`, `var(--success)`, `var(--warning)`, `var(--info)`). Both Light and Dark modes follow automatically.
2. Design mobile-first responsive layouts (`min-height: 100dvh`, touch targets >= 44px, readable typography, safe-area bottom padding, no horizontal overflow on 375px viewports).
3. Never rely on external CDN scripts, external fonts, or unguarded `fetch('https://...')` — the WebView enforces strict CSP (`connect-src 'none'`). Use pure vanilla HTML/CSS/JS and `window.cherry.*`.
4. Always handle permission denials (`err.name === 'PermissionDenied'`) and AI unavailability (`!caps.available`) gracefully in the UI, and provide a Stop button wired to `cherry.ai.cancel(callId)` during streaming.
5. Escape user or AI text safely (use `textContent` instead of raw `innerHTML` for untrusted text).

## Packaging & Delivery

Once the files are ready, call `mini_app_pack` with the complete `files` array (`manifest.json`, `index.html`, and any local `./` assets). The tool validates the manifest, generates the `.miniapp` archive, and renders an installable MiniApp card directly in chat.
