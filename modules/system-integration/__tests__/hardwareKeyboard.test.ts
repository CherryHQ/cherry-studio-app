import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { observeIPadHardwareKeyboard } from '../hardwareKeyboard';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock('react-native', () => ({ Platform: { OS: 'ios', isPad: true } }));

afterEach(() => {
  jest.restoreAllMocks();
  jest.mocked(requireOptionalNativeModule).mockReset();
});

test('leaves phones and older native clients on the software keyboard path', () => {
  const onChange = jest.fn();
  const device = jest.replaceProperty(Platform as { isPad: boolean }, 'isPad', false);
  expect(observeIPadHardwareKeyboard(onChange)).toBeUndefined();
  expect(requireOptionalNativeModule).not.toHaveBeenCalled();
  device.restore();
  jest.mocked(requireOptionalNativeModule).mockReturnValue({});
  expect(observeIPadHardwareKeyboard(onChange)).toBeUndefined();
  expect(onChange).not.toHaveBeenCalled();
});

test('reads an already attached iPad keyboard, refreshes on changes, and unsubscribes', () => {
  const onChange = jest.fn();
  const remove = jest.fn();
  const addListener = jest.fn((_name: string, _refresh: () => void) => ({ remove }));
  const connected = jest.fn(() => true);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    addListener,
    isHardwareKeyboardConnected: connected,
  });
  const dispose = observeIPadHardwareKeyboard(onChange);
  expect(onChange).toHaveBeenLastCalledWith(true);
  expect(addListener).toHaveBeenCalledWith('onHardwareKeyboardChanged', expect.any(Function));
  connected.mockReturnValue(false);
  addListener.mock.calls[0][1]();
  expect(onChange).toHaveBeenLastCalledWith(false);
  dispose?.();
  expect(remove).toHaveBeenCalledTimes(1);
});
