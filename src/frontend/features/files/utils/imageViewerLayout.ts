/** Extra space beyond the bottom safe area that balances the header for ordinary images. */
export function resolveFileImageViewerBottomBalanceInset({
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
  if (returnsToSourceChat || isDocument) return 0;
  const topBarHeight = isInPane
    ? defaultHeaderRowHeight
    : headerHeight > 0
      ? headerHeight
      : topInset + defaultHeaderRowHeight;
  return Math.max(0, topBarHeight - bottomInset);
}
