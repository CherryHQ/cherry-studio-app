import PauseIcon from '@cherrystudio/app-icons/icons/pause';
import SendIcon from '@cherrystudio/app-icons/icons/send';
import { useLayoutEffect, useRef } from 'react';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { cn } from '../../../utils';
import type { ComposerSendProps } from '../composer.types';
import { useComposerActions, useComposerState } from '../hooks/use-composer-context';
import { ComposerAction } from './composer-action';

// Pins itself right, so tools written before it in the toolbar pack left and
// adding one never moves the send button.
const sendStyle = { marginLeft: 'auto' } as const;

/**
 * The primary action: a send arrow that becomes a pause icon while a reply
 * streams in. It takes nothing — everything it needs is on the composer.
 */
export function ComposerSend({ testID }: ComposerSendProps) {
  const { canSend, labels, streaming } = useComposerState('Composer.Send');
  const { send, stop } = useComposerActions('Composer.Send');
  const isStopping = streaming && stop !== undefined;
  const isActive = isStopping || canSend;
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

  const handlePress = () => {
    if (isStopping) {
      stop?.();
      return;
    }

    // The button is already disabled when there is nothing to send. This is the
    // belt to that pair of braces, and it is why the rule lives here rather than
    // in the root's `send` action, which must stay free of anything derived from
    // `value`.
    if (canSend) {
      send();
    }
  };

  return (
    <ComposerAction
      accessibilityLabel={isStopping ? labels.stop : labels.send}
      className="bg-transparent"
      disabled={!isActive}
      onPress={handlePress}
      style={sendStyle}
      testID={testID}
    >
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
        <PauseIcon className="size-6 text-foreground" />
      </Animated.View>
    </ComposerAction>
  );
}

ComposerSend.displayName = 'Composer.Send';

function iconStyle(progress: number) {
  'worklet';
  const opacity = Math.min(1, Math.max(0, progress));
  return { opacity, transform: [{ scale: 0.85 + 0.15 * opacity }] };
}
