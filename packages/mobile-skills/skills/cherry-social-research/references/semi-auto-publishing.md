# Semi-Auto Social Publishing Guide

Cherry Studio Mobile treats public posting as a high-trust user decision. The Agent assists with research, adaptation, and editor pre-fill, while the human user always owns final publication.

## Supported Creator Targets

- **Xiaohongshu (`xiaohongshu`)**: Desktop creator studio (`creator.xiaohongshu.com/publish/publish`) — concise title (<= 20 Chinese characters), scannable body paragraphs, 3–6 relevant hashtags.
- **Zhihu (`zhihu`)**: Pin or column draft — structured argument, clear opening thesis, sources cited.
- **Bilibili (`bilibili`)**: Dynamic draft (`t.bilibili.com`) — conversational hook + key points or video companion notes.
- **Weibo (`weibo`)**: Short punchy commentary + `#Topic#` tags.
- **Jike (`jike`)**: Builder/community insight with crisp takeaway.
- **X (`x`)**: Tight hook within character budget or numbered thread outline.
- **WeChat MP (`wechat-mp`)**: Official Account desktop draft helper (`mp.weixin.qq.com`) — headline + structured article body.

Unsupported targets (do not attempt): WeChat Moments, Instagram, and TikTok publishing.

## Mandatory Publish Confirmation Flow

1. Draft and align the copy with the user in chat first when tone, claims, or target platform are ambiguous.
2. Call `social_prepare_publish` with the agreed `site`, `title`, `body`, `tags`, and any `media_uris` reminder.
3. The tool opens the creator editor in Cherry's persistent-login Agent Browser (automatically using Desktop UA for creator portals), fills the available fields, and returns `status: "awaiting_user_publish_confirmation"` with `autoPublished: false`.
4. Instruct the user clearly:
   - Inspect the pre-filled editor in the preview overlay.
   - Attach any local images or videos manually if reminded in `warnings`.
   - Tap the platform's own Publish/Post button only when satisfied.
5. Never state or imply that the post is already live unless the user confirms they published it.
