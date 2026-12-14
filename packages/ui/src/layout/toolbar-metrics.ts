import { useWindowDimensions } from 'react-native';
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
