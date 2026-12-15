import { duration, easing, spring } from '@cherrystudio/ui/motion';
import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import Animated, { ReduceMotion, useSharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatInputPrimaryAction } from '../ChatInputPrimaryAction';
import { DictationCancelAction } from '../DictationCancelAction';

let mockDraft = '';
let mockAttachments: unknown[] = [];
let mockDictationState: 'idle' | 'starting' | 'listening' | 'finishing' = 'idle';
let mockCanDictate = true;
let mockIsSubmitting = false;

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ color: '#fff' }) }));
jest.mock('react-native-reanimated', () => {
  const { Easing, View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: (props: object) => <View {...props} /> },
    Easing,
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: jest.fn() }),
    withSpring: (value: number, config: object) => ({ value, config }),
    withTiming: (value: number, config: object) => ({ value, config }),
  };
});
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: jest.fn() },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@test/cherry-ui/composer-action', () => ({
  get ComposerAction() {
    return jest.requireMock('@cherrystudio/ui/components').Composer.Action;
  },
}));
jest.mock('@test/cherry-ui/morph-slot', () =>
  jest.requireActual('@test/cherry-ui').forward('MorphSlot'),
);
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    RecordingControl: jest.requireActual('@cherrystudio/ui/components').RecordingControl,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Composer: {
      Action: ({ children, ...props }: { children: ReactNode }) => (
        <Pressable {...props}>{children}</Pressable>
      ),
    },
    MorphSlot: ({ children }: { children: ReactNode }) => children,
    Spinner: (props: object) => <Pressable {...props} />,
  };
});
jest.mock('@/frontend/components/Composer', () => ({
  useComposerHasSendableContent: () => mockDraft.trim().length > 0 || mockAttachments.length > 0,
  useComposerIsSubmitting: () => mockIsSubmitting,
  useComposerState: () => ({ draft: mockDraft, attachments: mockAttachments }),
}));

function mountPrimaryAction(streaming = false, occluded = false) {
  let renderer!: ReactTestRenderer;
  function Probe() {
    const level = useSharedValue(0);
    return (
      <ChatInputPrimaryAction
        canDictate={mockCanDictate}
        dictation={{
          state: mockDictationState,
          level,
          start: jest.fn(),
          stop: jest.fn(),
          cancel: jest.fn(),
        }}
        occluded={occluded}
        send={<Text testID="send">send</Text>}
        streaming={streaming}
      />
    );
  }
  act(() => {
    renderer = create(<Probe />);
  });
  return renderer;
}

function render(streaming = false, occluded = false) {
  const renderer = mountPrimaryAction(streaming, occluded);
  const shows = (testID: string) => renderer.root.findAll((node) => node.props.testID === testID);
  const result = {
    dictation: shows('chat-composer-dictation').length > 0,
    send: shows('send').length > 0,
    transcribing: shows('chat-composer-dictation-transcribing').length > 0,
  };
  act(() => renderer.unmount());
  return result;
}

beforeEach(() => {
  mockDraft = '';
  mockAttachments = [];
  mockDictationState = 'idle';
  mockCanDictate = true;
  mockIsSubmitting = false;
});

test('an empty draft offers voice input in the send slot', () => {
  expect(render()).toMatchObject({ dictation: true, send: false });
});

test('an empty draft keeps send when dictation is not configured or unavailable', () => {
  mockCanDictate = false;
  expect(render()).toMatchObject({ dictation: false, send: true });
});

test('text or an attachment turns the slot into send', () => {
  mockDraft = 'hello';
  expect(render()).toMatchObject({ dictation: false, send: true });
  mockDraft = '  ';
  mockAttachments = [{ id: 'file' }];
  expect(render()).toMatchObject({ dictation: false, send: true });
});

test('dictation keeps the slot while its text fills the draft', () => {
  mockDraft = 'recognized so far';
  mockDictationState = 'listening';
  mockCanDictate = false;
  expect(render()).toMatchObject({ dictation: true, send: false });
});

test('a streaming reply keeps send, which stops it', () => {
  expect(render(true)).toMatchObject({ dictation: false, send: true });
});

test('keeps send in the slot after submission clears the draft and before streaming starts', () => {
  mockDraft = 'hello';
  expect(render()).toMatchObject({ dictation: false, send: true });

  mockIsSubmitting = true;
  mockDraft = '';
  expect(render()).toMatchObject({ dictation: false, send: true });

  mockIsSubmitting = false;
  expect(render(true)).toMatchObject({ dictation: false, send: true });
});

test('transcription keeps the slot and shows progress instead of the finish action', () => {
  mockIsSubmitting = true;
  mockDictationState = 'finishing';
  expect(render()).toEqual({ dictation: true, send: false, transcribing: true });
});

describe('live Reduce Motion during dictation', () => {
  let renderer: ReactTestRenderer;
  const motionEvents: {
    addEventListener(name: 'reduceMotionChanged', change: (enabled: boolean) => void): unknown;
  } = AccessibilityInfo;

  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    jest.spyOn(motionEvents, 'addEventListener');
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  function changeMotion(enabled: boolean) {
    const change = jest
      .mocked(motionEvents.addEventListener)
      .mock.calls.find(([event]) => event === 'reduceMotionChanged')![1];
    act(() => change(enabled));
  }

  test('snaps the listening disc to full size and resumes following the input level', async () => {
    mockDictationState = 'listening';
    await act(async () => {
      renderer = mountPrimaryAction();
    });
    const disc = renderer.root.findByType(Animated.View);
    const scale = () => StyleSheet.flatten(disc.props.style).transform[0].scale;
    const quiet = {
      value: 0.86,
      config: {
        duration: duration.fast / 2,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      },
    };
    expect(scale()).toEqual(quiet);
    changeMotion(true);
    expect(scale()).toBe(1);
    changeMotion(false);
    expect(scale()).toEqual(quiet);
  });

  test('removes and restores both transitions on the mounted cancel action', async () => {
    await act(async () => {
      renderer = create(<DictationCancelAction onCancel={jest.fn()} />);
    });
    const cancel = renderer.root.findByType(Animated.View);
    expect(cancel.props.entering).toBeDefined();
    expect(cancel.props.exiting).toBeDefined();
    changeMotion(true);
    expect(cancel.props.entering).toBeUndefined();
    expect(cancel.props.exiting).toBeUndefined();
    changeMotion(false);
    for (const transition of [cancel.props.entering, cancel.props.exiting]) {
      const { opacity, transform } = transition().animations;
      expect(opacity.config).toEqual({
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      });
      expect(transform[0].scale.config).toEqual({
        ...spring.morph,
        reduceMotion: ReduceMotion.Never,
      });
    }
  });

  test('suppresses spinner and active glyph animation when occluded behind the voice modal', () => {
    mockIsSubmitting = true;
    mockDictationState = 'finishing';
    expect(render(false, true)).toEqual({ dictation: true, send: false, transcribing: false });
  });
});
