import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DictationVoiceOverlay } from '../DictationVoiceOverlay';

let mockDraft = '';
const mockDismissInput = jest.fn();
const mockAmbientPause = jest.fn();
const mockVoiceVisualizerOverlayRender = jest.fn();

jest.mock('@cherrystudio/ui/visual-theme-contract', () => ({
  useVisualThemeAmbientPause: (active?: boolean) => mockAmbientPause(active),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/components/Composer', () => ({
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => selector(mockDraft),
  useComposerPresentationActions: () => ({ dismissInput: mockDismissInput }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    VoiceVisualizer: Object.assign(
      function MockVoiceVisualizer(props: Record<string, unknown>) {
        return React.createElement('VoiceVisualizer', props, props.children as React.ReactNode);
      },
      {
        Backdrop: (props: Record<string, unknown>) =>
          React.createElement('VoiceVisualizerBackdrop', props),
        Overlay: function MockVoiceVisualizerOverlay(props: Record<string, unknown>) {
          mockVoiceVisualizerOverlayRender();
          return React.createElement(
            MockView,
            { ...props, testID: 'chat-voice-overlay' },
            props.status as React.ReactNode,
            props.transcript as React.ReactNode,
          );
        },
        Stage: (props: Record<string, unknown>) =>
          React.createElement('VoiceVisualizerStage', props),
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

test('renders standalone VoiceVisualizer.Overlay, suppresses status until listening, shows transcript, and wires cancel/finish actions', () => {
  const onCancel = jest.fn();
  const onStop = jest.fn();

  act(() => {
    renderer = create(
      <DictationVoiceOverlay level={level} onCancel={onCancel} onStop={onStop} state="starting" />,
    );
  });

  const overlay = renderer!.root.findByProps({ testID: 'chat-voice-overlay' });
  act(() => {
    overlay.props.onShow?.();
    overlay.props.onShow?.();
  });
  expect(mockDismissInput).toHaveBeenCalledTimes(1);
  expect(mockAmbientPause).toHaveBeenCalledWith(true);
  expect(overlay.props.phase).toBe('starting');
  expect(overlay.props.rawLevel).toBe(level);
  expect(overlay.props.cancelLabel).toBe('voice.dictation.cancel');
  expect(overlay.props.finishLabel).toBe('voice.dictation.stop');
  expect(renderer!.root.findAllByType('DictationStatus' as never)).toHaveLength(0);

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

  const listeningOverlay = renderer!.root.findByProps({ testID: 'chat-voice-overlay' });
  act(() => {
    listeningOverlay.props.onFinish();
  });
  expect(onStop).toHaveBeenCalledTimes(1);

  act(() => {
    listeningOverlay.props.onCancel();
  });
  expect(onCancel).toHaveBeenCalledTimes(1);

  act(() => {
    renderer!.update(
      <DictationVoiceOverlay level={level} onCancel={onCancel} onStop={onStop} state="finishing" />,
    );
  });
  expect(renderer!.root.findByType('DictationStatus' as never).props.state).toBe('finishing');
  expect(renderer!.root.findByProps({ testID: 'chat-voice-overlay' }).props.phase).toBe(
    'finishing',
  );
});

test('isolates partial transcript updates from re-rendering VoiceVisualizer.Overlay', () => {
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
    expect(mockVoiceVisualizerOverlayRender).toHaveBeenCalledTimes(1);

    mockDraft = 'First phrase';
    act(() => {
      listeners.forEach((listener) => listener());
    });
    expect(renderer!.root.findByProps({ testID: 'chat-voice-transcript' }).props.children).toBe(
      'First phrase',
    );
    expect(mockVoiceVisualizerOverlayRender).toHaveBeenCalledTimes(1);
  } finally {
    composerMock.useComposerDraftSelector = originalSelector;
  }
});
