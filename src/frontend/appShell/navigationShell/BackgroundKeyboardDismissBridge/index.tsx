import { useEffect, useRef } from 'react';
import { Keyboard, Platform } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';

function isSoftKeyboardCurrentlyVisible() {
  return KeyboardController.isVisible() || Boolean(Keyboard?.isVisible?.());
}

/** Dismisses an open soft keyboard when the app enters the background and ensures it stays hidden on return. */
export function BackgroundKeyboardDismissBridge() {
  const softKeyboardVisibleWhileActiveRef = useRef(isSoftKeyboardCurrentlyVisible());
  const shouldDismissOnResumeRef = useRef(false);
  const resumeFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const cancelResumeFrame = () => {
      if (resumeFrameRef.current !== null) {
        cancelAnimationFrame(resumeFrameRef.current);
        resumeFrameRef.current = null;
      }
    };

    const dismissSoftKeyboard = () => {
      Keyboard?.dismiss?.();
      void KeyboardController.dismiss();
    };

    const markKeyboardVisible = () => {
      softKeyboardVisibleWhileActiveRef.current = true;
    };

    const willShow = KeyboardEvents?.addListener?.('keyboardWillShow', markKeyboardVisible);
    const didShow = KeyboardEvents?.addListener?.('keyboardDidShow', markKeyboardVisible);
    const didHide = KeyboardEvents?.addListener?.('keyboardDidHide', () => {
      if (getAppState() === 'active') {
        softKeyboardVisibleWhileActiveRef.current = false;
      }
    });

    const subscription = observeAppLifecycle({
      onChange: (nextState, { resumed }) => {
        if (nextState === 'background') {
          cancelResumeFrame();
          if (softKeyboardVisibleWhileActiveRef.current || isSoftKeyboardCurrentlyVisible()) {
            shouldDismissOnResumeRef.current = true;
            softKeyboardVisibleWhileActiveRef.current = false;
            dismissSoftKeyboard();
          }
          return;
        }
        if (resumed) {
          const shouldDismiss =
            shouldDismissOnResumeRef.current || isSoftKeyboardCurrentlyVisible();
          shouldDismissOnResumeRef.current = false;
          if (shouldDismiss) {
            softKeyboardVisibleWhileActiveRef.current = false;
            dismissSoftKeyboard();
            cancelResumeFrame();
            resumeFrameRef.current = requestAnimationFrame(() => {
              resumeFrameRef.current = null;
              if (getAppState() === 'active' && isSoftKeyboardCurrentlyVisible()) {
                dismissSoftKeyboard();
              }
            });
          }
        }
      },
    });

    return () => {
      cancelResumeFrame();
      subscription?.remove();
      willShow?.remove();
      didShow?.remove();
      didHide?.remove();
    };
  }, []);

  return null;
}
