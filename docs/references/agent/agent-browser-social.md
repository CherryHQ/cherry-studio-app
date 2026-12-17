# Agent Browser And Social Site Adapter Engine

This reference specifies Cherry Studio Mobile's persistent-login Agent Browser, the decoupled
`@cherrystudio/agent-browser` Site Adapter Engine, the 3-tier `webLookup` pipeline, and the
mandatory human-in-the-loop publishing and takeover gates.

## Architecture And Package Boundary

The subsystem splits strictly along Cherry Mobile's package and layer boundaries so browser policy,
in-page scripts, throttling, and publish-safety invariants remain pure, portable TypeScript with
zero React Native or Expo dependencies:

```mermaid
flowchart TD
    Chat["Chat / Agent Turn (Pi Durable)"] --> Tools["Built-in Tools\nsocial_search / social_read_post /\nsocial_trending / social_prepare_publish /\nbrowser_open_for_login / web_fetch"]
    Tools --> Lookup["3-Tier webLookup Router\n(packages/agent-browser)"]
    Lookup -->|Tier 1: Fast HTTP| WebSearch["WebSearchService\n(HTTP / Jina / Exa / Local)"]
    Lookup -->|Tier 2: Site Adapter| Engine["SiteAdapterEngine\n(packages/agent-browser)"]
    Lookup -->|Tier 3: General WebView| Bridge["BrowserPageBridge\n(AgentBrowserRuntime)"]
    Engine --> Queue["PerSiteSerialQueue\n(Single-slot + jitter)"]
    Engine --> UA["Domain UA Policy\n(Creator portals -> Desktop UA)"]
    Engine --> Gate["Hard Publish Gate\n(awaiting_user_publish_confirmation)"]
    Engine --> Bridge
    Bridge --> Host["AgentBrowserRunnerHost / AgentBrowserScreen\n(Persistent WKWebView / Android WebView)"]
    Host -->|Login / CAPTCHA / Pre-Publish| Overlay["AgentBrowserTakeoverHost\n(Mandatory User Preview & Takeover + Draft Replay)"]
```

| Layer | Owner | Responsibility |
| --- | --- | --- |
| Pure workspace package | `packages/agent-browser` (`@cherrystudio/agent-browser`) | Adapter contracts & registry, P0/P1 in-page JS adapter scripts, domain UA policy table, per-site serial queue + jitter throttling, hard publish-gate validator, 3-tier `webLookup` router, WebView bridge protocol, built-in creator portal bookmarks. Zero React/RN/Expo/app imports. |
| Shared contract | `src/shared/contracts/agentBrowser.ts` | Cross-layer `AgentBrowserModule` interface between frontend and backend. |
| App backend runtime | `src/backend/services/agentBrowser/AgentBrowserRuntime.ts` | Bridges `SiteAdapterEngine` to the live mounted WebView surface, tracks tabs/bookmarks/UA overrides/channel login state, executes per-domain cookie & storage clears, and queues interactive takeover handoffs (`login_required`, `captcha_required`, `risk_control_blocked`, `publish_confirmation`). |
| Built-in Agent tools | `src/backend/ai/agent/tools/browser/socialBrowserTools.ts` and `src/backend/ai/agent/tools/web/webLookup.ts` | Exposes `social_search`, `social_read_post`, `social_trending`, `social_prepare_publish`, and `browser_open_for_login`; upgrades `web_fetch` with optional Tier 2/Tier 3 fallback while keeping Tier 1 fast HTTP unchanged when sufficient. |
| Bundled mobile Skill | `packages/mobile-skills/skills/cherry-social-research/` | Guides cross-platform opinion synthesis (Xiaohongshu, Zhihu, Bilibili, Reddit, X) and safe semi-auto social drafting. |
| Frontend Browser & Takeover UI | `packages/ui/src/components/browser-chrome/`, `src/frontend/features/browser/`, and `src/frontend/appShell/agentBrowser/` | Full-bleed headerless mobile browser reachable from More Hub (`/browser`, `headerShown: false`, separating commanded `sourceUri` from observed `url`): razor-thin `2px` loading hairline (`Rest = Silent`), native 4-column Quick-Dial Start Page with quiet `bg-success` signed-in dots, floating thumb-zone Bottom Pill Omni-bar (`AA` Page Settings sheet + centered lock/hostname + inline URL editing + Reload/Stop), classic 5-slot bottom toolbar (`←`, `→`, `✦` Channels, `[N]` 2-column Visual Multi-Tab Card Grid, `···` More/Exit menu), `AgentBrowserRunnerHost` (mounted before `<RootStack />` behind opaque screens), `AgentBrowserTakeoverHost` (mounted in `PostSplashOverlays` with validated draft-only replay), and chat login/CAPTCHA handoff cards. |

