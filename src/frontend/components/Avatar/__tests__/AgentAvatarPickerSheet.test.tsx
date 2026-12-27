import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_OUTFIT_IDS,
  parseCherryIpAvatarSpec,
} from '@cherrystudio/cherry-avatar';
import type { AvatarPresetPickerSheetProps } from '@cherrystudio/ui/components';
import * as ImagePicker from 'expo-image-picker';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EmojiPicker, type EmojiPickerProps } from '@/frontend/components/EmojiPicker';

import {
  AgentAvatarPickerSheet,
  type AgentAvatarPickerSheetProps,
} from '../components/AgentAvatarPickerSheet';

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    AvatarPresetPickerSheet: (props: AvatarPresetPickerSheetProps) =>
      React.createElement('avatar-preset-picker-sheet', props, props.emojiPicker?.content),
  };
});
jest.mock('@/frontend/components/EmojiPicker', () => ({ EmojiPicker: () => null }));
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

let tree: ReactTestRenderer | undefined;

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});

function renderSheet(overrides: Partial<AgentAvatarPickerSheetProps> = {}) {
  const onSelectAvatar = jest.fn();
  const props: AgentAvatarPickerSheetProps = {
    agentName: 'Cherry',
    onClose: jest.fn(),
    onImagePickError: jest.fn(),
    onSelectAvatar,
    onSelectImage: jest.fn(),
    open: true,
    ...overrides,
  };
  act(() => {
    tree = create(<AgentAvatarPickerSheet {...props} />);
  });
  const getSheetProps = () =>
    tree!.root.findByType('avatar-preset-picker-sheet').props as AvatarPresetPickerSheetProps;
  const getPickerProps = () => tree!.root.findByType(EmojiPicker).props as EmojiPickerProps;
  return { getSheetProps, getPickerProps, onSelectAvatar, props };
}

test.each([
  '',
  'hello',
  '你好',
  '(´・ω・｀)',
  '(♥_♥)',
  '✨(≧▽≦)✨',
  '🦊abc',
  '🦊🚀',
  '🇨',
  '1\ufe0f',
])('never commits an invalid selection from a replacement picker: %s', (input) => {
  const { getPickerProps, onSelectAvatar, props } = renderSheet({ currentAvatar: '🦊' });
  act(() => getPickerProps().onSelect(input));
  expect(getPickerProps().value).toBe('🦊');
  expect(onSelectAvatar).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});

test.each(['🚀', '👩🏽‍💻', '👨‍👩‍👧‍👦', '1️⃣', '🇨🇳'])(
  'commits one complete emoji and closes on selection: %s',
  (input) => {
    const { getPickerProps, getSheetProps, onSelectAvatar, props } = renderSheet({
      currentAvatar: '🦊',
    });
    expect(getSheetProps().initialTab).toBe('emoji');
    expect(getPickerProps().value).toBe('🦊');
    expect(onSelectAvatar).not.toHaveBeenCalled();
    act(() => getPickerProps().onSelect(input));
    expect(onSelectAvatar).toHaveBeenCalledTimes(1);
    expect(onSelectAvatar).toHaveBeenCalledWith(input);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  },
);

test('closes without re-saving the selected emoji', () => {
  const { getPickerProps, onSelectAvatar, props } = renderSheet({ currentAvatar: '🦊' });
  act(() => getPickerProps().onSelect('🦊'));
  expect(onSelectAvatar).not.toHaveBeenCalled();
  expect(props.onClose).toHaveBeenCalledTimes(1);
});

test('prefers a photo over an old emoji while honoring a direct link to the emoji tab', () => {
  const { getPickerProps, getSheetProps, onSelectAvatar, props } = renderSheet({
    currentAvatar: '🦊',
    currentAvatarUri: 'file:///photo.jpg',
  });
  expect(getSheetProps().initialTab).toBe('presets');
  expect(getPickerProps().value).toBeUndefined();
  act(() => tree!.update(<AgentAvatarPickerSheet {...props} initialTab="emoji" />));
  expect(getSheetProps().initialTab).toBe('emoji');
  act(() => getPickerProps().onSelect('🦊'));
  expect(onSelectAvatar).toHaveBeenCalledWith('🦊');
});

test('cancelling the system image picker preserves the avatar and sheet', async () => {
  jest
    .mocked(ImagePicker.launchImageLibraryAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null });
  const { getSheetProps, props } = renderSheet();
  await act(async () => getSheetProps().onSelectPhotos());
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
  expect(props.onSelectImage).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});

test('randomizes both outfit and color when onRandom is triggered', () => {
  const { getSheetProps, onSelectAvatar } = renderSheet({
    currentAvatar: 'cherry-ip:mochi:emerald',
  });

  act(() => {
    getSheetProps().onRandom();
  });

  expect(onSelectAvatar).toHaveBeenCalledTimes(1);
  const spec = parseCherryIpAvatarSpec(onSelectAvatar.mock.calls[0][0]);
  expect(CHERRY_IP_OUTFIT_IDS).toContain(spec?.outfit);
  expect(spec?.outfit).not.toBe('mochi');
  expect(CHERRY_IP_COLOR_IDS).toContain(spec?.color);
  expect(spec?.color).not.toBe('emerald');
});
