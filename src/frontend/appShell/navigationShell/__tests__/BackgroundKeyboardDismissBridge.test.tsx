import { AppState, type AppStateStatus } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackgroundKeyboardDismissBridge } from '../BackgroundKeyboardDismissBridge';

describe('BackgroundKeyboardDismissBridge', () => {
  let renderer: ReactTestRenderer;
  let listeners: Set<(state: AppStateStatus) => void>;
  let removeMock: jest.Mock;
  const initialAppState = AppState.currentState;

  function emitAppState(state: AppStateStatus) {
    AppState.currentState = state;
    listeners.forEach((listener) => listener(state));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    listeners = new Set();
    removeMock = jest.fn();
    AppState.currentState = 'active';
    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      const typed = listener as (state: AppStateStatus) => void;
      listeners.add(typed);
      return {
        remove: () => {
          listeners.delete(typed);
          removeMock();
        },
      };
    });
    act(() => {
      renderer = create(<BackgroundKeyboardDismissBridge />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    AppState.currentState = initialAppState;
    jest.restoreAllMocks();
  });

  it('dismisses an open keyboard when entering background and enforces dismissal on return to foreground', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);

    act(() => emitAppState('background'));
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(1);

    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
    act(() => emitAppState('active'));
    expect(KeyboardController.dismiss).toHaveBeenCalledTimes(2);
  });

  it('does not dismiss when no keyboard is visible on background or return', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(false);

    act(() => emitAppState('background'));
    act(() => emitAppState('active'));
    expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  });

  it('ignores transient inactive transitions without entering background', () => {
    jest.mocked(KeyboardController.isVisible).mockReturnValue(true);

    act(() => emitAppState('inactive'));
    act(() => emitAppState('active'));
    expect(KeyboardController.dismiss).not.toHaveBeenCalled();
  });

  it('removes its AppState listener on unmount', () => {
    act(() => renderer.unmount());
    expect(removeMock).toHaveBeenCalledTimes(1);
    act(() => {
      renderer = create(<BackgroundKeyboardDismissBridge />);
    });
  });
});
