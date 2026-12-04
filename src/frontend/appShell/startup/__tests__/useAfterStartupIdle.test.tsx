import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StartupCoverVisibleProvider } from '../StartupReadinessContext';
import { useAfterStartupIdle } from '../useAfterStartupIdle';

const TIMEOUT_MS = 300;
const originalIdleRequest = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback');
const originalIdleCancel = Object.getOwnPropertyDescriptor(globalThis, 'cancelIdleCallback');

function setIdleCallbacks(
  request?: typeof requestIdleCallback,
  cancel?: typeof cancelIdleCallback,
) {
  Object.defineProperty(globalThis, 'requestIdleCallback', { configurable: true, value: request });
  Object.defineProperty(globalThis, 'cancelIdleCallback', { configurable: true, value: cancel });
}

function renderReadiness() {
  let isReady = false;
  let renderer: ReactTestRenderer;

  function Probe() {
    isReady = useAfterStartupIdle(TIMEOUT_MS);
    return null;
  }

  function tree(visible: boolean) {
    return (
      <StartupCoverVisibleProvider visible={visible}>
        <Probe />
      </StartupCoverVisibleProvider>
    );
  }

  act(() => {
    renderer = create(tree(true));
  });

  return {
    get isReady() {
      return isReady;
    },
    hideCover: () => act(() => renderer.update(tree(false))),
    unmount: () => act(() => renderer.unmount()),
  };
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  if (originalIdleRequest) {
    Object.defineProperty(globalThis, 'requestIdleCallback', originalIdleRequest);
  } else {
    Reflect.deleteProperty(globalThis, 'requestIdleCallback');
  }
  if (originalIdleCancel) {
    Object.defineProperty(globalThis, 'cancelIdleCallback', originalIdleCancel);
  } else {
    Reflect.deleteProperty(globalThis, 'cancelIdleCallback');
  }
});

test('waits for the cover to hide and then uses the first idle slot with a timeout', () => {
  const request = jest.fn<number, Parameters<typeof requestIdleCallback>>(() => 1);
  const cancel = jest.fn();
  setIdleCallbacks(request, cancel);
  const startup = renderReadiness();

  act(() => jest.advanceTimersByTime(TIMEOUT_MS));
  expect(request).not.toHaveBeenCalled();
  expect(startup.isReady).toBe(false);

  startup.hideCover();
  expect(request).toHaveBeenCalledWith(expect.any(Function), { timeout: TIMEOUT_MS });
  expect(startup.isReady).toBe(false);

  const [onIdle] = request.mock.calls[0];
  act(() => onIdle({ didTimeout: false, timeRemaining: () => 20 }));
  expect(startup.isReady).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  startup.unmount();
});

test('schedules a fallback timer only after the cover is hidden', () => {
  setIdleCallbacks();
  const startup = renderReadiness();
  act(() => jest.advanceTimersByTime(TIMEOUT_MS));
  expect(startup.isReady).toBe(false);

  startup.hideCover();
  act(() => jest.advanceTimersByTime(TIMEOUT_MS - 1));
  expect(startup.isReady).toBe(false);
  act(() => jest.advanceTimersByTime(1));
  expect(startup.isReady).toBe(true);
  startup.unmount();
});

test('cancels pending idle work on unmount', () => {
  const cancel = jest.fn();
  setIdleCallbacks(() => 7, cancel);
  const startup = renderReadiness();
  startup.hideCover();
  startup.unmount();
  expect(cancel).toHaveBeenCalledWith(7);
});

test('clears the fallback timer on unmount', () => {
  setIdleCallbacks();
  const startup = renderReadiness();
  const timers = jest.getTimerCount();
  startup.hideCover();
  expect(jest.getTimerCount()).toBe(timers + 1);
  startup.unmount();
  expect(jest.getTimerCount()).toBe(timers);
});
