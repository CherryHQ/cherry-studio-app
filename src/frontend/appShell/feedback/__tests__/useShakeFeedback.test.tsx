import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { captureFeedbackScreenshot, removeFeedbackScreenshot } from '../feedbackScreenshot';
import { useShakeFeedback } from '../useShakeFeedback';

const mockRemove = jest.fn();
let mockMotion: (sample: { x: number; y: number; z: number; timestamp: number }) => void;
jest.mock('../../../../../modules/diagnostics', () => ({
  observeDiagnosticMotion: (listener: typeof mockMotion) => {
    mockMotion = listener;
    return { remove: mockRemove };
  },
}));
jest.mock('../feedbackScreenshot', () => ({
  captureFeedbackScreenshot: jest.fn(),
  removeFeedbackScreenshot: jest.fn(),
}));

const screenshot = { id: 'capture', uri: 'file:///capture.png' };
const onCaptured = jest.fn();
const prepareForNavigation = jest.fn();
const canStart = jest.fn();
let renderer: ReactTestRenderer;
let stateChanged: (state: AppStateStatus) => void;
let removeAppState: jest.Mock;
function Probe({
  enabled = true,
  route = '/home',
  captureScreenshot = true,
  onLayout,
}: {
  enabled?: boolean;
  route?: string;
  captureScreenshot?: boolean;
  onLayout?: () => void;
}) {
  useShakeFeedback({
    enabled,
    route,
    onCaptured,
    prepareForNavigation,
    canStart,
    captureScreenshot,
  });
  useLayoutEffect(() => onLayout?.(), [onLayout]);
  return null;
}
function shake(start = 0) {
  mockMotion({ x: 0, y: 0, z: 1, timestamp: start - 50 });
  mockMotion({ x: 3, y: 0, z: 1, timestamp: start });
  mockMotion({ x: 0, y: 0, z: 1, timestamp: start + 50 });
  mockMotion({ x: -3, y: 0, z: 1, timestamp: start + 200 });
}

beforeEach(() => {
  jest.clearAllMocks();
  prepareForNavigation.mockResolvedValue(true);
  canStart.mockReturnValue(true);
  AppState.currentState = 'active';
  removeAppState = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    stateChanged = callback;
    return { remove: removeAppState };
  });
  jest.mocked(captureFeedbackScreenshot).mockResolvedValue(screenshot);
  act(() => {
    renderer = create(<Probe />);
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

test('captures before opening and blocks repeated shakes while capture/navigation is pending', async () => {
  let resolve!: (image: typeof screenshot) => void;
  jest.mocked(captureFeedbackScreenshot).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  act(() => {
    shake();
    shake(3000);
  });
  expect(captureFeedbackScreenshot).toHaveBeenCalledTimes(1);
  expect(onCaptured).not.toHaveBeenCalled();
  await act(async () => {
    resolve(screenshot);
  });
  expect(onCaptured).toHaveBeenCalledWith(screenshot);
  act(() => shake(6000));
  expect(captureFeedbackScreenshot).toHaveBeenCalledTimes(1);
});

test.each(['background', 'route', 'unmount', 'disabled'])(
  'discards late captures after %s',
  async (change) => {
    let resolve!: (image: typeof screenshot) => void;
    jest.mocked(captureFeedbackScreenshot).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    act(() => shake());
    act(() => {
      if (change === 'background') {
        AppState.currentState = 'background';
        stateChanged('background');
        AppState.currentState = 'active';
        stateChanged('active');
      } else if (change === 'route') renderer.update(<Probe route="/settings" />);
      else if (change === 'disabled') renderer.update(<Probe enabled={false} />);
      else renderer.unmount();
    });
    await act(async () => {
      resolve(screenshot);
    });
    expect(onCaptured).not.toHaveBeenCalled();
    expect(removeFeedbackScreenshot).toHaveBeenCalledWith(screenshot);
    if (change === 'route') expect(mockRemove).not.toHaveBeenCalled();
    else expect(mockRemove).toHaveBeenCalled();
  },
);

test('opens text feedback when capture fails and releases subscriptions when disabled', async () => {
  jest.mocked(captureFeedbackScreenshot).mockRejectedValueOnce(new Error('capture unavailable'));
  await act(async () => shake());
  expect(onCaptured).toHaveBeenCalledWith(undefined);
  act(() => renderer.update(<Probe enabled={false} />));
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(removeAppState).toHaveBeenCalledTimes(1);
});

test('disabling stops observation and prevents background/foreground from restarting it', () => {
  act(() => renderer.update(<Probe enabled={false} />));
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(removeAppState).toHaveBeenCalledTimes(1);
  act(() => shake());
  expect(captureFeedbackScreenshot).not.toHaveBeenCalled();
  act(() => renderer.update(<Probe enabled={false} route="/settings/privacy" />));
  expect(AppState.addEventListener).toHaveBeenCalledTimes(1);
});

test('a motion event during the disabling commit cannot start a capture', () => {
  act(() => renderer.update(<Probe enabled={false} onLayout={() => shake()} />));
  expect(captureFeedbackScreenshot).not.toHaveBeenCalled();
});

test('motion peaks on different routes never count as the same shake', async () => {
  act(() => mockMotion({ x: 3, y: 0, z: 1, timestamp: 0 }));
  act(() => renderer.update(<Probe route="/settings" />));
  await act(async () => {
    mockMotion({ x: 0, y: 0, z: 1, timestamp: 50 });
    mockMotion({ x: -3, y: 0, z: 1, timestamp: 200 });
  });
  expect(captureFeedbackScreenshot).not.toHaveBeenCalled();
  await act(async () => shake(400));
  expect(onCaptured).toHaveBeenCalledWith(screenshot);
});

test('captures the overlay, then waits for dismissal before opening feedback', async () => {
  let finish!: (ready: boolean) => void;
  prepareForNavigation.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => shake());
  expect(prepareForNavigation).toHaveBeenCalledTimes(1);
  expect(jest.mocked(captureFeedbackScreenshot).mock.invocationCallOrder[0]).toBeLessThan(
    prepareForNavigation.mock.invocationCallOrder[0]!,
  );
  expect(onCaptured).not.toHaveBeenCalled();
  act(() => shake(3000));
  expect(captureFeedbackScreenshot).toHaveBeenCalledTimes(1);
  await act(async () => finish(true));
  expect(onCaptured).toHaveBeenCalledWith(screenshot);
});

test('a blocking dialog skips capture and navigation; a later shake can retry', async () => {
  canStart.mockReturnValueOnce(false);
  await act(async () => shake());
  expect(onCaptured).not.toHaveBeenCalled();
  expect(captureFeedbackScreenshot).not.toHaveBeenCalled();
  expect(prepareForNavigation).not.toHaveBeenCalled();
  expect(removeFeedbackScreenshot).not.toHaveBeenCalled();
  await act(async () => shake(3000));
  expect(onCaptured).toHaveBeenCalledWith(screenshot);
});

test.each(['background', 'route', 'unmount', 'disabled'])(
  'cancels overlay handoff after %s',
  async (change) => {
    let signal!: AbortSignal;
    prepareForNavigation.mockImplementationOnce((pendingSignal: AbortSignal) => {
      signal = pendingSignal;
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(false)));
    });
    await act(async () => shake());
    await act(async () => {
      if (change === 'background') {
        AppState.currentState = 'background';
        stateChanged('background');
      } else if (change === 'route') renderer.update(<Probe route="/settings" />);
      else if (change === 'disabled') renderer.update(<Probe enabled={false} />);
      else renderer.unmount();
    });
    expect(signal.aborted).toBe(true);
    expect(onCaptured).not.toHaveBeenCalled();
    expect(removeFeedbackScreenshot).toHaveBeenCalledWith(screenshot);
  },
);

