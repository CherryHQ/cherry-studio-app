import PauseIcon from '@cherrystudio/app-icons/icons/pause';
import SendIcon from '@cherrystudio/app-icons/icons/send';
import type { ComposerSendProps } from '@ui/components/composer/composer.types';
import {
  ComposerActionsContext,
  ComposerSeparateStopContext,
} from '@ui/components/composer/hooks/use-composer-context';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { spring } from '@ui/motion/tokens';
import { cn } from '@ui/utils/cn';
import { use, useLayoutEffect, useRef } from 'react';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { ComposerAction } from '../composer-action';

// Pin the first visible action right so the two buttons stay together.
const pinRight = { marginLeft: 'auto' } as const;
const stopIcon = <PauseIcon className="size-6 text-foreground" />;

/** Stop can take the primary slot or sit beside it while Send stays available. */
export function ComposerSend({ renderPrimary, stopTestID, testID }: ComposerSendProps) {
  const actions = use(ComposerActionsContext);
  if (!actions) throw new Error('Composer.Send must be rendered inside a Composer');
  const { canSend, labels, send, stop } = actions;
  const hasSeparateStop = use(ComposerSeparateStopContext);
  const isStopping = !!stop && !hasSeparateStop;
  const isActive = isStopping || canSend;
  const handlePress = () => {
    if (isStopping) {
      stop?.();
      return;
    }

    // Guard the press here so the shared send callback stays stable across edits.
    if (canSend) send();
  };

  const primary = (
    <ComposerAction
      accessibilityLabel={isStopping ? labels.stop : labels.send}
      transparent
      disabled={!isActive}
      onPress={handlePress}
      style={hasSeparateStop ? undefined : pinRight}
      testID={isStopping ? (stopTestID ?? testID) : testID}
    >
      <PrimaryIcons isActive={isActive} isStopping={isStopping} />
    </ComposerAction>
  );

  return (
    <>
      {hasSeparateStop ? (
        <ComposerAction
          accessibilityLabel={labels.stop}
          transparent
          onPress={stop}
          style={pinRight}
          testID={stopTestID}
        >
          {stopIcon}
        </ComposerAction>
      ) : null}
      {renderPrimary ? renderPrimary(primary) : primary}
    </>
  );
}

ComposerSend.displayName = 'Composer.Send';

// Mount motion with the visible primary control so returning from a replacement
// starts at the current icon, even if streaming changed while it was hidden.
function PrimaryIcons({ isActive, isStopping }: { isActive: boolean; isStopping: boolean }) {
  const target = isStopping ? 1 : 0;
  const reduced = useLiveReducedMotion();
  const progress = useSharedValue(target);
  const previousTarget = useRef(target);
  useLayoutEffect(() => {
    if (reduced) {
      progress.set(target);
    } else if (previousTarget.current !== target) {
      progress.set(withSpring(target, { ...spring.morph, reduceMotion: ReduceMotion.Never }));
    }
    previousTarget.current = target;
  }, [progress, reduced, target]);
  const sendIconStyle = useAnimatedStyle(() => iconStyle(1 - (reduced ? target : progress.get())));
  const pauseIconStyle = useAnimatedStyle(() => iconStyle(reduced ? target : progress.get()));

  return (
    <>
      <Animated.View
        className="absolute inset-0 items-center justify-center"
        pointerEvents="none"
        style={sendIconStyle}
      >
        <SendIcon
          className={cn('size-8', isActive ? 'text-foreground' : 'text-foreground-disabled')}
        />
      </Animated.View>
      <Animated.View
        className="absolute inset-0 items-center justify-center"
        pointerEvents="none"
        style={pauseIconStyle}
      >
        {stopIcon}
      </Animated.View>
    </>
  );
}

function iconStyle(progress: number) {
  'worklet';
  const opacity = Math.min(1, Math.max(0, progress));
  return { opacity, transform: [{ scale: 0.85 + 0.15 * opacity }] };
}
