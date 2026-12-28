import { type ReactNode, useEffect, useState } from 'react';
import { I18nManager, Keyboard, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLayoutWidth } from '../../../layout/use-layout-width';
import { duration, easing } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { BottomSheet } from '../../bottom-sheet';
import { Advanced, Field, Form, Hint, Mode, NavigationRow, Range, Reset } from '../fields';

type PageActions<Page> = {
  push: (page: Page) => void;
  pop: () => void;
  entryId: number;
};
type Detail = {
  title: string;
  editing: boolean;
  content: ReactNode;
};

type ParameterSheetProps<Page> = {
  title: string;
  backLabel: string;
  onDismiss: () => void;
  testID?: string;
  renderRoot: (push: (page: Page) => void) => ReactNode;
  /** A page that no longer exists in the supplied data must close immediately. */
  renderPage: (page: Page, actions: PageActions<Page>) => Detail | undefined;
};

function Sheet<Page extends { key: string }>({
  title,
  backLabel,
  onDismiss,
  testID,
  renderRoot,
  renderPage,
}: ParameterSheetProps<Page>) {
  const [stack, setStack] = useState<{ page: Page; exiting: boolean; entryId: number } | null>(
    null,
  );
  const [droppedCount, setDroppedCount] = useState(0);
  const { onLayout, width } = useLayoutWidth();
  const reduced = useLiveReducedMotion();
  const progress = useSharedValue(0);
  const direction = I18nManager.isRTL ? -1 : 1;
  const travel = reduced ? 0 : width * direction;
  const timing = {
    duration: reduced ? duration.fast : duration.base,
    easing: easing.settle,
    // Reduce Motion is handled here as an opacity-only transition.
    reduceMotion: ReduceMotion.Never,
  };

  // Both pages share a progress value so a new push can reverse an in-flight pop.
  const rootStyle = useAnimatedStyle(() => ({
    opacity: 1 - (reduced ? 1 : 0.6) * progress.get(),
    transform: [{ translateX: -travel * 0.28 * progress.get() }],
  }));
  const subpageStyle = useAnimatedStyle(() => ({
    opacity: reduced ? progress.get() : 1,
    transform: [{ translateX: travel * (1 - progress.get()) }],
  }));

  const push = (nextPage: Page) => {
    setStack((current) => ({
      page: nextPage,
      exiting: false,
      entryId: (current?.entryId ?? 0) + 1,
    }));
    progress.set(width > 0 ? withTiming(1, timing) : 1);
  };
  const pop = (): void => {
    if (!stack || stack.exiting || !detail) return;
    if (detail.editing) Keyboard.dismiss();
    if (reduced || width === 0) {
      setStack(null);
      progress.set(width > 0 ? withTiming(0, timing) : 0);
      return;
    }
    const exiting = { ...stack, exiting: true };
    const finish = () => setStack((current) => (current === exiting ? null : current));
    setStack(exiting);
    progress.set(
      withTiming(0, timing, (finished) => {
        if (finished) scheduleOnRN(finish);
      }),
    );
  };

  useEffect(() => {
    if (droppedCount > 0) {
      progress.set(0);
    }
  }, [droppedCount, progress]);

  const detail = stack ? renderPage(stack.page, { push, pop, entryId: stack.entryId }) : undefined;
  if (stack && !detail) {
    setStack(null);
    setDroppedCount((count) => count + 1);
  }
  const showingDetail = Boolean(detail && !stack?.exiting);

  return (
    <BottomSheet
      avoidKeyboard
      backAction={showingDetail ? { accessibilityLabel: backLabel, onPress: pop } : undefined}
      onClose={onDismiss}
      open
      size="large"
      testID={testID}
      title={showingDetail && detail ? detail.title : title}
    >
      <View className="min-h-0 flex-1 overflow-hidden" onLayout={onLayout}>
        <Animated.View
          accessibilityElementsHidden={showingDetail}
          className="min-h-0 flex-1"
          importantForAccessibility={showingDetail ? 'no-hide-descendants' : 'auto'}
          pointerEvents={showingDetail ? 'none' : 'auto'}
          style={rootStyle}
        >
          {renderRoot(push)}
        </Animated.View>
        {stack && detail ? (
          <Animated.View
            accessibilityElementsHidden={!showingDetail}
            className="absolute inset-0 bg-background dark:bg-popover"
            importantForAccessibility={showingDetail ? 'auto' : 'no-hide-descendants'}
            key={stack.page.key}
            pointerEvents={showingDetail ? 'auto' : 'none'}
            style={subpageStyle}
          >
            <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            {detail.content}
          </Animated.View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

export const ParameterSheet = Object.assign(Sheet, {
  Field,
  Form,
  Hint,
  Mode,
  NavigationRow,
  Range,
  Advanced,
  Reset,
});
