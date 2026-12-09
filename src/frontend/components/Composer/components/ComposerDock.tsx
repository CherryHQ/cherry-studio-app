import {
  Composer,
  type ComposerDockInlineLayout,
  type ComposerDockProps as CherryComposerDockProps,
  getComposerBottomPadding,
} from '@cherrystudio/ui/components';
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  useIsTabBarMinimizeLocked,
  useNavigationDockClearance,
  useNavigationTabBarInlineMetrics,
} from '@/frontend/appShell/navigationShell/state';

import { useComposerPresentationSignals } from '../context/ComposerProvider';
import { getComposerExtraBottomOffset } from '../utils/composerDockOffset';

const INLINE_ORB_GAP = 10;
const RESTING_COMPOSER_PILL_HEIGHT = 50;
const MIN_INLINE_BOTTOM_PADDING = 12;

/** Connects CherryUI's dock motion to this composer's input lifecycle. */
export function ComposerDock(props: CherryComposerDockProps) {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const { isInputFocused, keyboardTracking, keyboardVisible } = useComposerPresentationSignals();
  const dockClearance = useNavigationDockClearance();
  const tabBarInlineMetrics = useNavigationTabBarInlineMetrics();
  const isTabBarMinimizeLocked = useIsTabBarMinimizeLocked();
  const extraBottomOffset = getComposerExtraBottomOffset(bottom, dockClearance);
  const resolvedExtraBottomOffset = props.extraBottomOffset ?? extraBottomOffset;
  const restingBottomInset =
    getComposerBottomPadding(bottom) + Math.max(0, resolvedExtraBottomOffset);

  const lockedSignal = useSharedValue(isTabBarMinimizeLocked);
  useLayoutEffect(() => {
    lockedSignal.set(isTabBarMinimizeLocked);
  }, [isTabBarMinimizeLocked, lockedSignal]);

  const inlineLayout = useDerivedValue<ComposerDockInlineLayout>(() => {
    const metrics = tabBarInlineMetrics?.get();
    if (
      !metrics ||
      !metrics.minimized ||
      resolvedExtraBottomOffset <= 0 ||
      metrics.orbLeadingExtent <= 0
    ) {
      return { active: false, leadingInset: 0, verticalDrop: 0 };
    }
    const targetInlineBottom = Math.max(
      MIN_INLINE_BOTTOM_PADDING,
      metrics.orbCenterFromBottom - RESTING_COMPOSER_PILL_HEIGHT / 2,
    );
    return {
      active: true,
      leadingInset: Math.ceil(metrics.orbLeadingExtent) + INLINE_ORB_GAP,
      verticalDrop: Math.max(0, restingBottomInset - targetInlineBottom),
    };
  });

  const inlineDisabled = useDerivedValue(
    () => lockedSignal.get() || Boolean(isInputFocused?.get()) || Boolean(keyboardVisible?.get()),
  );

  return (
    <Composer.Dock
      collapseLabel={t('chat.input.action.collapseEditor')}
      extraBottomOffset={extraBottomOffset}
      inlineDisabled={tabBarInlineMetrics ? inlineDisabled : undefined}
      inlineLayout={tabBarInlineMetrics ? inlineLayout : undefined}
      keyboardTracking={keyboardTracking}
      {...props}
    />
  );
}
