import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toolbarMetrics } from './toolbar-metrics';

/** Extra space beyond the bottom safe area that balances the header for ordinary images. */
export function getImageBalanceInset({
  bottomInset,
  defaultHeaderRowHeight,
  headerHeight,
  isPaged,
  isInPane,
  hasFooter,
  topInset,
}: {
  bottomInset: number;
  defaultHeaderRowHeight: number;
  headerHeight: number;
  isPaged: boolean;
  isInPane: boolean;
  hasFooter: boolean;
  topInset: number;
}): number {
  if (hasFooter || isPaged) return 0;
  const topBarHeight = isInPane
    ? defaultHeaderRowHeight
    : headerHeight > 0
      ? headerHeight
      : topInset + defaultHeaderRowHeight;
  return Math.max(0, topBarHeight - bottomInset);
}

export function useImageBalanceInset(options: {
  headerHeight: number;
  isInPane: boolean;
  hasFooter: boolean;
  isPaged: boolean;
}) {
  const { top, bottom } = useSafeAreaInsets();
  return getImageBalanceInset({
    ...options,
    defaultHeaderRowHeight: toolbarMetrics.rowHeight,
    bottomInset: bottom,
    topInset: top,
  });
}