## OpenCLI / bb-browser / Agent-Reach Pattern Adaptation

Cherry Mobile adapts the core mobile-safe ideas of OpenCLI, bb-browser, and Agent-Reach without
copying fragile desktop daemon or reverse-engineered scraper mechanics:

1. **Reuse the user's real authenticated WebView session.** Instead of exporting cookies to third-party
   HTTP clients or re-implementing proprietary request signatures, adapters execute read-only DOM /
   hydration-state (`__INITIAL_STATE__`, `__NEXT_DATA__`, structured DOM selectors) and same-origin
   `fetch(..., { credentials: 'include' })` scripts directly inside the app's persistent WebView
   (`sharedCookiesEnabled`, `thirdPartyCookiesEnabled`, `domStorageEnabled`, `incognito={false}`).
2. **Never reverse-engineer anti-bot signing or bypass CAPTCHAs.** No adapter computes obfuscated
   signature headers (such as MediaCrawler-style `x-s` / `x-t` / `x-s-common` generators) and no
   adapter solves, clicks through, waits out, or bypasses CAPTCHAs or verification gates. Whenever a
   site presents a login wall, CAPTCHA, or risk-control challenge, the adapter returns a typed error
   (`login_required`, `captcha_required`, or `risk_control_blocked`) and surfaces a takeover card so
   the user can sign in or complete verification directly in the visible WebView.
3. **Structured, bounded output schemas.** Every adapter normalizes raw page structures into compact,
   validated `SocialPost`, `SocialComment`, `SocialSearchResult`, `SocialTrendingItem`, or
   `SocialDraftPreparationResult` objects so model context stays small and deterministic.

## 3-Tier `webLookup` Flow

`web_fetch` upgrades to a 3-tier strategy in `src/backend/ai/agent/tools/web/webLookup.ts` backed by
`routeWebFetch` in `packages/agent-browser/src/webLookupRouter.ts`:

```mermaid
flowchart LR
    URL["Known URL(s)"] --> CheckSite{"Known social\nsite adapter?"}
    CheckSite -->|No| T1["Tier 1: Fast HTTP\n(WebSearchService.fetchUrls)"]
    CheckSite -->|Yes & browser bridge ready| T2["Tier 2: Site Adapter\n(in-page DOM / same-origin fetch)"]
    CheckSite -->|Yes, bridge unavailable| T1
    T1 -->|Readable content| Done["Return bounded results + cite IDs"]
    T1 -->|Empty / 403 / 412 / JS shell / login wall| T2Check{"Adapter exists?"}
    T2Check -->|Yes| T2
    T2Check -->|No| T3["Tier 3: General Persistent WebView\n(DOM readability extract)"]
    T2 -->|Structured post/comments| Done
    T2 -->|login_required / captcha_required / risk_control_blocked| Handoff["Return typed handoff payload\n-> Chat Handoff Card + Browser Takeover"]
    T2 -->|Adapter parse miss| T3
    T3 -->|Readable content| Done
    T3 -->|Login / CAPTCHA wall| Handoff
    T3 -->|Unrecoverable error| Fail["Return WebLookupError preserving partial sources"]
```

- **Tier 1 (Fast HTTP)** remains the primary low-latency path for ordinary articles, docs, and APIs,
  and preserves existing `WebSearchService` failure groups, stop policy, and `boundWebFetchResults`
  token budgets.
- **Tier 2 (Site Adapter)** runs first for matched social URLs when the persistent browser bridge is
  mounted, or as an escalation when Tier 1 returns an empty extraction, JS-only shell, HTTP 401/403/412,
  or login-wall stub.
- **Tier 3 (General Persistent WebView)** renders authenticated or client-rendered SPAs in the
  persistent WebView and extracts readable title/body text while checking for login/CAPTCHA markers.
- **Login / CAPTCHA Handoff Card:** When Tier 2 or Tier 3 returns `login_required`,
  `captcha_required`, or `risk_control_blocked`, `webLookup` attaches a structured `handoff` object
  (`siteId`, `url`, `reason`, `requiresUserTakeover: true`) so chat renders a one-tap card to open
  the persistent Agent Browser for manual sign-in or verification.

## Social Platform Support Matrix

### P0 Platforms (Read + Semi-Auto Draft/Compose Fill)

