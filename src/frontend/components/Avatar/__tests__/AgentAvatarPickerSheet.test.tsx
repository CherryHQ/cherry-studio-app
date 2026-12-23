import { CHERRY_IP_COLOR_IDS, CHERRY_IP_OUTFIT_IDS } from '@cherrystudio/cherry-avatar';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  AgentAvatarPickerSheet,
  type AgentAvatarPickerSheetProps,
} from '../components/AgentAvatarPickerSheet';

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    AvatarPresetPickerSheet: (props: object) =>
      React.createElement('avatar-preset-picker-sheet', props),
  };
});
jest.mock('expo-image-picker', () => ({
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/frontend/hooks/useCameraAccess', () => ({
  useCameraAccess: () => jest.fn(),
}));
jest.mock('../components/AgentAvatar', () => ({
  AgentAvatar: () => null,
}));

type SheetProps = {
  emojiValue?: string;
  onBlurEmojiInput?: () => void;
  onChangeEmojiText?: (text: string) => void;
  onRandom?: () => void;
};

let tree: ReactTestRenderer | undefined;

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});

function renderSheet(overrides: Partial<AgentAvatarPickerSheetProps> = {}) {
  const onSelectEmoji = jest.fn();
  const onSelectPreset = jest.fn();
  const props: AgentAvatarPickerSheetProps = {
    agentName: 'Cherry',
    onClose: jest.fn(),
    onImagePickError: jest.fn(),
    onSelectEmoji,
    onSelectImage: jest.fn(),
    onSelectPreset,
    open: true,
    ...overrides,
  };
  act(() => {
    tree = create(<AgentAvatarPickerSheet {...props} />);
  });
  const getSheetProps = (): SheetProps =>
    tree!.root.findByType('avatar-preset-picker-sheet' as never).props as SheetProps;
  return { getSheetProps, onSelectEmoji, onSelectPreset };
}

test.each(['hello', '你好', '(´・ω・｀)', '(♥_♥)', '✨(≧▽≦)✨'])(
  'rejects plain text and kaomoji when empty: %s',
  (input) => {
    const { getSheetProps, onSelectEmoji } = renderSheet();

    act(() => {
      getSheetProps().onChangeEmojiText?.(input);
    });

    expect(getSheetProps().emojiValue).toBe('');
    expect(onSelectEmoji).not.toHaveBeenCalled();
  },
);

test.each(['🦊abc', '🦊(´・ω・｀)', '🦊(♥_♥)'])(
  'rejects plain text and kaomoji typed around an existing emoji: %s',
  (input) => {
    const { getSheetProps, onSelectEmoji } = renderSheet({ currentAvatar: '🦊' });

    act(() => {
      getSheetProps().onChangeEmojiText?.(input);
    });

    expect(getSheetProps().emojiValue).toBe('🦊');
    expect(onSelectEmoji).not.toHaveBeenCalled();
  },
);

test.each([
  { currentAvatar: undefined, input: '🚀' },
  { currentAvatar: '🦊', input: '🦊🚀' },
  { currentAvatar: '🦊', input: '🚀🦊' },
])('accepts a valid emoji and replaces an existing emoji: $input', ({ currentAvatar, input }) => {
  const { getSheetProps, onSelectEmoji } = renderSheet({ currentAvatar });

  act(() => {
    getSheetProps().onChangeEmojiText?.(input);
  });

  expect(getSheetProps().emojiValue).toBe('🚀');
  expect(onSelectEmoji).toHaveBeenCalledWith('🚀');
});

test('clears draft on full backspace without calling onSelectEmoji and restores on blur', () => {
  const { getSheetProps, onSelectEmoji } = renderSheet({ currentAvatar: '🦊' });

  act(() => {
    getSheetProps().onChangeEmojiText?.('');
  });
  expect(getSheetProps().emojiValue).toBe('');
  expect(onSelectEmoji).not.toHaveBeenCalled();

  act(() => {
    getSheetProps().onChangeEmojiText?.('🦊');
  });
  expect(getSheetProps().emojiValue).toBe('🦊');
  expect(onSelectEmoji).not.toHaveBeenCalled();

  act(() => {
    getSheetProps().onChangeEmojiText?.('');
  });
  expect(getSheetProps().emojiValue).toBe('');

  act(() => {
    getSheetProps().onBlurEmojiInput?.();
  });
  expect(getSheetProps().emojiValue).toBe('🦊');
  expect(onSelectEmoji).not.toHaveBeenCalled();
});

test.each([
  { avatar: '1️⃣', partial: '1\ufe0f' },
  { avatar: '🇨🇳', partial: '🇨' },
  { avatar: '❤️', partial: '\u2764' },
])(
  'clears draft on partial multi-codepoint backspace: $avatar -> $partial',
  ({ avatar, partial }) => {
    const { getSheetProps, onSelectEmoji } = renderSheet({ currentAvatar: avatar });

    act(() => {
      getSheetProps().onChangeEmojiText?.(partial);
    });

    expect(getSheetProps().emojiValue).toBe('');
    expect(onSelectEmoji).not.toHaveBeenCalled();
  },
);

test('randomizes both outfit and color when onRandom is triggered', () => {
  const { getSheetProps, onSelectPreset } = renderSheet({
    currentAvatar: 'cherry-ip:mochi:emerald',
  });

  act(() => {
    getSheetProps().onRandom?.();
  });

  expect(onSelectPreset).toHaveBeenCalledTimes(1);
  const [nextOutfit, nextColor] = onSelectPreset.mock.calls[0] as [string, string];
  expect(CHERRY_IP_OUTFIT_IDS).toContain(nextOutfit);
  expect(nextOutfit).not.toBe('mochi');
  expect(CHERRY_IP_COLOR_IDS).toContain(nextColor);
  expect(nextColor).not.toBe('emerald');
});
