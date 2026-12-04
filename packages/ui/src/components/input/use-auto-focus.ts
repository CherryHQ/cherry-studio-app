import { type RefObject, useCallback, useEffect, useRef } from 'react';
import { type LayoutChangeEvent, Platform, type TextInputInstance } from 'react-native';

type UseAutoFocusOptions = {
  autoFocus: boolean;
  disabled?: boolean;
  inputRef: RefObject<TextInputInstance | null>;
  onLayout?: (event: LayoutChangeEvent) => void;
};

/**
 * Resolves `autoFocus` and `onLayout` for React Native `TextInput` wrappers.
 *
 * On Android, `ReactEditText.onAttachedToWindow()` synchronously invokes
 * `requestFocusProgrammatically()` while an enclosing `ViewGroup.dispatchAttachedToWindow()`
 * traversal (such as a `react-native-screens` fragment commit) is still iterating its children.
 * The synchronous focus event enters Reanimated's `NodesManager.onEventDispatch` on the UI
 * thread, which can flush queued Fabric mount items re-entrantly and mutate an ancestor's
 * child array mid-loop, crashing with a null child NPE in `ViewGroup.dispatchAttachedToWindow`.
 *
 * Waiting on Android until the field reports a non-zero layout (after its enclosing screen or
 * modal has attached and measured it) and then focusing on the next animation frame avoids both
 * the mid-attach crash and premature focus on a detached `0x0` view (`PHASE_CLIENT_VIEW_SERVED`).
 * Other platforms keep native `autoFocus` unchanged.
 */
export function useAutoFocus({
  autoFocus,
  disabled = false,
  inputRef,
  onLayout,
}: UseAutoFocusOptions) {
  const shouldDefer = Platform.OS === 'android';
  const hasLayoutRef = useRef(false);
  const didAutoFocusRef = useRef(false);
  const frameRef = useRef<number | null>(null);

  const cancelPendingFocus = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  const scheduleFocus = useCallback(() => {
    if (frameRef.current !== null || didAutoFocusRef.current) {
      return;
    }

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      if (inputRef.current) {
        didAutoFocusRef.current = true;
        inputRef.current.focus();
      }
    });
  }, [inputRef]);

  useEffect(() => {
    if (!shouldDefer) {
      return;
    }

    if (!autoFocus) {
      didAutoFocusRef.current = false;
      cancelPendingFocus();
      return;
    }

    if (disabled || didAutoFocusRef.current) {
      cancelPendingFocus();
      return;
    }

    if (hasLayoutRef.current) {
      scheduleFocus();
    }

    return cancelPendingFocus;
  }, [autoFocus, cancelPendingFocus, disabled, scheduleFocus, shouldDefer]);

  const handleAndroidLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      const { height, width } = event.nativeEvent.layout;
      if (width > 0 && height > 0) {
        hasLayoutRef.current = true;
        if (autoFocus && !disabled) {
          scheduleFocus();
        }
      }
    },
    [autoFocus, disabled, onLayout, scheduleFocus],
  );

  return {
    autoFocus: shouldDefer ? false : autoFocus,
    onLayout: shouldDefer ? handleAndroidLayout : onLayout,
  };
}
