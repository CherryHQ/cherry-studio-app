import { createContext } from 'react';
import type { DerivedValue } from 'react-native-reanimated';

/** Space reserved above and below a centered image without resizing the gesture host. */
export const ImageViewportInsetContext = createContext<DerivedValue<number> | null>(null);
