import type { ComposerSendProps } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatInputSurface } from '../ChatInputSurface';
import { deriveContextUsage } from '../utils/contextUsage';

let mockEditing = false;
let mockStreaming = true;
const mockSubmit = jest.fn();
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [false] }));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const component = (name: string) =>
    function MockComponent({ children, ...props }: any) {
      return React.createElement(name, props, children);
    };
  return {
    Composer: {
      Editor: component('Editor'),
      Send: ({ renderPrimary, ...props }: ComposerSendProps) => {
        const primary = React.createElement('Send', props);
        return renderPrimary ? renderPrimary(primary) : primary;
      },
      EditorLeading: component('Leading'),
      EditorSecondary: component('Secondary'),
      EditorTrailing: component('Trailing'),
    },
  };
});
jest.mock('@/frontend/components/Composer/context/ComposerProvider', () => ({
  useComposerPresentationState: () => ({ isEditing: mockEditing }),
  useComposerPresentationSignals: () => ({ keyboardVisible: mockKeyboard }),
}));
jest.mock('@/frontend/components/Composer/components/ComposerField', () => ({
  ComposerField: () => null,
}));
const mockKeyboard = { get: () => mockEditing };
jest.mock('@/frontend/components/Composer', () => ({
  ...jest.requireActual('@/frontend/components/Composer/components/ComposerEditor'),
  ComposerSurface: ({ children }: any) => children,
  useComposerSurface: () => ({ streaming: mockStreaming, submit: mockSubmit }),
}));
jest.mock('../components/ContextUsageRing', () => {
  const React = jest.requireActual('react');
  return {
    ContextUsageRing: function MockRing(props: object) {
      const [open, setOpen] = React.useState(false);
      return React.createElement('Ring', { ...props, open, onPress: () => setOpen(true) });
    },
  };
});
let mockDictationState: 'idle' | 'starting' | 'listening' | 'finishing' = 'idle';
const mockDictationLevel = { get: () => 0.4, set: jest.fn() };
jest.mock('../../../voice/DictationVoiceOverlay', () => {
  const React = jest.requireActual('react');
  return {
    DictationVoiceOverlay: (props: object) => React.createElement('VoiceOverlay', props),
  };
});
jest.mock('../../../voice/useDictation', () => ({
  useDictation: () => ({ state: mockDictationState, level: mockDictationLevel }),
}));
jest.mock('../../../voice/useDictationAvailability', () => ({
  useDictationAvailability: () => true,
}));
jest.mock('../../../voice/ChatInputPrimaryAction', () => ({
  ChatInputPrimaryAction: ({ send, occluded, streaming }: any) =>
    jest.requireActual('react').createElement('Dictation', { occluded, streaming }, send),
}));

