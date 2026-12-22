import { type SharedValue, type DerivedValue, useAnimatedStyle } from 'react-native-reanimated';

import { resolvePopoverPosition } from './panel-geometry';

const PANEL_MAX_HEIGHT = 410;

/** Cap the measured scroll viewport between the header and moving keyboard or dock. */
export function usePanelClip({
  edgeProgress,
  panelProgress,
  dockY,
  width,
  minY,
  bottomY,
  popoverHeight,
}: {
  edgeProgress: SharedValue<number>;
  panelProgress: SharedValue<number>;
  dockY: DerivedValue<number>;
  width: number;
  minY: number;
  bottomY: DerivedValue<number>;
  popoverHeight: number;
}) {
  return useAnimatedStyle(() => {
    const isDockedLeft = edgeProgress.get() === 0;
    const progress = Math.min(1, Math.max(0, panelProgress.get()));
    const position = resolvePopoverPosition({
      side: isDockedLeft ? 'left' : 'right',
      handleY: dockY.get(),
      containerWidth: width,
      minY,
      maxY: bottomY.get(),
      popoverHeight,
    });
    return {
      maxHeight: Math.min(PANEL_MAX_HEIGHT, position.maxHeight),
      opacity: popoverHeight > 0 && position.maxHeight > 0 ? progress : 0,
      transformOrigin: isDockedLeft ? 'left center' : 'right center',
      transform: [
        { translateX: position.left + (isDockedLeft ? -12 : 12) * (1 - progress) },
        { translateY: position.top },
        { scale: 0.92 + 0.08 * progress },
      ],
    };
  });
}
