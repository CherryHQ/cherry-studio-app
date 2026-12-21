import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatInputSurface } from '../ChatInputSurface';
import { deriveContextUsage } from '../utils/contextUsage';

let mockEditing = false;
let mockHardwareKeyboard = false;
let mockSubmitOnReturn = false;
let mockDraft = '';
let mockAttachments: { status: 'importing' }[] = [];
const mockStop = jest.fn();
const mockSubmit = jest.fn();
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [mockSubmitOnReturn] }));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const component = (name: string) =>
    function MockComponent({ children, ...props }: any) {
      return React.createElement(name, props, children);
    };
  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Composer: {
      Editor: component('Editor'),
      Send: component('Send'),
      Action: component('Action'),
      EditorLeading: component('Leading'),
      EditorSecondary: component('Secondary'),
      EditorTrailing: component('Trailing'),
    },
  };
});
jest.mock('@/frontend/components/Composer/context/ComposerProvider', () => ({
  useComposerPresentationState: () => ({ isEditing: mockEditing }),
  useComposerPresentationSignals: () => ({
    editingActive: mockEditingSignal,
    keyboardVisible: mockKeyboard,
  }),
}));
jest.mock('@/frontend/components/Composer/components/ComposerField', () => ({
  ComposerField: () => null,
}));
const mockEditingSignal = { get: () => mockEditing };
const mockKeyboard = { get: () => mockEditing && !mockHardwareKeyboard };
jest.mock('@/frontend/components/Composer', () => ({
  ...jest.requireActual('@/frontend/components/Composer/components/ComposerEditor'),
  ComposerSurface: ({ children }: any) => children,
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => selector(mockDraft),
  useComposerStandaloneStop: () =>
    mockDraft.trim().length > 0 || mockAttachments.length > 0 ? mockStop : undefined,
  useComposerState: () => ({ draft: mockDraft, attachments: mockAttachments }),
  useComposerSubmit: () => mockSubmit,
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
  ChatInputPrimaryAction: ({ send, occluded }: any) =>
    jest.requireActual('react').createElement('Dictation', { occluded }, send),
}));

describe('ChatInputSurface', () => {
  let renderer: ReactTestRenderer;
  const usage = deriveContextUsage(100, 20)!;
  const render = (message = 'm') => (
    <ChatInputSurface
      contextUsage={usage}
      contextUsageSessionId="s"
      contextUsageMessageId={message}
      streaming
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
    mockHardwareKeyboard = false;
    mockSubmitOnReturn = false;
    mockDraft = '';
    mockAttachments = [];
    mockDictationState = 'idle';
  });
  afterEach(() => act(() => renderer.unmount()));
  test('keeps one right-side trigger inside secondary actions and preserves its open state while editing changes', () => {
    act(() => {
      renderer = create(render());
    });
    expect(renderer.root.findByType('Editor' as never).props.restingTrailingActionCount).toBe(1);
    expect(hasRingInsideSecondary()).toBe(true);
    expect(ring().props.testID).toBe('chat-context-usage');
    act(() => ring().props.onPress());
    expect(ring().props.open).toBe(true);
    mockEditing = true;
    mockDraft = 'draft';
    act(() => renderer.update(render()));
    expect(hasRingInsideSecondary()).toBe(true);
    expect(ring().props.testID).toBe('chat-context-usage');
    expect(renderer.root.findAllByType('Ring' as never)).toHaveLength(1);
    expect(ring().props.open).toBe(true);
    expect(renderer.root.findByProps({ testID: 'chat-composer-stop' }).props.onPress).toBe(
      mockStop,
    );
    expect(renderer.root.findByProps({ testID: 'chat-composer-send' })).toBeTruthy();
    expect(renderer.root.findAllByType('Dictation' as never)).toHaveLength(1);
    act(() =>
      renderer.root.findByType('Editor' as never).props.field.props.onReturnSubmit('draft'),
    );
    expect(mockSubmit).toHaveBeenCalledWith('draft');
  });
  test.each([true, false])(
    'hardware editing exposes model and effort with submitOnReturn=%s',
    (enabled) => {
      mockEditing = true;
      mockHardwareKeyboard = true;
      mockSubmitOnReturn = enabled;
      act(() => {
        renderer = create(
          <ChatInputSurface streaming={false} secondaryAction="Model" trailingAction="Effort" />,
        );
      });
      const editor = renderer.root.findByType('Editor' as never);
      expect(editor.props.active).toBe(true);
      expect(editor.props.activeSignal.get()).toBe(true);
      expect(editor.findAllByType('Secondary' as never).map((node) => node.children)).toEqual([
        ['Model'],
        ['Effort'],
      ]);
      expect(editor.props.restingTrailingActionCount).toBe(1);
      expect(editor.props.field.props.submitOnReturn).toBe(enabled);
      expect(editor.props.field.props.onReturnSubmit).toBe(mockSubmit);
    },
  );
  test('keeps restored text and a staged attachment compact until the chat keyboard opens', () => {
    mockDraft = 'one\ntwo\nthree';
    mockAttachments = [{ status: 'importing' }];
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
  test('keeps the Stop button outside secondary actions and reserves two resting trailing slots when streaming with draft text and keyboard dismissed', () => {
    mockEditing = false;
    mockDraft = 'Follow-up draft while streaming';
    act(() => {
      renderer = create(render());
    });

    expect(renderer.root.findByType('Editor' as never).props.restingTrailingActionCount).toBe(2);
    const stopButton = renderer.root.findByProps({ testID: 'chat-composer-stop' });
    expect(stopButton.props.onPress).toBe(mockStop);
    const insideSecondary = renderer.root
      .findAllByType('Secondary' as never)
      .some((node) => node.findAllByProps({ testID: 'chat-composer-stop' }).length > 0);
    expect(insideSecondary).toBe(false);
    expect(renderer.root.findByProps({ testID: 'chat-composer-send' })).toBeTruthy();

    mockDraft = '';
    act(() => renderer.update(render()));
    expect(renderer.root.findByType('Editor' as never).props.restingTrailingActionCount).toBe(1);
    expect(renderer.root.findByType('Send' as never).props.testID).toBe('chat-composer-stop');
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
