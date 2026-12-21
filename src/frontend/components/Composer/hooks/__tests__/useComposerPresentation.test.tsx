import type { ComposerInputHandle } from '@cherrystudio/ui/components';
import { useComposerPresentation } from '@cherrystudio/ui/layout';
import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import {
  KeyboardController,
  useKeyboardHandler,
  useReanimatedFocusedInput,
} from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('react-native-reanimated', () =>
  jest.requireActual('@/frontend/components/Composer/components/__tests__/_sharedValueMock'),
);

const field = 42;
const search = 7;
const blur = jest.fn();
const inputRef = { current: { blur } as unknown as ComposerInputHandle };
let presentation: ReturnType<typeof useComposerPresentation>;
let renderer: ReactTestRenderer;
let appStateListeners: Set<(state: AppStateStatus) => void>;
const initialAppState = AppState.currentState;

function emitAppState(state: AppStateStatus) {
  AppState.currentState = state;
  appStateListeners.forEach((listener) => listener(state));
}

function Harness({ retainEditing }: { retainEditing?: boolean }) {
  const current = useComposerPresentation(inputRef, retainEditing);
  useLayoutEffect(() => {
    presentation = current;
  });
  return null;
}

function keyboard(phase: 'onStart' | 'onEnd', target: number, height: number, duration = 250) {
  const handler = jest.mocked(useKeyboardHandler).mock.lastCall![0];
  act(() => handler[phase]?.({ target, height, progress: height > 0 ? 1 : 0, duration }));
}

function expectLayout(editing: boolean, tracking: boolean, visible = editing) {
  expect(presentation.state.isEditing).toBe(editing);
  expect(presentation.signals.editingActive.get()).toBe(editing);
  expect(presentation.signals.keyboardVisible.get()).toBe(visible);
  expect(presentation.signals.keyboardTracking.get()).toBe(tracking);
}

beforeEach(() => {
  jest.clearAllMocks();
  appStateListeners = new Set();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    const typed = listener as (state: AppStateStatus) => void;
    appStateListeners.add(typed);
    return {
      remove: () => {
        appStateListeners.delete(typed);
      },
    };
  });
  act(() => {
    renderer = create(<Harness />);
  });
  act(() => presentation.actions.registerInputTag(field));
});
afterEach(() => {
  act(() => renderer.unmount());
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
});

test('focus stays compact while another field owns a visible keyboard', () => {
  keyboard('onStart', search, 336);
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(false, false);
});

test('iOS hardware focus activates editing without a software keyboard', () => {
  expectLayout(false, false);
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
  keyboard('onStart', field, 0);
  expectLayout(true, false, false);
  keyboard('onStart', -1, 55);
  expectLayout(true, false, false);
});

test('hardware focus ends on blur or dismissal without a pending keyboard close', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
  act(() => presentation.actions.setFocusedInput(null));
  expectLayout(false, false);
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
  act(() => presentation.actions.dismissInput());
  expectLayout(false, false);
  expect(blur).toHaveBeenCalledTimes(1);
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);
});

test('hardware focus yields to a picker and resumes on refocus', async () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
  const present = jest.fn();
  await act(async () => {
    await presentation.actions.runInputReplacement(present);
  });
  expect(blur).toHaveBeenCalledTimes(1);
  expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);
  expect(present).toHaveBeenCalledTimes(1);
  expectLayout(false, false);
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);
  keyboard('onStart', field, 320, 0);
  expectLayout(false, false);
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
});

test('switching between hardware and software keyboards keeps the focused editor active', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);
  keyboard('onStart', field, 320);
  expectLayout(true, true);
  keyboard('onStart', -1, 0);
  expectLayout(true, true, false);
  keyboard('onEnd', -1, 0);
  expectLayout(true, false, false);
});

test('interactive dismissal overrides focus until cancellation or blur', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  keyboard('onStart', field, 0, -1);
  expectLayout(false, true);
  keyboard('onEnd', field, 320, -1);
  expectLayout(true, true);
  keyboard('onStart', field, 0, -1);
  act(() => presentation.actions.setFocusedInput(null));
  keyboard('onEnd', field, 0, -1);
  expectLayout(false, false);
});

test('Android focus alone stays compact even after the soft keyboard closes', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  act(() => renderer.update(<Harness />));
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(false, false);
  keyboard('onStart', field, 320);
  expectLayout(true, true);
  keyboard('onStart', -1, 0);
  expectLayout(false, true);
  keyboard('onEnd', -1, 0);
  expectLayout(false, false);
});

