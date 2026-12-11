import { startTransition, useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DiagnosisSheet } from '@/frontend/appShell/diagnosis';

import {
  FeedbackCaptureProvider,
  useFeedbackActions,
  useFeedbackCapture,
} from '../FeedbackCaptureProvider';
import { type FeedbackScreenshot, removeFeedbackScreenshot } from '../feedbackScreenshot';
import { useShakeFeedback } from '../useShakeFeedback';

const mockPrepare = jest.fn();
jest.mock('@cherrystudio/ui/shell', () => ({
  useOverlayNavigation: () => ({
    prepareForNavigation: mockPrepare,
    canNavigate: () => true,
  }),
}));

let mockPath = '/home';
let mockConsentPending = false;
let mockShakeEnabled = true;
const mockRouteListeners = new Set<() => void>();
const mockSubscribeRoute = (listener: () => void) => {
  mockRouteListeners.add(listener);
  return () => mockRouteListeners.delete(listener);
};
const mockUsePreference = jest.fn(() => [mockShakeEnabled, jest.fn()]);
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  usePathname: () =>
    jest.requireActual('react').useSyncExternalStore(mockSubscribeRoute, () => mockPath),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/frontend/appShell/privacy', () => ({
  usePrivacyConsentPending: () => mockConsentPending,
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => mockUsePreference() }));
jest.mock('../useShakeFeedback', () => ({ useShakeFeedback: jest.fn() }));
jest.mock('../feedbackScreenshot', () => ({ removeFeedbackScreenshot: jest.fn() }));
jest.mock('@/frontend/appShell/diagnosis', () => ({ DiagnosisSheet: jest.fn(() => null) }));

let value: ReturnType<typeof useFeedbackCapture>;
let actions: ReturnType<typeof useFeedbackActions>;
let renderer: ReactTestRenderer;
function Probe({ onLayout }: { onLayout?: () => void }) {
  const current = useFeedbackCapture();
  const currentActions = useFeedbackActions();
  useLayoutEffect(() => {
    value = current;
    actions = currentActions;
  });
  useLayoutEffect(() => onLayout?.(), [onLayout]);
  return null;
}
function tree(onLayout?: () => void) {
  return (
    <FeedbackCaptureProvider>
      <Probe onLayout={onLayout} />
    </FeedbackCaptureProvider>
  );
}
function options() {
  return jest.mocked(useShakeFeedback).mock.calls.at(-1)![0];
}
function completeShake(image?: FeedbackScreenshot) {
  const capture = options();
  const finish = capture.onCaptureStarted?.();
  capture.onCaptured(image);
  finish?.();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPath = '/home';
  mockConsentPending = false;
  mockShakeEnabled = true;
  mockPrepare.mockResolvedValue(true);
  AppState.currentState = 'active';
  act(() => {
    renderer = create(tree());
  });
});
afterEach(() => act(() => renderer.unmount()));

test('hands off a captured image and deletes it on leaving the form', () => {
  const image = { id: 'capture', uri: 'file:///capture.png' };
  act(() => completeShake(image));
  expect(value.screenshot).toEqual(image);
  expect(mockPush).toHaveBeenCalledWith('/settings/about/feedback/new');
  mockPath = '/settings/about/feedback/new';
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(false);
  expect(removeFeedbackScreenshot).not.toHaveBeenCalled();
  mockPath = '/home';
  act(() => renderer.update(tree()));
  expect(removeFeedbackScreenshot).toHaveBeenCalledWith(image);
  expect(value.screenshot).toBeUndefined();
});

test('manual entry has no image', () => {
  expect(value.screenshot).toBeUndefined();
  expect(value.captureFailed).toBe(false);
});

test('releases a captured image once if the provider unmounts before the form opens', () => {
  const image = { id: 'capture', uri: 'file:///capture.png' };
  act(() => completeShake(image));
  act(() => renderer.unmount());
  expect(jest.mocked(removeFeedbackScreenshot).mock.calls).toEqual([[image]]);
});

test('updates the route policy without re-rendering the capture provider', () => {
  const initial = value;
  const renders = mockUsePreference.mock.calls.length;
  act(() => {
    mockPath = '/plugins/mcp/server';
    mockRouteListeners.forEach((listener) => listener());
  });
  expect(options()).toMatchObject({ route: mockPath, captureScreenshot: false });
  expect(mockUsePreference).toHaveBeenCalledTimes(renders);
  expect(value).toBe(initial);
});

