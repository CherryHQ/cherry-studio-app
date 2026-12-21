import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import {
  KeyboardController,
  useKeyboardHandler,
  useReanimatedFocusedInput,
} from 'react-native-keyboard-controller';
import { useAnimatedReaction, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { ComposerInputHandle } from '../components/composer/composer.types';

const hiddenKeyboard = { target: -1, visible: false, interactive: false };

export function useComposerPresentation(
  inputRef: RefObject<ComposerInputHandle | null>,
  retainEditing = false,
) {
  const [isEditing, setIsEditing] = useState(false);
  const activeInputRef = useRef<Pick<ComposerInputHandle, 'blur'> | null>(null);
  const dismissedForKeyboardRef = useRef(false);
  const softKeyboardOpenWhileActiveRef = useRef(false);
  const wasBackgroundedRef = useRef(AppState?.currentState === 'background');
  const shouldDismissOnResumeRef = useRef(false);
  const { input: focusedField } = useReanimatedFocusedInput();
  const inputTag = useSharedValue<number | null>(null);
  const isInputFocused = useSharedValue(false);
  const keyboard = useSharedValue(hiddenKeyboard);
  const keyboardDismissPending = useSharedValue(false);
  // A native picker or background return can replay the last Android input tag and coordinates.
  const inputReplaced = useSharedValue(false);
  const keyboardTracking = useDerivedValue(
    () => !inputReplaced.get() && keyboard.get().target === inputTag.get(),
  );
  const keyboardVisible = useDerivedValue(() => keyboardTracking.get() && keyboard.get().visible);

  // iOS can keep the field focused while a hardware keyboard replaces the software keyboard.
  const canEditOnFocus = Platform.OS === 'ios';
  const focusEditing = useDerivedValue(() => {
    if (!canEditOnFocus || inputReplaced.get() || !isInputFocused.get()) return false;
    const current = keyboard.get();
    const tag = inputTag.get();
    const hasOtherOwner = current.visible && current.target > 0 && current.target !== tag;
    const isClosingInteractively =
      current.interactive && !current.visible && current.target === tag;
    return !hasOtherOwner && !isClosingInteractively;
  });
  const editingActive = useDerivedValue(() => keyboardVisible.get() || focusEditing.get());

  useKeyboardHandler(
    {
      onStart: (event) => {
        'worklet';
        const visible = event.height > 0 && event.progress > 0;
        if (visible && inputReplaced.get() && event.target === inputTag.get()) {
          // A zero-duration Android window resync without focus repeats the old field's tag;
          // a focused field or a positive-duration keyboard open reclaims tracking.
          const hasFocus = focusedField.get()?.target === event.target;
          if (!hasFocus && event.duration === 0) return;
          if (hasFocus || event.duration > 0) inputReplaced.set(false);
        }
        if (visible && event.target === inputTag.get()) {
          keyboardDismissPending.set(false);
        }
        keyboard.set({
          // A closing keyboard still carries its original dock until the final frame.
          target: visible ? event.target : keyboard.get().target,
          visible,
          interactive: event.duration === -1,
        });
      },
      onEnd: (event) => {
        'worklet';
        const current = keyboard.get();
        if (current.interactive && event.duration === -1) {
          // Android reports the actual endpoint of an interactive dismissal here.
          const nextVisible = event.height > 0 && event.progress > 0;
          if (!nextVisible) keyboardDismissPending.set(false);
          keyboard.set(
            nextVisible
              ? { target: event.target, visible: true, interactive: false }
              : hiddenKeyboard,
          );
        } else if (!current.visible && event.height === 0) {
          // A late hide must not detach a keyboard that has already started reopening.
          keyboardDismissPending.set(false);
          keyboard.set(hiddenKeyboard);
        }
      },
    },
    [focusedField, inputReplaced, inputTag, keyboard, keyboardDismissPending],
  );

  const handleKeyboardVisibilityChange = useCallback((visible: boolean) => {
    if (visible) {
      softKeyboardOpenWhileActiveRef.current = true;
    } else {
      dismissedForKeyboardRef.current = false;
      if (AppState?.currentState === 'active') {
        softKeyboardOpenWhileActiveRef.current = false;
      }
    }
  }, []);

  useAnimatedReaction(
    () => keyboardVisible.get(),
    (visible, previous) => {
      if (visible !== (previous ?? false)) scheduleOnRN(handleKeyboardVisibilityChange, visible);
    },
  );

  const handleEditingChange = useCallback(
    (active: boolean) => {
      if (!retainEditing) setIsEditing(active);
    },
    [retainEditing],
  );

  // React enables the controls on the same target change. Animation never waits for its commit.
  useAnimatedReaction(
    () => editingActive.get(),
    (active, previous) => {
      if (active !== (previous ?? false)) scheduleOnRN(handleEditingChange, active);
    },
  );

  const isComposerKeyboardVisible = useCallback(
    () =>
      !inputReplaced.get() && keyboard.get().target === inputTag.get() && keyboard.get().visible,
    [inputReplaced, inputTag, keyboard],
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const dismissForBackground = (force: boolean) => {
      const activeInput = activeInputRef.current;
      const hasSoftKeyboard = isComposerKeyboardVisible() || softKeyboardOpenWhileActiveRef.current;
      if (!hasSoftKeyboard && !force) return false;
      softKeyboardOpenWhileActiveRef.current = false;
      activeInputRef.current = null;
      isInputFocused.set(false);
      inputReplaced.set(true);
      dismissedForKeyboardRef.current = false;
      keyboardDismissPending.set(false);
      if (retainEditing) setIsEditing(false);
      keyboard.set(hiddenKeyboard);
      (activeInput ?? inputRef.current)?.blur();
      void KeyboardController.dismiss();
      return true;
    };

    const subscription = AppState?.addEventListener?.('change', (nextState) => {
      if (nextState === 'background') {
        wasBackgroundedRef.current = true;
        if (dismissForBackground(false)) {
          shouldDismissOnResumeRef.current = true;
        }
        return;
      }
      if (nextState === 'active' && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        const pendingResumeDismiss = shouldDismissOnResumeRef.current;
        shouldDismissOnResumeRef.current = false;
        dismissForBackground(pendingResumeDismiss);
      }
    });

    return () => subscription?.remove();
  }, [
    inputRef,
    inputReplaced,
    isComposerKeyboardVisible,
    isInputFocused,
    keyboard,
    keyboardDismissPending,
    retainEditing,
  ]);

  const registerInputTag = useCallback((tag: number | null) => inputTag.set(tag), [inputTag]);

  const setFocusedInput = useCallback(
    (input: Pick<ComposerInputHandle, 'blur'> | null) => {
      activeInputRef.current = input;
      isInputFocused.set(Boolean(input));
      if (input) {
        dismissedForKeyboardRef.current = false;
        keyboardDismissPending.set(false);
        inputReplaced.set(false);
        if (retainEditing) setIsEditing(true);
      }
    },
    [inputReplaced, isInputFocused, keyboardDismissPending, retainEditing],
  );

  const dismissInput = useCallback(() => {
    const activeInput = activeInputRef.current;
    const wasSoftKeyboardVisible = isComposerKeyboardVisible();
    activeInputRef.current = null;
    isInputFocused.set(false);
    if (retainEditing) setIsEditing(false);
    if (activeInput) {
      if (wasSoftKeyboardVisible) keyboardDismissPending.set(true);
      dismissedForKeyboardRef.current = true;
      activeInput.blur();
      return;
    }
    if (wasSoftKeyboardVisible && !dismissedForKeyboardRef.current) {
      keyboardDismissPending.set(true);
      dismissedForKeyboardRef.current = true;
      inputRef.current?.blur();
    }
  }, [inputRef, isComposerKeyboardVisible, isInputFocused, keyboardDismissPending, retainEditing]);

  const runInputReplacement = useCallback(
    async <TValue>(present: () => Promise<TValue> | TValue): Promise<TValue> => {
      const input = activeInputRef.current ?? inputRef.current;
      activeInputRef.current = null;
      isInputFocused.set(false);
      input?.blur();
      try {
        await KeyboardController.dismiss();
        if (!activeInputRef.current) inputReplaced.set(true);
      } finally {
        // Let the menu's closed UI become inert before handing off to a picker.
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return present();
    },
    [inputRef, inputReplaced, isInputFocused],
  );

  const state = useMemo(() => ({ isEditing }), [isEditing]);
  const signals = useMemo(
    () => ({
      editingActive,
      isInputFocused,
      keyboardDismissPending,
      keyboardTracking,
      keyboardVisible,
    }),
    [editingActive, isInputFocused, keyboardDismissPending, keyboardTracking, keyboardVisible],
  );
  const actions = useMemo(
    () => ({ dismissInput, registerInputTag, runInputReplacement, setFocusedInput }),
    [dismissInput, registerInputTag, runInputReplacement, setFocusedInput],
  );

  return { actions, signals, state };
}