| Platform | Site ID | Read Capabilities | Semi-Auto Draft Target | UA Policy | Risk Queue |
| --- | --- | --- | --- | --- | --- |
| Xiaohongshu | `xiaohongshu` | `search`, `read_post` (note + comments), `trending` | `creator.xiaohongshu.com/publish/publish` (title, body, tags, media note) | Auto Desktop UA on `creator.xiaohongshu.com` | Single-slot serial + jitter (`1800ms..3400ms`) |
| Zhihu | `zhihu` | `trending` (hot list), `search`, `read_post` (question/answers) | `www.zhihu.com` / `zhuanlan.zhihu.com/write` (pin/article draft fill) | Auto Desktop UA on `zhuanlan.zhihu.com` | Single-slot serial (`400ms..900ms`) |
| Bilibili | `bilibili` | `search`, `trending` (hot), `read_post` (video info + subtitles) | `t.bilibili.com` / `member.bilibili.com` (dynamic draft fill) | Auto Desktop UA on `member.bilibili.com` | Single-slot serial (`500ms..1100ms`) |
| Weibo | `weibo` | `trending` (hot search), `search`, `read_post` (post + comments) | `weibo.com` (compose box fill) | Auto Desktop UA on `weibo.com` | Single-slot serial + jitter (`1600ms..3200ms`) |
| Jike | `jike` | `search`, `trending` (feed), `read_post` (post + comments) | `web.okjike.com` (compose box fill) | Auto Desktop UA on `web.okjike.com` | Single-slot serial (`500ms..1000ms`) |
| X / Twitter | `x` | `search`, `trending` (timeline), `read_post` (thread) | `x.com/compose/post` (compose box fill) | Auto Desktop UA on `x.com` | Single-slot serial (`800ms..1600ms`) |

### P1 Platforms (Read-Only / Draft Helpers)

| Platform | Site ID | Capabilities | Draft Helper | UA Policy |
| --- | --- | --- | --- | --- |
| WeChat MP | `wechat-mp` | `read_post` (`mp.weixin.qq.com/s/...` article read) | `mp.weixin.qq.com` creator draft helper (`prepare_publish`) | Auto Desktop UA on `mp.weixin.qq.com` |
| Reddit | `reddit` | `search`, `read_post` (post + comments), `trending` | Read-only | Mobile / Auto |
| V2EX | `v2ex` | `search`, `read_post` (topic + replies), `trending` | Read-only | Mobile / Auto |
| Douban | `douban` | `search`, `read_post` (note/review/topic), `trending` | Read-only | Mobile / Auto |
| YouTube | `youtube` | `search`, `read_post` (video metadata + transcript tracks), `trending` | Read-only | Auto Desktop UA on `studio.youtube.com` |

### Explicit Non-Goals

- **No reverse-engineered anti-bot signatures** (never emulate MediaCrawler or sign private mobile APIs).
- **No CAPTCHA solving, clicking, or bypass** of any kind.
- **No publishing adapters for WeChat Moments, Instagram, or TikTok.**
- **No modifications to `packages/universal`.**

## Hard Semi-Auto Publish Gate And Anti-Risk Throttling

### Publish Safety Invariant

Every publish/compose workflow enforces two independent barriers:

1. **Tool Approval Policy:** `social_prepare_publish` is registered with `defaultApproval: 'ask'`
   and `autoApprovalEligible: false` in `src/shared/data/types/builtInTool.ts`, so even Agents in
   global auto-approval mode must ask before filling a creator draft.
2. **Hard Engine & Script Invariant (`packages/agent-browser/src/publishGate.ts`):**
   - Adapter scripts for `prepare_publish` are restricted to filling title, body, tags, or saving a
     local draft. `assertDraftOnlyScript()` rejects any publish script containing click/submit calls
     targeting publish/send/post controls.
   - `assertPublishGateCompliance()` requires every `prepare_publish` output to return:
     - `status: 'awaiting_user_publish_confirmation'`
     - `autoPublished: false`
     - `requiresUserConfirmation: true`
     - `handoffUrl` pointing to the creator editor tab
   - `AgentBrowserRuntime` validates `targetUrl` against the adapter's own domains (rejecting
     cross-site URLs with `navigation_blocked`), attaches the statically verified draft-only replay
     script (`draftFillScript`) onto the takeover request, and opens the **User Preview & Takeover
     Overlay** so the visible creator WebView displays the pre-filled draft for the human user to
     review and manually tap Publish if ready.

### Per-Site Serial Execution And Jittered Throttling

`PerSiteSerialQueue` (`packages/agent-browser/src/serialQueue.ts`) enforces strict single-slot serial
execution per site key (concurrency = 1) with deterministic base delay plus bounded random jitter:

- **High-sensitivity risk-controlled sites** (`xiaohongshu`, `weibo`, `douyin`): minimum gap
  `1600ms–1800ms` plus up to `1600ms` jitter between consecutive commands, preventing burst
  parallel scraping patterns that trigger account risk controls.
- **Standard social sites** (`zhihu`, `bilibili`, `jike`, `x`, `wechat-mp`, `reddit`, `v2ex`,
  `douban`, `youtube`): single-slot serial execution with lighter `400ms–800ms` spacing.
- Caller `AbortSignal`s cancel waiting queue entries cleanly without wedging subsequent tasks.