test('starts from the native keyboard, collapses on system hide and follows the whole close', () => {
  keyboard('onStart', field, 336);
  expectLayout(true, true);
  keyboard('onStart', -1, 0);
  expectLayout(false, true);
  keyboard('onEnd', -1, 0);
  expectLayout(false, false);
  expect(blur).not.toHaveBeenCalled();
});

test('reacquires an already open keyboard when the field registers or focus transfers back', () => {
  act(() => presentation.actions.registerInputTag(null));
  keyboard('onStart', field, 300);
  expectLayout(false, false);
  act(() => presentation.actions.registerInputTag(field));
  expectLayout(true, true);
  keyboard('onStart', search, 300, 0);
  expectLayout(false, false);
  keyboard('onStart', field, 300, 0);
  expectLayout(true, true);
  act(() => presentation.actions.registerInputTag(null));
  expectLayout(false, false);
});

test('a late hide completion during a reopen keeps the composer and dock active', () => {
  keyboard('onStart', field, 320);
  keyboard('onStart', -1, 0);
  keyboard('onStart', field, 320);
  keyboard('onEnd', -1, 0);
  expectLayout(true, true);
});

test('an interactive close can be cancelled or completed', () => {
  keyboard('onStart', field, 320);
  keyboard('onStart', field, 0, -1);
  keyboard('onEnd', field, 320, -1);
  expectLayout(true, true);
  keyboard('onStart', field, 320, -1);
  keyboard('onEnd', field, 0, -1);
  expectLayout(false, false);
});

test('explicit dismissal blurs the active input once and lets the keyboard drive the layout', () => {
  act(() => presentation.actions.dismissInput());
  expect(blur).not.toHaveBeenCalled();
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  act(() => {
    presentation.actions.dismissInput();
    presentation.actions.dismissInput();
  });
  expect(blur).toHaveBeenCalledTimes(1);
  expectLayout(true, true);
  keyboard('onStart', -1, 0);
  expectLayout(false, true);
});

test('dismisses the input that took focus', () => {
  const alternate = { blur: jest.fn() };
  act(() => presentation.actions.setFocusedInput(alternate));
  act(() => presentation.actions.dismissInput());
  expect(alternate.blur).toHaveBeenCalledTimes(1);
  expect(blur).not.toHaveBeenCalled();
});

test.each(['selected', 'cancelled', 'failed'])(
  'hands off to a picker (%s) after keyboard dismissal',
  async (result) => {
    let finish!: () => void;
    jest.mocked(KeyboardController.dismiss).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    act(() => presentation.actions.setFocusedInput(inputRef.current));
    keyboard('onStart', field, 320);
    const present = jest.fn(() => {
      if (result === 'failed') throw new Error(result);
      return result;
    });
    const replacement = presentation.actions.runInputReplacement(present);
    expect(blur).toHaveBeenCalledTimes(1);
    keyboard('onStart', field, 0);
    expectLayout(false, true);
    keyboard('onEnd', field, 0);
    expect(present).not.toHaveBeenCalled();
    finish();
    if (result === 'failed') await expect(replacement).rejects.toThrow(result);
    else await expect(replacement).resolves.toBe(result);
    keyboard('onStart', search, 320);
    expectLayout(false, false);
    keyboard('onStart', field, 320, 0); // Android restores the previous window's coordinates.
    expectLayout(false, false);
    act(() => presentation.actions.setFocusedInput(inputRef.current));
    expectLayout(false, false);
    keyboard('onStart', field, 320);
    expectLayout(true, true);
  },
);

test('the painting workspace retains editing until it is explicitly dismissed', () => {
  act(() => renderer.update(<Harness retainEditing />));
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 300);
  keyboard('onStart', field, 0);
  keyboard('onEnd', field, 0);
  expect(presentation.state.isEditing).toBe(true);
  expect(presentation.signals.keyboardVisible.get()).toBe(false);
  act(() => presentation.actions.dismissInput());
  expectLayout(false, false);
});

test('falls back to blurring inputRef once when keyboardVisible is true without a focus record', () => {
  keyboard('onStart', field, 300);
  expectLayout(true, true);
  act(() => {
    presentation.actions.dismissInput();
    presentation.actions.dismissInput();
  });
  expect(blur).toHaveBeenCalledTimes(1);
});

test('dismisses active composer keyboard on background and re-enforces dismissal on return to foreground', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  expectLayout(true, true);

  act(() => emitAppState('background'));
  expect(blur).toHaveBeenCalledTimes(1);
  expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);
  expectLayout(false, false);

  act(() => emitAppState('active'));
  expect(blur).toHaveBeenCalledTimes(2);
  expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);
  expectLayout(false, false);

  // Focusing again after returning from background works normally.
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  expectLayout(true, true);
});

