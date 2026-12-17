# Agent Browser App Shell

`AgentBrowserHost` mounts once inside `PostSplashOverlays` (`src/app/_layout.tsx`). It owns:

- The background persistent-cookie `WebSurface.Renderer` registered with `Backend.agentBrowser` for
  Tier 2 social site adapter reads and Tier 3 WebView fallbacks.
- The app-wide mandatory **User Preview & Takeover Overlay** whenever a tool or `web_fetch` triggers
  `login_required`, `captcha_required`, `risk_control_blocked`, or `publish_confirmation`.
