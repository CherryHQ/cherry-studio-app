import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RealtimeVoiceCall } from '@/shared/contracts/voice';

import { RealtimeVoiceFeedback } from '../RealtimeVoiceFeedback';
import { RealtimeVoiceLiveMessages, RealtimeVoiceTranscript } from '../RealtimeVoiceLiveMessages';

const mockWithSpring = jest.fn((value: number) => value);
const mockToast = jest.fn();
const mockListeners = new Set<() => void>();
let mockReducedMotion = false;
let mockCall: RealtimeVoiceCall | null;
const mockRealtime = {
  getCall: () => mockCall,
  subscribe(listener: () => void) {
    mockListeners.add(listener);
    return () => {
      mockListeners.delete(listener);
    };
  },
};

jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({ realtime: mockRealtime }) }));
jest.mock('@cherrystudio/ui/components', () => ({
  Button: jest.requireActual('react-native').Pressable,
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    Easing: jest.requireActual('react-native').Easing,
    default: { View: jest.requireActual('react-native').View },
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (value: number) =>
      useState(() => ({
        get: () => value,
        set: (next: number) => {
          value = next;
        },
      }))[0],
    withSpring: (value: number) => mockWithSpring(value),
  };
});

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  jest.clearAllMocks();
  mockReducedMotion = false;
  mockCall = {
    sessionId: 'session',
    id: 'voice-call',
    phase: 'speaking',
    startedAt: 0,
    route: 'speaker',
    muted: false,
    transcript: [],
    work: null,
  };
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function update(patch: Partial<RealtimeVoiceCall>) {
  act(() => {
    mockCall = { ...mockCall!, ...patch };
    for (const listener of mockListeners) listener();
  });
}

function textShown(content: string) {
  return renderer!.root.findAll((node) => node.props?.children === content).length > 0;
}

test.each([false, true])(
  'streams and settles one keyed bubble with reduced motion %s',
  (reducedMotion) => {
    mockReducedMotion = reducedMotion;
    const callId = `voice-call-${reducedMotion}`;
    update({ id: callId });
    act(() => {
      renderer = create(<RealtimeVoiceLiveMessages messages={[]} sessionId="session" />);
    });
    const draft = { id: 'draft', role: 'assistant' as const, text: 'Partial' };
    update({ transcript: [{ ...draft, isDraft: true }] });
    expect(textShown('Partial')).toBe(true);
    update({ transcript: [{ ...draft, text: 'Complete', isDraft: false }] });
    expect(textShown('Complete')).toBe(true);
    expect(mockWithSpring).toHaveBeenCalledTimes(reducedMotion ? 0 : 1);
    update({ phase: 'closed', transcriptMessageId: callId });
    expect(textShown('Complete')).toBe(true);

    act(() =>
      renderer!.update(
        <RealtimeVoiceLiveMessages
          messages={[{ id: callId, data: {}, role: 'user', status: 'success' }]}
          sessionId="session"
        />,
      ),
    );
    expect(renderer?.toJSON()).toBeNull();

    act(() => {
      renderer?.unmount();
      renderer = create(<RealtimeVoiceLiveMessages messages={[]} sessionId="session" />);
    });
    expect(renderer?.toJSON()).toBeNull();
  },
);

test('keeps failed text available and reports the save error once', () => {
  act(() => {
    renderer = create(
      <>
        <RealtimeVoiceLiveMessages messages={[]} sessionId="session" />
        <RealtimeVoiceFeedback />
      </>,
    );
  });
  update({
    phase: 'closed',
    persistFailed: true,
    transcript: [{ id: 'user', role: 'user', text: 'Recoverable text', isDraft: false }],
  });
  expect(textShown('Recoverable text')).toBe(true);
  expect(mockToast).toHaveBeenCalledWith({
    label: 'voice.realtime.persistFailed',
    variant: 'danger',
  });
  update({ muted: true });
  expect(mockToast).toHaveBeenCalledTimes(1);
});

test('the saved transcript only discloses its contents on request', () => {
  act(() => {
    renderer = create(
      <RealtimeVoiceTranscript turns={[{ id: 'u', role: 'user', text: 'Saved words' }]} />,
    );
  });
  expect(textShown('Saved words')).toBe(false);
  const toggle = renderer!.root.findAll(
    (node) => node.props.accessibilityState?.expanded === false,
  )[0]!;
  act(() => toggle.props.onPress());
  expect(textShown('Saved words')).toBe(true);
});