test('retains the selected incident and check summary across diagnosis and feedback, then clears both on exit', async () => {
  await act(async () =>
    actions.openFeedback(
      { feature: 'chat', messageId: 'failed-message' },
      { destination: 'diagnosis' },
    ),
  );
  expect(mockPush).not.toHaveBeenCalled();
  const sheet = jest.mocked(DiagnosisSheet).mock.calls.at(-1)![0];
  expect(sheet.context.messageId).toBe('failed-message');
  expect(value.context?.messageId).toBe('failed-message');
  expect(options().enabled).toBe(false);
  const diagnosis = {
    checkedAt: '2026-11-06T00:00:00Z',
    checks: [{ id: 'endpoint' as const, status: 'pass' as const }],
    aiCompleted: true,
  };
  mockPrepare.mockImplementationOnce(async () => {
    sheet.onClose();
    return true;
  });
  await act(async () =>
    actions.openFeedback({ feature: 'chat', messageId: 'failed-message' }, { diagnosis }),
  );
  mockPath = '/settings/about/feedback/new';
  act(() => renderer.update(tree()));
  expect(value.context?.messageId).toBe('failed-message');
  expect(value.diagnosis).toEqual(diagnosis);
  mockPath = '/home';
  act(() => renderer.update(tree()));
  expect(value.context).toBeUndefined();
  expect(value.diagnosis).toBeUndefined();
});

test('keeps shake capture out of onboarding and the privacy disclosure', () => {
  mockConsentPending = true;
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(false);
  mockConsentPending = false;
  mockPath = '/onboarding/welcome';
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(false);
});

test('observes the persisted shake preference without disabling manual feedback', () => {
  mockShakeEnabled = false;
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(false);
  expect(value.screenshot).toBeUndefined();
  expect(value.captureFailed).toBe(false);
  mockShakeEnabled = true;
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(true);
  mockShakeEnabled = false;
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(false);
});

test('sensitive routes retain text feedback without claiming that capture failed', () => {
  mockPath = '/plugins/mcp/server';
  act(() => renderer.update(tree()));
  expect(options().enabled).toBe(true);
  expect(options().captureScreenshot).toBe(false);
  act(() => completeShake());
  expect(mockPush).toHaveBeenCalledWith('/settings/about/feedback/new');
  expect(value.screenshot).toBeUndefined();
  expect(value.captureFailed).toBe(false);
});

test('freezes context before screenshot capture and removes it when the form is left', () => {
  let source = {
    feature: 'chat' as const,
    executionSource: 'desktop' as const,
    sessionId: 'first-session',
  };
  actions.registerSource(mockPath, () => source);
  const finish = options().onCaptureStarted?.();
  source = { ...source, sessionId: 'next-session' };
  act(() => options().onCaptured(undefined));
  finish?.();
  expect(value.context).toMatchObject({
    entry: 'shake',
    executionSource: 'desktop',
    sessionId: 'first-session',
  });
  expect(options().canStart()).toBe(false);
  mockPath = '/settings/about/feedback/new';
  act(() => renderer.update(tree()));
  expect(value.context?.sessionId).toBe('first-session');
  mockPath = '/home';
  act(() => renderer.update(tree()));
  expect(value.context).toBeUndefined();
});

test('a cancelled capture releases feedback entry without retaining its context', async () => {
  const finish = options().onCaptureStarted?.();
  expect(options().canStart()).toBe(false);
  finish?.();
  expect(options().canStart()).toBe(true);
  await act(async () => actions.openFeedback({ feature: 'chat', messageId: 'chosen-message' }));
  expect(value.context).toMatchObject({ entry: 'error', messageId: 'chosen-message' });
  expect(mockPush).toHaveBeenCalledTimes(1);
  await act(async () => actions.openFeedback({ feature: 'chat', messageId: 'other-message' }));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(value.context?.messageId).toBe('chosen-message');
});

test('route changes cancel a pending error handoff and do not leave a stale draft', async () => {
  let release!: (ready: boolean) => void;
  mockPrepare.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
  );
  let pending!: Promise<void>;
  act(() => {
    pending = actions.openFeedback({ feature: 'chat', sessionId: 'old-session' });
  });
  mockPath = '/settings';
  act(() => renderer.update(tree()));
  await act(async () => {
    release(true);
    await pending;
  });
  expect(mockPush).not.toHaveBeenCalled();
  expect(value.context).toBeUndefined();
  await act(async () => actions.openFeedback({ feature: 'other' }));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(value.context).not.toHaveProperty('sessionId');
});

test('a route change clears screenshot state queued by a lower-priority feedback navigation', async () => {
  const image = { id: 'capture', uri: 'file:///capture.png' };
  await act(async () => {
    startTransition(() => completeShake(image));
    mockPath = '/settings';
    mockRouteListeners.forEach((listener) => listener());
  });
  expect(removeFeedbackScreenshot).toHaveBeenCalledWith(image);
  expect(value.screenshot).toBeUndefined();
  expect(value.context).toBeUndefined();
});

test('the new route can start a handoff in layout after the previous handoff is cancelled', async () => {
  const previous = Promise.withResolvers<boolean>();
  mockPrepare.mockReturnValueOnce(previous.promise);
  const pending = actions.openFeedback({ feature: 'chat', sessionId: 'previous' });
  const signal = mockPrepare.mock.calls[0]![0] as AbortSignal;

  mockPath = '/settings';
  await act(async () => {
    renderer.update(
      tree(() => {
        expect(signal.aborted).toBe(true);
        void actions.openFeedback({ feature: 'other' });
      }),
    );
  });
  previous.resolve(true);
  await pending;
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(value.context?.feature).toBe('other');
});
