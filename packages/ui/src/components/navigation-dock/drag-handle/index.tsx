import type { ReactNode } from 'react';
import { GestureDetector, type GestureType } from 'react-native-gesture-handler';

/** Both drag sources attach to the press target without an intermediate native view. */
export function DockDragHandle({
  children,
  gesture,
}: {
  children: ReactNode;
  gesture: GestureType;
}) {
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}
