# Cherry Agent Browser (`@cherrystudio/agent-browser`)

Pure TypeScript package owning the Site Adapter Engine, domain User-Agent policy table, per-site
single-slot serial throttling queue, hard semi-auto publish gate, WebView bridge protocol, and
3-tier `webLookup` router for Cherry Studio Mobile.

- Zero React, React Native, or Expo dependencies.
- All social site adapters run in-page DOM/hydration/same-origin fetch scripts inside the user's
  persistent WebView session.
- No reverse-engineered anti-bot signing and no CAPTCHA bypass.
- All publish/compose adapters strictly stop at draft/form fill and return
  `awaiting_user_publish_confirmation` with `autoPublished: false`.

See [Agent Browser And Social Site Adapter Engine](../../docs/references/agent/agent-browser-social.md)
for the complete architecture, support matrix, and compliance checklist.
