import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatInputPrimaryAction } from '../ChatInputPrimaryAction';

let mockDraft = '';
let mockAttachments: unknown[] = [];
let mockDictationState: 'idle' | 'starting' | 'listening' | 'finishing' = 'idle';
let mockCanDictate = true;
let mockIsSubmitting = false;

jest.mock('@cherrystudio/ui/motion', () => ({ duration: { fast: 200 }, easing: {} }));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ color: '#fff' }) }));
jest.mock('react-native-reanimated', () => {
  const { Fragment } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    LayoutAnimationConfig: Fragment,
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: jest.fn() }),
    withTiming: (value: unknown) => value,
  };
});
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: jest.fn() },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    Composer: {
      Action: ({ children, ...props }: { children: ReactNode }) => (
        <Pressable {...props}>{children}</Pressable>
      ),
    },
    Spinner: (props: object) => <Pressable {...props} />,
  };
});
jest.mock('@/frontend/components/Composer', () => ({
  useComposerHasSendableContent: () => mockDraft.trim().length > 0 || mockAttachments.length > 0,
  useComposerIsSubmitting: () => mockIsSubmitting,
  useComposerState: () => ({ draft: mockDraft, attachments: mockAttachments }),
}));

function render(streaming = false, occluded = false) {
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
  const shows = (testID: string) => renderer.root.findAll((node) => node.props.testID === testID);
  return {
    dictation: shows('chat-composer-dictation').length > 0,
    send: shows('send').length > 0,
    transcribing: shows('chat-composer-dictation-transcribing').length > 0,
  };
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

test('suppresses spinner and active glyph animation when occluded behind the voice modal', () => {
  mockIsSubmitting = true;
  mockDictationState = 'finishing';
  expect(render(false, true)).toEqual({ dictation: true, send: false, transcribing: false });
});
