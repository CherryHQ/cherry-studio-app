import { createContext } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import { dockMetrics } from './dock-metrics';

export type ReadingDockProgress = Pick<SharedValue<number>, 'get'>;
export type ReadingDockAvailability = 'available' | 'blocked' | 'editing';

/** The shell owns one compact row. Only the focused conversation gets to drive it. */
type ReadingDock = {
  progress: ReadingDockProgress;
  actions: {
    requestCollapse: () => void;
    expand: () => void;
  };
  row: {
    reportAvailability: (availability: ReadingDockAvailability) => void;
    release: () => void;
  };
};

export const NavigationReadingContext = createContext<
  (ReadingDock & { enabled: boolean; expandLabel: string }) | null
>(null);
export const ConversationReadingContext = createContext<ReadingDock | null>(null);

export const readingButtonSize = dockMetrics.DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT;
export const readingButtonClearance =
  readingButtonSize + dockMetrics.IOS_FLOATING_DOCK_CLEARANCE_GAP;

function smooth(start: number, end: number, progress: number) {
  'worklet';
  const t = Math.min(1, Math.max(0, (progress - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function pulse(start: number, peak: number, end: number, progress: number) {
  'worklet';
  return smooth(start, peak, progress) * (1 - smooth(peak, end, progress));
}

/** Leave a slot before descending. Reversing the same playhead clears the button before widening. */
export function readingInset(progress: number) {
  'worklet';
  return (
    readingButtonClearance *
    (smooth(0, 0.545, progress) +
      0.049 * pulse(0.34, 0.55, 0.81, progress) -
      0.013 * pulse(0.64, 0.83, 1, progress))
  );
}

export function readingDrop(progress: number) {
  'worklet';
  return (
    smooth(0.285, 0.875, progress) +
    0.044 * pulse(0.695, 0.866, 0.974, progress) -
    0.005 * pulse(0.9, 0.96, 1, progress)
  );
}

export function readingSurfaceScaleY(progress: number, height: number) {
  'worklet';
  const bounce =
    1.9 * pulse(0.12, 0.48, 0.88, progress) -
    1.15 * pulse(0.62, 0.795, 0.97, progress) +
    0.58 * pulse(0.76, 0.88, 1, progress);
  return 1 + bounce / height;
}

export function readingTabExit(progress: number, slotsFromSelection: number) {
  'worklet';
  const delay = Math.abs(slotsFromSelection) * 0.014;
  return smooth(delay, 0.3 + delay, progress);
}

export function readingLens(progress: number, width: number, height: number) {
  'worklet';
  const swell = pulse(0, 0.23, 0.73, progress);
  const flight = pulse(0.12, 0.48, 0.88, progress);
  const landing = pulse(0.62, 0.795, 0.97, progress);
  const settle = pulse(0.76, 0.88, 1, progress);
  const morph = smooth(0.17, 0.73, progress);
  return {
    travel: smooth(0.025, 0.55, progress),
    drift: -2.55 * pulse(0.402, 0.57, 0.79, progress) + 0.88 * pulse(0.64, 0.76, 0.97, progress),
    restingOpacity: 1 - Math.min(1, 0.9 * swell + smooth(0.16, 0.68, progress)),
    lift: -morph + 1.7 * swell - 4 * flight + 1.6 * landing,
    scaleX:
      (1 + (width / readingButtonSize - 1) * (1 - morph)) *
      (1 + 0.126 * swell - 0.086 * flight + 0.059 * landing - 0.017 * settle),
    scaleY:
      (1 + (height / readingButtonSize - 1) * (1 - morph)) *
      (1 - 0.022 * swell + 0.125 * flight - 0.045 * landing + 0.017 * settle),
    magnification: 1 + 0.12 * swell + 0.07 * flight - 0.03 * landing,
    tilt: -0.092 * flight + 0.05 * landing,
  };
}