describe('ChatInputSurface', () => {
  let renderer: ReactTestRenderer;
  const usage = deriveContextUsage(100, 20)!;
  const render = (message = 'm') => (
    <ChatInputSurface
      contextUsage={usage}
      contextUsageSessionId="s"
      contextUsageMessageId={message}
      dictation
    />
  );
  const ring = () => renderer.root.findByType('Ring' as never);
  const hasRingInsideSecondary = () =>
    renderer.root
      .findAllByType('Secondary' as never)
      .some((node) => node.findAllByType('Ring' as never).length === 1);
  beforeEach(() => {
    mockEditing = false;
    mockStreaming = true;
    mockDictationState = 'idle';
  });
  afterEach(() => act(() => renderer.unmount()));
  test('keeps one right-side trigger inside secondary actions and preserves its open state while editing changes', () => {
    act(() => {
      renderer = create(render());
    });
    expect(hasRingInsideSecondary()).toBe(true);
    expect(ring().props.testID).toBe('chat-context-usage');
    act(() => ring().props.onPress());
    expect(ring().props.open).toBe(true);
    mockEditing = true;
    act(() => renderer.update(render()));
    expect(hasRingInsideSecondary()).toBe(true);
    expect(ring().props.testID).toBe('chat-context-usage');
    expect(renderer.root.findAllByType('Ring' as never)).toHaveLength(1);
    expect(ring().props.open).toBe(true);
    expect(renderer.root.findAllByType('Dictation' as never)).toHaveLength(1);
    act(() =>
      renderer.root.findByType('Editor' as never).props.field.props.onReturnSubmit('draft'),
    );
    expect(mockSubmit).toHaveBeenCalledWith('draft');
  });
  test('keeps the field compact until the chat keyboard opens', () => {
    const frame = () => renderer.root.findByType('Editor' as never).props;
    act(() => {
      renderer = create(render());
    });
    expect(frame().active).toBe(false);
    expect(frame().activeSignal.get()).toBe(false);
    mockEditing = true;
    act(() => renderer.update(render()));
    expect(frame().active).toBe(true);
    mockEditing = false;
    act(() => renderer.update(render()));
    expect(frame().active).toBe(false);
    expect(frame().activeSignal.get()).toBe(false);
  });
  test('keeps both action identities outside secondary tools and passes the stream state to voice and context controls', () => {
    act(() => {
      renderer = create(render());
    });
    const send = renderer.root.findByType('Send' as never);
    expect(send.props).toMatchObject({
      testID: 'chat-composer-send',
      stopTestID: 'chat-composer-stop',
    });
    expect(
      renderer.root
        .findAllByType('Secondary' as never)
        .some((node) => node.findAllByType('Send' as never).length > 0),
    ).toBe(false);
    expect(ring().props.compactDisabled).toBe(true);
    expect(renderer.root.findByType('Dictation' as never).props.streaming).toBe(true);
    mockStreaming = false;
    act(() => renderer.update(render()));
    expect(ring().props.compactDisabled).toBe(false);
    expect(renderer.root.findByType('Dictation' as never).props.streaming).toBe(false);
  });

  test('closes the old measurement when its owner changes, including returning to the old owner', () => {
    act(() => {
      renderer = create(render());
    });
    act(() => ring().props.onPress());
    act(() => renderer.update(render('other')));
    act(() => renderer.update(render()));
    expect(ring().props.open).toBe(false);
    act(() => ring().props.onPress());
    expect(ring().props.open).toBe(true);
    act(() => renderer.update(render('other')));
    expect(ring().props.open).toBe(false);
  });

  test('mounts DictationVoiceOverlay only while dictation is active and keeps editor mounted across transitions', () => {
    act(() => {
      renderer = create(render());
    });
    expect(renderer.root.findAllByType('VoiceOverlay' as never)).toHaveLength(0);
    expect(renderer.root.findByType('Dictation' as never).props.occluded).toBe(false);
    act(() => ring().props.onPress());
    expect(ring().props.open).toBe(true);

    mockDictationState = 'starting';
    act(() => renderer.update(render()));
    expect(renderer.root.findAllByType('VoiceOverlay' as never)).toHaveLength(1);
    expect(renderer.root.findByType('Dictation' as never).props.occluded).toBe(true);
    expect(ring().props.open).toBe(true);

    mockDictationState = 'listening';
    act(() => renderer.update(render()));
    const overlays = renderer.root.findAllByType('VoiceOverlay' as never);
    expect(overlays).toHaveLength(1);
    expect(overlays[0].props.state).toBe('listening');
    expect(overlays[0].props.level).toBe(mockDictationLevel);
    expect(ring().props.open).toBe(true);

    mockDictationState = 'finishing';
    act(() => renderer.update(render()));
    expect(ring().props.open).toBe(true);

    mockDictationState = 'idle';
    act(() => renderer.update(render()));
    expect(renderer.root.findAllByType('VoiceOverlay' as never)).toHaveLength(0);
    expect(ring().props.open).toBe(true);
  });
});
