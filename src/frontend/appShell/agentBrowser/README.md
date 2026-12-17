# Agent Browser App Shell

This module splits the Agent Browser app-shell hosts along `src/app/_layout.tsx`'s stacking order:

- `AgentBrowserRunnerHost`: mounts **before** `<RootStack />` (alongside `<MermaidRendererHost />`)
  after startup idle so opaque screens cover its persistent-cookie `WebSurface.Renderer` during
  background Tier 2 social site adapter reads, Tier 3 WebView fallbacks, and per-domain storage clears.
- `AgentBrowserTakeoverHost`: mounts inside `PostSplashOverlays` **after** `<RootStack />` to
  present the mandatory **User Preview & Takeover Overlay** (with validated draft-only fill replay)
  whenever a tool or `web_fetch` triggers `login_required`, `captcha_required`,
  `risk_control_blocked`, or `publish_confirmation`.