test('ignores a zero-duration resync of the old field after resume until it regains focus', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  expectLayout(true, true);
  act(() => emitAppState('background'));
  act(() => emitAppState('active'));

  const { input }: ReturnType<typeof useReanimatedFocusedInput> = jest
    .mocked(useReanimatedFocusedInput)
    .mock.results.at(-1)!.value;
  jest.mocked(input.get).mockReturnValueOnce(null);
  keyboard('onStart', field, 320, 0);
  expectLayout(false, false);
  expect(presentation.signals.isInputFocused.get()).toBe(false);

  // Native focus can be reported before the React focus callback.
  jest.mocked(input.get).mockReturnValueOnce({ ...input.value!, target: field });
  keyboard('onStart', field, 320, 0);
  expectLayout(true, true);
});

test('reclaims tracking on a positive-duration keyboard open after background before focus callbacks fire', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  act(() => emitAppState('background'));
  act(() => emitAppState('active'));

  const { input }: ReturnType<typeof useReanimatedFocusedInput> = jest
    .mocked(useReanimatedFocusedInput)
    .mock.results.at(-1)!.value;
  jest.mocked(input.get).mockReturnValueOnce(null);
  keyboard('onStart', field, 320, 0);
  expectLayout(false, false);

  jest.mocked(input.get).mockReturnValueOnce(null);
  keyboard('onStart', field, 320, 250);
  expectLayout(true, true);
});

test('dismisses retained editing composer on background and return when soft keyboard was open', () => {
  act(() => renderer.update(<Harness retainEditing />));
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 300);
  expect(presentation.state.isEditing).toBe(true);

  // iOS may emit inactive + hide before background; still dismiss on background and active return.
  act(() => emitAppState('inactive'));
  keyboard('onStart', field, 0);
  keyboard('onEnd', field, 0);
  expect(blur).not.toHaveBeenCalled();

  act(() => emitAppState('background'));
  expect(blur).toHaveBeenCalledTimes(1);
  expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);
  expectLayout(false, false);

  act(() => emitAppState('active'));
  expect(blur).toHaveBeenCalledTimes(2);
  expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);
  expectLayout(false, false);
});

test('does not blur retained editing composer on background when soft keyboard was already closed while active', () => {
  act(() => renderer.update(<Harness retainEditing />));
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 300);
  keyboard('onStart', field, 0);
  keyboard('onEnd', field, 0);
  expect(presentation.state.isEditing).toBe(true);
  expect(presentation.signals.keyboardVisible.get()).toBe(false);

  act(() => emitAppState('background'));
  act(() => emitAppState('active'));
  expect(blur).not.toHaveBeenCalled();
  expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  expect(presentation.state.isEditing).toBe(true);
});

test('preserves hardware keyboard focus across background and return when soft keyboard never opened', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expectLayout(true, false, false);

  act(() => emitAppState('background'));
  expectLayout(true, false, false);
  act(() => emitAppState('active'));
  expectLayout(true, false, false);
  expect(blur).not.toHaveBeenCalled();
  expect(KeyboardController.dismiss).not.toHaveBeenCalled();
});

test('tracks keyboardDismissPending across send dismissal and keyboard end', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);

  // Dismissing without an open soft keyboard does not arm keyboardDismissPending.
  act(() => presentation.actions.dismissInput());
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);
  expect(blur).toHaveBeenCalledTimes(1);

  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  act(() => presentation.actions.dismissInput());
  expect(presentation.signals.keyboardDismissPending.get()).toBe(true);

  keyboard('onStart', -1, 0);
  expect(presentation.signals.keyboardDismissPending.get()).toBe(true);
  keyboard('onEnd', -1, 0);
  expect(presentation.signals.keyboardDismissPending.get()).toBe(false);
});

test('ignores transient inactive transitions and inactive composers on background', () => {
  act(() => presentation.actions.setFocusedInput(inputRef.current));
  keyboard('onStart', field, 320);
  act(() => emitAppState('inactive'));
  act(() => emitAppState('active'));
  expect(blur).not.toHaveBeenCalled();
  expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  expectLayout(true, true);

  // Dismiss composer first, then let another field (search) own the keyboard.
  act(() => presentation.actions.dismissInput());
  keyboard('onStart', search, 320);
  blur.mockClear();

  act(() => emitAppState('background'));
  act(() => emitAppState('active'));
  expect(blur).not.toHaveBeenCalled();
  expect(KeyboardController.dismiss).not.toHaveBeenCalled();
});
