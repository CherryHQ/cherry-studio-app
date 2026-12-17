# Cross-Platform Social Research Playbook

Use this playbook to compare authentic user sentiment and practical experience across platforms rather than relying on marketing copy or a single echo chamber.

## 1. Platform Selection Matrix

Pick 2 to 4 complementary platforms based on the question:

- **Consumer products, travel, lifestyle, buying pitfalls:** `xiaohongshu` (first-hand notes & comment corrections) + `zhihu` (long-form tradeoffs) + `bilibili` (video reviews & subtitle deep dives).
- **Developer tools, SaaS, AI models, hardware engineering:** `reddit` (global practitioners) + `x` (live builder threads) + `v2ex` / `jike` (Chinese indie/tech circles) + `youtube` (transcript walkthroughs).
- **Breaking public discussion & sentiment tracking:** `weibo` (hot topics & reactions) + `zhihu` (analysis) + `x` (international perspective).
- **Culture, books, films, niche communities:** `douban` + `bilibili` + `reddit`.

## 2. Efficient Collection Workflow

1. Start with focused queries via `social_search` (1 query per platform, `limit: 8..12`).
2. Read only the 2–4 highest-signal posts per platform with `social_read_post` (`include_comments: true`). Comment sections often reveal hidden downsides, sponsored-post callouts, and long-term durability updates.
3. For Bilibili and YouTube reviews, read extracted subtitles/transcripts to verify concrete benchmarks or timestamps rather than guessing from titles.
4. If a platform reports `login_required`, `captcha_required`, or `risk_control_blocked`, do not loop. Synthesize what is already gathered and offer the one-tap Agent Browser login handoff for the blocked platform.

## 3. Synthesis Output Structure

Organize the final answer in the user's language with:

1. **Bottom-line takeaway** (who should buy/adopt, who should skip).
2. **Cross-platform consensus** (points repeated across at least two platforms).
3. **Platform-specific nuances & disagreements** (e.g., Xiaohongshu real-world complaints vs. Zhihu spec analysis vs. Reddit long-term ownership reports).
4. **Source table or inline links** noting platform, author/handle, and what each source contributed, plus any platform skipped due to login or risk-control walls.
