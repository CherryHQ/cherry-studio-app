import { AppState, type AppStateStatus, Keyboard } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackgroundKeyboardDismissBridge } from '../BackgroundKeyboardDismissBridge';

type KeyboardEventName =
  | 'keyboardWillShow'
  | 'keyboardDidShow'
  | 'keyboardWillHide'
  | 'keyboardDidHide';

describe('BackgroundKeyboardDismissBridge', () => {
  let renderer: ReactTestRenderer;
  let listeners: Set<(state: AppStateStatus) => void>;
  let removeAppStateMock: jest.Mock;
  let keyboardListeners: Record<KeyboardEventName, Set<() => void>>;
  let keyboardEventRemovers: jest.Mock[];
  let frameCallbacks: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let requestAnimationFrameSpy: jest.SpyInstance;
  let cancelAnimationFrameSpy: jest.SpyInstance;
  let keyboardIsVisibleSpy: jest.SpyInstance;
  let keyboardDismissSpy: jest.SpyInstance;
  const initialAppState = AppState.currentState;

  function emitAppState(state: AppStateStatus) {
    AppState.currentState = state;
    listeners.forEach((listener) => listener(state));
  }

  function emitKeyboardEvent(name: KeyboardEventName) {
    keyboardListeners[name].forEach((listener) => listener());
  }

  function flushAnimationFrames() {
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    callbacks.forEach((callback) => callback(0));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    listeners = new Set();
    removeAppStateMock = jest.fn();
    keyboardListeners = {
      keyboardWillShow: new Set(),
      keyboardDidShow: new Set(),
      keyboardWillHide: new Set(),
      keyboardDidHide: new Set(),
    };
    keyboardEventRemovers = [];
    frameCallbacks = new Map();
    nextFrameId = 1;
    AppState.currentState = 'active';
    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
    keyboardIsVisibleSpy = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    keyboardDismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      const typed = listener as (state: AppStateStatus) => void;
      listeners.add(typed);
      return {
        remove: () => {
          listeners.delete(typed);
          removeAppStateMock();
        },
      };
    });
    jest.mocked(KeyboardEvents.addListener).mockImplementation((name, cb) => {
      const listener = () => cb({} as never);
      keyboardListeners[name].add(listener);
      const remove = jest.fn(() => {
        keyboardListeners[name].delete(listener);
      });
      keyboardEventRemovers.push(remove);
      return { remove } as unknown as ReturnType<typeof KeyboardEvents.addListener>;
    });
    requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        const id = nextFrameId++;
        frameCallbacks.set(id, callback);
        return id;
      });
    cancelAnimationFrameSpy = jest
      .spyOn(global, 'cancelAnimationFrame')
      .mockImplementation((id) => {
        if (id != null) {
          frameCallbacks.delete(id);
        }
      });

    act(() => {
      renderer = create(<BackgroundKeyboardDismissBridge />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    AppState.currentState = initialAppState;
    keyboardIsVisibleSpy.mockRestore();
    keyboardDismissSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
    requestAnimationFrameSpy.mockRestore();
    jest.restoreAllMocks();
  });

  it('dismisses an open keyboard via Keyboard and KeyboardController on background and return to foreground', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);

    act(() => emitAppState('background'));
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(1);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);

    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
    act(() => emitAppState('active'));
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(2);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);

    // No extra dismiss on rAF when keyboard stays hidden.
    act(flushAnimationFrames);
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(2);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);
  });

  it('handles iOS inactive -> keyboardDidHide -> background -> active and late next-frame restore', () => {
    act(() => emitKeyboardEvent('keyboardDidShow'));
    act(() => emitAppState('inactive'));
    // Hide emitted while inactive must not clear the active-session soft-keyboard flag.
    act(() => emitKeyboardEvent('keyboardDidHide'));
    expect(keyboardDismissSpy).not.toHaveBeenCalled();

    act(() => emitAppState('background'));
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(1);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);

    act(() => emitAppState('active'));
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(2);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);

    // If UIKit restores the keyboard on the next frame after active, dismiss once more.
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);
    act(flushAnimationFrames);
    expect(keyboardDismissSpy).toHaveBeenCalledTimes(3);
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(3);
  });

  it('clears soft keyboard tracking when keyboardDidHide occurs while active', () => {
    act(() => emitKeyboardEvent('keyboardWillShow'));
    act(() => emitKeyboardEvent('keyboardDidHide'));
    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
    keyboardIsVisibleSpy.mockReturnValue(false);

    act(() => emitAppState('background'));
    act(() => emitAppState('active'));
    expect(keyboardDismissSpy).not.toHaveBeenCalled();
    expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  });

  it('ignores transient inactive transitions without entering background', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);

    act(() => emitAppState('inactive'));
    act(() => emitAppState('active'));
    expect(keyboardDismissSpy).not.toHaveBeenCalled();
    expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  });

  it('removes AppState/KeyboardEvents listeners and cancels pending resume rAF on unmount', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);
    act(() => emitAppState('background'));
    act(() => emitAppState('active'));
    expect(frameCallbacks.size).toBe(1);

    act(() => renderer.unmount());
    expect(removeAppStateMock).toHaveBeenCalledTimes(1);
    expect(keyboardEventRemovers).toHaveLength(3);
    for (const remove of keyboardEventRemovers) {
      expect(remove).toHaveBeenCalledTimes(1);
    }
    expect(cancelAnimationFrameSpy).toHaveBeenCalled();
    expect(frameCallbacks.size).toBe(0);

    act(() => {
      renderer = create(<BackgroundKeyboardDismissBridge />);
    });
  });
});
