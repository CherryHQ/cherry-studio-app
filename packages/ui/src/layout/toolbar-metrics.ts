import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { supportsLiquidGlass } from '../materials/glass-capability';
import { avatarMetrics } from './avatar-metrics';

const TOOLBAR_ROW_HEIGHT = 56;
const IOS_NATIVE_BAR_HEIGHT = 44;
const HANGING_CENTER_TOP_OFFSET = Math.max(
  0,
  Math.round((TOOLBAR_ROW_HEIGHT - avatarMetrics.mirror.height) / 2),
);
// pt-3 (12) + text-sm leading (20) + pb-2 (8) in AvatarNamePill.
const HANGING_NAME_PILL_HEIGHT = Math.max(avatarMetrics.namePill.minHeight, 40);

export const toolbarMetrics = {
  rowHeight: TOOLBAR_ROW_HEIGHT,
  identityGap: 4,
  accessoryGap: 8,
  selectionHeight: 48,
  selectionGap: 8,
  hangingTitlePaddingTop: Math.max(0, avatarMetrics.mirror.height - IOS_NATIVE_BAR_HEIGHT),
  hangingCenterTopOffset: HANGING_CENTER_TOP_OFFSET,
  hangingRowHeight: Math.max(
    TOOLBAR_ROW_HEIGHT,
    HANGING_CENTER_TOP_OFFSET +
      avatarMetrics.mirror.height -
      avatarMetrics.namePill.mirrorOverlap +
      HANGING_NAME_PILL_HEIGHT,
  ),
} as const;

export function getSelectionListInset(bottomInset: number, dockClearance: number) {
  return (
    bottomInset + toolbarMetrics.selectionHeight + toolbarMetrics.selectionGap * 2 + dockClearance
  );
}

/** Native iOS headers report their full height. On Android only a custom overlay covers content. */
export function useHeaderInset(
  reportedHeight: number,
  mode: 'native' | 'overlay' | 'selection' | 'moduleStack' = 'native',
) {
  const { top } = useSafeAreaInsets();
  const overlayHeight = top + toolbarMetrics.rowHeight;
  if (mode === 'moduleStack') {
    return Platform.OS === 'ios' && supportsLiquidGlass() ? reportedHeight || overlayHeight : 0;
  }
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
