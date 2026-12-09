import { Modal, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DictationVoiceOverlay } from '../DictationVoiceOverlay';

let mockDraft = '';
const mockDismissInput = jest.fn();
const mockAmbientPause = jest.fn();
const mockVoiceVisualizerRender = jest.fn();

jest.mock('@cherrystudio/ui/visual-theme-contract', () => ({
  useVisualThemeAmbientPause: (active?: boolean) => mockAmbientPause(active),
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return function MockCheckIcon(props: object) {
    return <MockView {...props} testID="check-icon" />;
  };
});

jest.mock('@cherrystudio/app-icons/icons/x', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return function MockXIcon(props: object) {
    return <MockView {...props} testID="x-icon" />;
  };
});

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: jest.fn() },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ color: '#ffffff' }),
}));

jest.mock('@/frontend/components/Composer', () => ({
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => selector(mockDraft),
  useComposerPresentationActions: () => ({ dismissInput: mockDismissInput }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const createEl = (name: string) =>
    function MockEl(props: Record<string, unknown>) {
      return React.createElement(name, props, props.children as React.ReactNode);
    };
  return {
    Spinner: createEl('Spinner'),
    VoiceVisualizer: Object.assign(
      function MockVoiceVisualizer(props: Record<string, unknown>) {
        mockVoiceVisualizerRender();
        return React.createElement('VoiceVisualizer', props, props.children as React.ReactNode);
      },
      {
        Backdrop: createEl('VoiceVisualizerBackdrop'),
        Stage: createEl('VoiceVisualizerStage'),
      },
    ),
  };
});

jest.mock('../DictationStatus', () => {
  const React = jest.requireActual('react');
  return {
    DictationStatus: (props: Record<string, unknown>) =>
      React.createElement('DictationStatus', props),
  };
});

const level = { get: () => 0.35, set: jest.fn() } as never;

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockDraft = '';
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('renders standalone VoiceVisualizer overlay, suppresses status until listening, shows transcript, and wires cancel/finish actions', () => {
  const onCancel = jest.fn();
  const onStop = jest.fn();

  act(() => {
    renderer = create(
      <DictationVoiceOverlay level={level} onCancel={onCancel} onStop={onStop} state="starting" />,
    );
  });

  act(() => {
    renderer!.root.findByType(Modal).props.onShow?.();
    renderer!.root.findByType(Modal).props.onShow?.();
  });
  expect(mockDismissInput).toHaveBeenCalledTimes(1);
  expect(mockAmbientPause).toHaveBeenCalledWith(true);
  expect(renderer!.root.findAllByType('VoiceVisualizer' as never)).toHaveLength(1);
  const backdrop = renderer!.root.findByType('VoiceVisualizerBackdrop' as never);
  expect(backdrop.props.testID).toBe('chat-voice-backdrop');
  expect(backdrop.props.host).toBeUndefined();
  const stage = renderer!.root.findByType('VoiceVisualizerStage' as never);
  expect(stage.props.testID).toBe('chat-voice-waveform');
  expect(stage.props.height).toBe(220);
  expect(renderer!.root.findAllByType('DictationStatus' as never)).toHaveLength(0);
  expect(
    renderer!.root.findAllByType(View).some((node) => node.props.testID === 'chat-voice-overlay'),
  ).toBe(true);
  expect(renderer!.root.findByProps({ testID: 'chat-voice-finish' }).props.disabled).toBe(true);

  mockDraft = 'Kyoto coffee route';
  act(() => {
    renderer!.update(
      <DictationVoiceOverlay level={level} onCancel={onCancel} onStop={onStop} state="listening" />,
    );
  });

  expect(renderer!.root.findByType('DictationStatus' as never).props.state).toBe('listening');
  expect(renderer!.root.findByProps({ testID: 'chat-voice-transcript' }).props.children).toBe(
    'Kyoto coffee route',
  );

  act(() => {
    renderer!.root.findByProps({ testID: 'chat-voice-finish' }).props.onPress();
  });
  expect(onStop).toHaveBeenCalledTimes(1);

  act(() => {
    renderer!.root.findByProps({ testID: 'chat-composer-dictation-cancel' }).props.onPress();
  });
  expect(onCancel).toHaveBeenCalledTimes(1);

  act(() => {
    renderer!.update(
      <DictationVoiceOverlay level={level} onCancel={onCancel} onStop={onStop} state="finishing" />,
    );
  });
  expect(renderer!.root.findByType('DictationStatus' as never).props.state).toBe('finishing');
  expect(
    renderer!.root.findAllByProps({ testID: 'chat-voice-transcribing' }).length,
  ).toBeGreaterThan(0);
});

test('isolates partial transcript updates from re-rendering VoiceVisualizer', () => {
  const listeners = new Set<() => void>();
  const composerMock = jest.requireMock('@/frontend/components/Composer') as Record<
    string,
    unknown
  >;
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const originalSelector = composerMock.useComposerDraftSelector;
  function useMockComposerDraftSelector<T>(selector: (draft: string) => T): T {
    return useSyncExternalStore(
      (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      () => selector(mockDraft),
      () => selector(mockDraft),
    );
  }
  composerMock.useComposerDraftSelector = useMockComposerDraftSelector;

  try {
    act(() => {
      renderer = create(
        <DictationVoiceOverlay
          level={level}
          onCancel={jest.fn()}
          onStop={jest.fn()}
          state="listening"
        />,
      );
    });
    expect(mockVoiceVisualizerRender).toHaveBeenCalledTimes(1);

    mockDraft = 'First phrase';
    act(() => {
      listeners.forEach((listener) => listener());
    });
    expect(renderer!.root.findByProps({ testID: 'chat-voice-transcript' }).props.children).toBe(
      'First phrase',
    );
    expect(mockVoiceVisualizerRender).toHaveBeenCalledTimes(1);
  } finally {
    composerMock.useComposerDraftSelector = originalSelector;
  }
});
