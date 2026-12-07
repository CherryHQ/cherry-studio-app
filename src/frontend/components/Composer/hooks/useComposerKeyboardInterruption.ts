import { useEffect } from 'react';
import { KeyboardController } from 'react-native-keyboard-controller';

import { useComposerPresentationActions } from '../context/ComposerProvider';

/** An overlay takes over text input and clears its own keyboard when it leaves. */
export function useComposerKeyboardInterruption(open: boolean) {
  const { dismissInput } = useComposerPresentationActions();
  useEffect(() => {
    if (!open) return;
    dismissInput();
    void KeyboardController.dismiss();
    return () => void KeyboardController.dismiss();
  }, [dismissInput, open]);
}