## Domain User-Agent Policy Table

`resolveUserAgentPolicy` (`packages/agent-browser/src/uaPolicy.ts`) resolves `auto | desktop | mobile`:

- **Auto Desktop UA** is applied automatically for desktop-only creator portals and web apps:
  `creator.xiaohongshu.com`, `mp.weixin.qq.com`, `member.bilibili.com`, `zhuanlan.zhihu.com`,
  `weibo.com`, `web.okjike.com`, `x.com`, `twitter.com`, `studio.youtube.com`.
- **Default Mobile UA** applies to ordinary mobile-friendly web pages and article views.
- Users can select **Auto (Recommended) / Desktop / Mobile** manually per tab from the `AA` **Page Settings** sheet opened from the bottom Omni-bar (`AA` highlights softly in monochrome when Desktop UA is active and stays quiet at rest in Mobile UA).

## Privacy And Cookie Isolation

- Cookies and `localStorage`/`sessionStorage` live inside the OS-managed WKWebView (iOS) /
  Android WebView persistent cookie store (`incognito={false}`, `sharedCookiesEnabled`,
  `thirdPartyCookiesEnabled`, `domStorageEnabled`).
- **Zero credential exfiltration:** Adapter scripts never read `document.cookie`, session tokens,
  or password fields into tool outputs returned to the LLM. Login detection inspects only structural
  login-wall cues and authenticated user handle presence.
- **Per-Domain Cookie & Storage Clear:** Users can inspect channel login statuses and clear
  per-domain cookies, `localStorage`, and `sessionStorage` from the Agent Browser Channel Manager.
- **Explicit Takeover Boundary:** Login walls, CAPTCHAs, and pre-publish reviews always pause
  automation and hand full control of the visible WebView to the user.

## Audit Checklist

- [x] `packages/agent-browser` contains pure TypeScript with zero React, React Native, or Expo imports.
- [x] `packages/universal` is completely untouched.
- [x] Domain UA policy auto-selects Desktop UA for `creator.xiaohongshu.com`, `mp.weixin.qq.com`,
      `member.bilibili.com`, and supports manual Desktop/Mobile/Auto override.
- [x] Per-site single-slot serial queue + jittered throttling covers Xiaohongshu, Weibo, and Douyin.
- [x] All 6 P0 adapters (Xiaohongshu, Zhihu, Bilibili, Weibo, Jike, X) and 5 P1 adapters
      (WeChat MP, Reddit, V2EX, Douban, YouTube) use in-page DOM/state/same-origin fetch scripts
      only (no reverse-engineered signing, no CAPTCHA bypass).
- [x] Hard publish safety invariant guarantees `prepare_publish` only fills/saves drafts and returns
      `awaiting_user_publish_confirmation` with `autoPublished: false`.
- [x] `web_fetch` supports 3-tier routing (Tier 1 HTTP -> Tier 2 Site Adapter -> Tier 3 persistent
      WebView) with structured login/CAPTCHA handoff cards.
- [x] Built-in tools (`social_search`, `social_read_post`, `social_trending`,
      `social_prepare_publish`, `browser_open_for_login`) are wired into the tool catalog and
      localized title map.
- [x] Bundled `cherry-social-research` Skill is registered in `packages/mobile-skills` with
      `LICENSE.txt`, valid frontmatter, and 13-language opt-in copy.
- [x] In-app persistent WebView Browser (`src/frontend/features/browser/AgentBrowserScreen.tsx`),
      More Hub entry (`/browser`), background runner (`AgentBrowserRunnerHost` before `<RootStack />`),
      and app-shell Takeover Overlay (`AgentBrowserTakeoverHost` in
      `src/frontend/appShell/agentBrowser/AgentBrowserHost.tsx`) follow CherryUI and `DESIGN.md`.
- [x] All user-visible strings are translated into all 13 catalogs under `src/frontend/i18n/locales/`.

## Intentionally Skipped Checks

Per the active task's authorization guardrails, the following runtime/execution checks were
intentionally skipped by the author and deferred to authorized CI / local test execution:

- `pnpm test` / `jest` (including new unit suites under `packages/agent-browser/src/__tests__/`,
  `src/backend/services/agentBrowser/__tests__/`, `src/backend/ai/agent/tools/browser/__tests__/`,
  and `src/backend/ai/agent/tools/web/__tests__/`)
- `pnpm typecheck` / `tsc --noEmit`
- `pnpm check:changed` / `pnpm i18n:check` / `pnpm design:check` / `pnpm docs:check-links`
- `pnpm install` / `pnpm rebuild` (lockfile update for `@cherrystudio/agent-browser` workspace link)
- Native builds, iOS Simulator / Android Emulator runs, and live WebView site verification
- `git push` and `gh pr create`
