# EmojiPicker

Import `EmojiPicker` from `@/frontend/components/EmojiPicker` into a bounded area of a page or sheet.

```tsx
<EmojiPicker value={emoji} onSelect={setEmoji} />
```

The optional `value` highlights the current emoji. A tap calls `onSelect` with one Unicode
sequence. The host decides whether to close, update a draft or persist a change. Unmount the
picker to discard the search. A sheet should own keyboard avoidance and leave the picker room
to scroll.

- `utils/emojiCatalog` indexes the local `emoji-picker-element-data` files on first use and
  retains the last language's search index. Search matches names, tags, shortcodes and English
  aliases. Greek, Romanian and Turkish use English data. Category names and controls follow
  the app language in all locales.
- Pasting a catalog emoji surfaces it as a single result. Presentation selectors may vary by
  keyboard. Joined characters, keycaps, flags and skin tones stay intact. Only tapping a result
  selects it. Glyph availability depends on the device font.
- `ui.emoji.recently_used` stores up to 32 distinct selections in the app's persistent cache.
  The visible order stays fixed until the next mount so the grid stays still during dismissal.
  Writes merge with the latest cache value. The picker ignores stale entries and discards search text.
- CherryUI's `EmojiGrid` owns accessible controls, category navigation and recycled rows.
  A host with its own data and history can use that grid directly.
