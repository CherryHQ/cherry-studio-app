---
name: cherry-social-research
description: Synthesize real user opinions across Xiaohongshu, Zhihu, Bilibili, Weibo, Jike, Reddit, and X using Cherry Studio's persistent-login Agent Browser, and prepare safe draft posts with mandatory user confirmation before publishing.
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry Social Research

Use this Skill when the user wants real community opinions, cross-platform product/topic synthesis, or help drafting a post for social platforms via Cherry Studio's persistent-login Agent Browser.

Read the focused guide with `read_skill_file` when needed:

- Cross-platform opinion research & evidence synthesis -> `references/cross-platform-research.md`
- Safe semi-auto social drafting & mandatory publish confirmation -> `references/semi-auto-publishing.md`

## Core Rules

1. **Choose the lightest tool first.** Use `social_search`, `social_trending`, and `social_read_post` for supported social platforms (`xiaohongshu`, `zhihu`, `bilibili`, `weibo`, `jike`, `x`, `wechat-mp`, `reddit`, `v2ex`, `douban`, `youtube`). Use `web_fetch` for general web pages.
2. **Respect platform pacing.** High-sensitivity platforms (Xiaohongshu, Weibo) serialize requests automatically. Keep searches focused instead of issuing redundant duplicate queries.
3. **Never bypass login walls or CAPTCHAs.** If any tool returns `takeover_required` (`login_required`, `captcha_required`, or `risk_control_blocked`), stop probing that site, explain clearly what is needed, and invoke `browser_open_for_login` or point the user to the handoff card so they can sign in or verify manually.
4. **Hard Semi-Auto Publish Gate.** `social_prepare_publish` ONLY fills title, body, and tags in the creator editor and returns `awaiting_user_publish_confirmation` with `autoPublished: false`. Never claim a post has been publicly published; tell the user to inspect the live browser preview and tap the platform's own Publish button.
5. **Ground every claim in observed posts.** Separate consensus, minority criticism, and unverified rumors, and cite the platform and post URL for each key viewpoint.
