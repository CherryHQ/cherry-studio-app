import { useEffect } from 'react';
import { Platform } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';

/**
 * Closes an anchored menu on Android whenever the software keyboard starts showing or hiding,
 * because keyboard movement can shift the trigger without changing the window dimensions.
 */
export function useAndroidMenuKeyboardDismiss(isOpen: boolean, onClose: () => void) {
  useEffect(() => {
    if (Platform.OS !== 'android' || !isOpen) return;
    const subscriptions = (['keyboardWillShow', 'keyboardWillHide'] as const).map((event) =>
      KeyboardEvents.addListener(event, () => onClose()),
    );
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [isOpen, onClose]);
}
