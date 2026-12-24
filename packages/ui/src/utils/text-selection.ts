import { Platform } from 'react-native';
import { useCSSVariable } from 'uniwind';

export function resolveSelectionColor<T>(colors: {
  mutedForeground: T;
  selectionHighlight: T;
  secondary: T;
}): T {
  // iOS derives the translucent highlight and handles from one opaque tint.
  if (Platform.OS === 'ios') return colors.mutedForeground;
  if (Platform.OS === 'android') return colors.selectionHighlight;
  return colors.secondary;
}

export function useInputSelectionColors() {
  const [mutedForeground, selectionHighlight, secondary] = useCSSVariable([
    '--color-muted-foreground',
    '--color-selection-highlight',
    '--color-secondary',
  ]);
  const selectionColor = resolveSelectionColor({ mutedForeground, selectionHighlight, secondary });
  return {
    tint: typeof mutedForeground === 'string' ? mutedForeground : undefined,
    selectionColor: typeof selectionColor === 'string' ? selectionColor : undefined,
  };
}
