import { type ReactNode, useMemo } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  type SharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { spring } from '../../../motion/tokens';
import {
  IOS_EDGE_BACK_ACTIVE_OFFSET,
  IOS_EDGE_BACK_FAIL_OFFSET_Y,
  IOS_EDGE_BACK_HIT_WIDTH,
  resolveEdgeBackVisualOffset,
  shouldCommitEdgeBack,
} from '../edge-back';

const edgeBackSpring = {
  ...spring.settle,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

export type IosTabEdgeBackSurfaceProps = {
  backgroundColor: string;
  children: ReactNode;
  clearReveal: (expectedEpoch: number) => void;
  commitEdgeBack: (expectedEpoch: number, expectedRevealKey: string | null) => void;
  dragOffset: SharedValue<number>;
  enabled: boolean;
  guardEpoch: number;
  isDraggingEdge: SharedValue<number>;
  isRTL: boolean;
  reducedMotion: boolean;
  revealRouteKey: string | null;
  rtlSign: number;
  safeWidth: number;
  startReveal: (expectedEpoch: number, key: string) => void;
};

/** Animate a previous tab when available or provide a short peek for local back actions. */
export function IosTabEdgeBackSurface({
  backgroundColor,
  children,
  clearReveal,
  commitEdgeBack,
  dragOffset,
  enabled,
  guardEpoch,
  isDraggingEdge,
  isRTL,
  reducedMotion,
  revealRouteKey,
  rtlSign,
  safeWidth,
  startReveal,
}: IosTabEdgeBackSurfaceProps) {
  const revealsUnderlay = revealRouteKey !== null;

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .hitSlop(
          isRTL
            ? { right: 0, width: IOS_EDGE_BACK_HIT_WIDTH }
            : { left: 0, width: IOS_EDGE_BACK_HIT_WIDTH },
        )
        .maxPointers(1)
        .activeOffsetX(isRTL ? -IOS_EDGE_BACK_ACTIVE_OFFSET : IOS_EDGE_BACK_ACTIVE_OFFSET)
        .failOffsetX(isRTL ? IOS_EDGE_BACK_ACTIVE_OFFSET : -IOS_EDGE_BACK_ACTIVE_OFFSET)
        .failOffsetY([-IOS_EDGE_BACK_FAIL_OFFSET_Y, IOS_EDGE_BACK_FAIL_OFFSET_Y])
        .onStart(() => {
          'worklet';
          isDraggingEdge.set(1);
          cancelAnimation(dragOffset);
          dragOffset.set(0);
          if (revealRouteKey != null) {
            scheduleOnRN(startReveal, guardEpoch, revealRouteKey);
          }
        })
        .onUpdate((event) => {
          'worklet';
          if (reducedMotion) {
            dragOffset.set(0);
            return;
          }
          const directional = event.translationX * rtlSign;
          dragOffset.set(resolveEdgeBackVisualOffset(directional, safeWidth, revealsUnderlay));
        })
        .onEnd((event, success) => {
          'worklet';
          const directional = event.translationX * rtlSign;
          const velocity = event.velocityX * rtlSign;
          if (success && shouldCommitEdgeBack(directional, velocity, safeWidth, revealsUnderlay)) {
            if (revealsUnderlay && !reducedMotion) {
              dragOffset.set(
                withSpring(
                  safeWidth,
                  {
                    ...edgeBackSpring,
                    velocity: Math.max(0, velocity),
                  },
                  (finished) => {
                    if (finished) {
                      scheduleOnRN(commitEdgeBack, guardEpoch, revealRouteKey);
                    }
                  },
                ),
              );
            } else {
              scheduleOnRN(commitEdgeBack, guardEpoch, revealRouteKey);
              if (dragOffset.get() !== 0) {
                dragOffset.set(
                  reducedMotion
                    ? 0
                    : withSpring(0, edgeBackSpring, (finished) => {
                        if (finished) {
                          isDraggingEdge.set(0);
                        }
                      }),
                );
              } else {
                isDraggingEdge.set(0);
              }
            }
            return;
          }

          if (reducedMotion) {
            dragOffset.set(0);
            isDraggingEdge.set(0);
            if (revealsUnderlay) {
              scheduleOnRN(clearReveal, guardEpoch);
            }
            return;
          }

          dragOffset.set(
            withSpring(
              0,
              {
                ...edgeBackSpring,
                velocity,
              },
              (finished) => {
                if (finished) {
                  isDraggingEdge.set(0);
                  if (revealsUnderlay) {
                    scheduleOnRN(clearReveal, guardEpoch);
                  }
                }
              },
            ),
          );
        }),
    [
      clearReveal,
      commitEdgeBack,
      dragOffset,
      enabled,
      guardEpoch,
      isDraggingEdge,
      isRTL,
      reducedMotion,
      revealRouteKey,
      revealsUnderlay,
      rtlSign,
      safeWidth,
      startReveal,
    ],
  );

  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        className="relative flex-1 overflow-hidden"
        style={{ backgroundColor }}
      >
        {children}
      </View>
    </GestureDetector>
  );
}
