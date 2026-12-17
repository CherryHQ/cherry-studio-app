import { createContext } from 'react';
import type { Gesture } from 'react-native-gesture-handler';

/** Nested controls defer taps to zoom and yield their own drag when the stage is zoomed. */
export const ZoomGestureContext = createContext<{
  doubleTap: ReturnType<typeof Gesture.Tap>;
  isZoomed: boolean;
  pan: ReturnType<typeof Gesture.Pan>;
} | null>(null);
