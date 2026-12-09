import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

/** Dismisses an open soft keyboard when the app enters the background and ensures it stays hidden on return. */
export function BackgroundKeyboardDismissBridge() {
  const wasBackgroundedRef = useRef(AppState?.currentState === 'background');
  const shouldDismissOnResumeRef = useRef(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const subscription = AppState?.addEventListener?.('change', (nextState) => {
      if (nextState === 'background') {
        wasBackgroundedRef.current = true;
        if (KeyboardController.isVisible()) {
          shouldDismissOnResumeRef.current = true;
          void KeyboardController.dismiss();
        }
        return;
      }
      if (nextState === 'active' && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        const shouldDismiss = shouldDismissOnResumeRef.current || KeyboardController.isVisible();
        shouldDismissOnResumeRef.current = false;
        if (shouldDismiss) {
          void KeyboardController.dismiss();
        }
      }
    });

    return () => subscription?.remove();
  }, []);

  return null;
}
