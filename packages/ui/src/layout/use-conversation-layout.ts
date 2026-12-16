import { useCallback, useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ComposerDockProps } from '../components/composer/components/composer-dock';
import {
  composerContentGap,
  previewBottomInset,
  getComposerExtraBottomOffset,
  getComposerKeyboardStickyOffset,
} from '../components/composer/utils/composer-dock-layout';

/** The dock already accounts for the system inset. Only add the uncovered part of the navigation bar. */
export function useDockInsets(clearance: number) {
  const { bottom } = useSafeAreaInsets();
  const extraBottomOffset = getComposerExtraBottomOffset(bottom, clearance);
  return {
    bottomInset: bottom + clearance,
    extraBottomOffset,
    keyboardOffset: getComposerKeyboardStickyOffset(bottom) + extraBottomOffset,
    safeBottom: bottom,
  };
}

type ConversationLayoutOptions = {
  dockClearance: number;
  hasComposer?: boolean;
  surface?: 'conversation' | 'sheet';
};

/**
 * Keep the live composer measurement out of React renders. A sheet already follows its keyboard,
 * so it opts out of both screen keyboard tracking and the resting navigation offset.
 */
export function useConversationLayout({
  dockClearance,
  hasComposer = true,
  surface,
}: ConversationLayoutOptions) {
  const { extraBottomOffset, keyboardOffset, safeBottom } = useDockInsets(dockClearance);
  const composerHeight = useSharedValue(0);
  const sheetKeyboardTracking = useSharedValue(false);
  const onHeightChange = useCallback((next: number) => composerHeight.set(next), [composerHeight]);
  const sheet = surface === 'sheet';
  const composerDockProps = useMemo<Omit<ComposerDockProps, 'children'>>(
    () => ({
      layoutMode: 'expandable-overlay',
      onHeightChange,
      ...(sheet
        ? { extraBottomOffset: 0, keyboardTracking: sheetKeyboardTracking }
        : surface
          ? { surface }
          : {}),
    }),
    [onHeightChange, sheet, sheetKeyboardTracking, surface],
  );
  return {
    composerDockProps,
    composerHeight,
    contentBottomInset: hasComposer ? composerContentGap : previewBottomInset,
    keyboardOffset: sheet ? undefined : hasComposer ? keyboardOffset : 0,
    statusBottomInset: sheet ? safeBottom : extraBottomOffset,
  };
}
