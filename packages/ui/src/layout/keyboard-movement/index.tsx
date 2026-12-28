import { createContext, type PropsWithChildren, useMemo, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import {
  KeyboardProvider as ControllerProvider,
  type NativeEvent,
  type ReanimatedContext,
  useGenericKeyboardHandler,
} from 'react-native-keyboard-controller';
import { useSharedValue } from 'react-native-reanimated';

export const KeyboardMovementContext = createContext<ReanimatedContext | null>(null);

/** Keep the last moving frame available to screens mounted during a keyboard transition. */
export function KeyboardProvider({ children, preload }: PropsWithChildren<{ preload?: boolean }>) {
  return (
    <ControllerProvider preload={preload}>
      {Platform.OS === 'ios' ? (
        <IosKeyboardMovementProvider>{children}</IosKeyboardMovementProvider>
      ) : (
        children
      )}
    </ControllerProvider>
  );
}

function IosKeyboardMovementProvider({ children }: PropsWithChildren) {
  // iOS announces the destination at start. Seed only from the last completed transition.
  const [initialHeight] = useState(() => Keyboard.metrics()?.height ?? 0);
  const height = useSharedValue(-initialHeight);
  const progress = useSharedValue(initialHeight > 0 ? 1 : 0);
  const movement = useMemo(() => ({ height, progress }), [height, progress]);
  const track = (frame: NativeEvent) => {
    'worklet';
    height.set(-frame.height);
    progress.set(frame.progress);
  };
  useGenericKeyboardHandler({ onMove: track, onInteractive: track, onEnd: track }, [
    height,
    progress,
  ]);

  return <KeyboardMovementContext value={movement}>{children}</KeyboardMovementContext>;
}
