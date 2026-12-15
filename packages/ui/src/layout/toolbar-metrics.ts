import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export const toolbarMetrics = {
  rowHeight: 56,
  identityGap: 4,
  accessoryGap: 8,
  selectionHeight: 48,
  selectionGap: 8,
} as const;

export function getSelectionListInset(bottomInset: number, dockClearance: number) {
  return (
    bottomInset + toolbarMetrics.selectionHeight + toolbarMetrics.selectionGap * 2 + dockClearance
  );
}

/** Native iOS headers report their full height. On Android only a custom overlay covers content. */
export function useHeaderInset(
  reportedHeight: number,
  mode: 'native' | 'overlay' | 'selection' = 'native',
) {
  const { top } = useSafeAreaInsets();
  const overlayHeight = top + toolbarMetrics.rowHeight;
  const inset = Platform.OS === 'ios' ? reportedHeight : mode === 'native' ? 0 : overlayHeight;
  return mode === 'selection' ? Math.max(inset, overlayHeight) : inset;
}

/** Selection and browse mode reserve the same space to keep the list stationary. */
export function useSelectionListInset(dockClearance: number) {
  return getSelectionListInset(useSafeAreaInsets().bottom, dockClearance);
}

const MAX_IDENTITY_WIDTH = 176;
// UIKit adds margins and gaps around the items before deciding whether they fit.
const NATIVE_HEADER_SPACING_BUDGET = 104;

export function useToolbarIdentityWidth({
  actionCount,
  hasAccessory,
}: {
  actionCount: number;
  hasAccessory: boolean;
}) {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const actionWidth = actionCount * 44 + (hasAccessory ? 48 : 0);
  return Math.min(
    MAX_IDENTITY_WIDTH,
    Math.max(40, width - left - right - actionWidth - NATIVE_HEADER_SPACING_BUDGET),
  );
}
