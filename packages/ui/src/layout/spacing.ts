export const layoutSpacing = {
  compactGap: 8,
  itemGap: 12,
  keyboardClearance: 16,
  pageGutter: 16,
  sheetGutter: 20,
  sectionGap: 24,
  listTopPadding: 8,
  listBottomPadding: 24,
} as const;

// Move the native indicator into the surrounding gutter without changing the content width.
// A viewport already flush with its surface only needs the content inset.
const INLINE_SCROLL_GUTTER = 12;
export const INLINE_SCROLL_INSETS = {
  viewport: { marginHorizontal: -INLINE_SCROLL_GUTTER },
  content: { paddingHorizontal: INLINE_SCROLL_GUTTER },
} as const;
