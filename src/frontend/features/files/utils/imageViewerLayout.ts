/**
 * Balances top header height with bottom padding for ordinary image previews so
 * the centered image aligns with the full screen rather than shifting downward.
 */
export function resolveFileImageViewerBottomPadding({
  bottomInset,
  defaultHeaderRowHeight,
  headerHeight,
  isDocument,
  isInPane,
  returnsToSourceChat,
  topInset,
}: {
  bottomInset: number;
  defaultHeaderRowHeight: number;
  headerHeight: number;
  isDocument: boolean;
  isInPane: boolean;
  returnsToSourceChat: boolean;
  topInset: number;
}): number {
  if (returnsToSourceChat) return 0;
  if (isDocument) return bottomInset;
  const topBarHeight = isInPane
    ? defaultHeaderRowHeight
    : headerHeight > 0
      ? headerHeight
      : topInset + defaultHeaderRowHeight;
  return Math.max(bottomInset, topBarHeight);
}