test('sensitive surfaces enter text feedback without capturing pixels', async () => {
  const motion = mockMotion;
  act(() => renderer.update(<Probe route="/settings/provider/secret" captureScreenshot={false} />));
  expect(mockMotion).toBe(motion);
  expect(mockRemove).not.toHaveBeenCalled();
  expect(AppState.addEventListener).toHaveBeenCalledTimes(1);
  expect(removeAppState).not.toHaveBeenCalled();
  await act(async () => shake());
  expect(captureFeedbackScreenshot).not.toHaveBeenCalled();
  expect(prepareForNavigation).toHaveBeenCalledTimes(1);
  expect(onCaptured).toHaveBeenCalledWith(undefined);
});

test('a late capture from the previous route cannot disarm a new handoff', async () => {
  const previous = Promise.withResolvers<typeof screenshot>();
  const current = Promise.withResolvers<boolean>();
  jest.mocked(captureFeedbackScreenshot).mockReturnValueOnce(previous.promise);
  prepareForNavigation.mockReturnValueOnce(current.promise);
  act(() => shake());
  act(() => renderer.update(<Probe route="/more" />));
  await act(async () => shake(3000));
  await act(async () => previous.resolve({ ...screenshot, id: 'previous' }));
  act(() => shake(6000));
  expect(captureFeedbackScreenshot).toHaveBeenCalledTimes(2);
  expect(removeFeedbackScreenshot).toHaveBeenCalledWith({ ...screenshot, id: 'previous' });
  await act(async () => current.resolve(true));
  expect(onCaptured.mock.calls).toEqual([[screenshot]]);
});

test('a blocker appearing during capture still cancels handoff and deletes the image', async () => {
  prepareForNavigation.mockResolvedValueOnce(false);
  await act(async () => shake());
  expect(captureFeedbackScreenshot).toHaveBeenCalledTimes(1);
  expect(onCaptured).not.toHaveBeenCalled();
  expect(removeFeedbackScreenshot).toHaveBeenCalledWith(screenshot);
});
