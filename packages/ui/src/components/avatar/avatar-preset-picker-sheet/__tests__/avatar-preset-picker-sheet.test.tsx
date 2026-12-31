import { BottomSheet } from '@ui/components/bottom-sheet';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AvatarPresetPickerSheet, type AvatarPresetPickerSheetProps } from '..';

jest.mock('@ui/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@ui/components/bottom-sheet', () => ({ BottomSheet: 'BottomSheet' }));
jest.mock('@ui/components/button', () => ({ Button: 'Button' }));
jest.mock('@ui/components/tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));
jest.mock('@ui/components/typography', () => ({ Typography: { Caption: 'Caption' } }));
jest.mock('@ui/components/typography/glyph', () => ({ Glyph: () => null }));
jest.mock('@ui/components/avatar/cherry-ip-avatar', () => ({ CherryIpAvatar: 'CherryIpAvatar' }));

it('opens on animated presets, returns from emoji and resets the view on dismissal', () => {
  const props: AvatarPresetPickerSheetProps = {
    cameraLabel: 'Camera',
    closeLabel: 'Close',
    colorGroupLabel: 'Colors',
    colors: [],
    emojiPicker: { backLabel: 'Back', label: 'Emoji', content: <Text testID="grid">🙂</Text> },
    onClose: jest.fn(),
    onRandom: jest.fn(),
    onSelectCamera: jest.fn(),
    onSelectColor: jest.fn(),
    onSelectOutfit: jest.fn(),
    onSelectPhotos: jest.fn(),
    open: true,
    outfits: [{ id: 'sprout', label: 'Sprout', selected: true }],
    photosLabel: 'Photos',
    presetsLabel: 'Characters',
    randomLabel: 'Random',
    selectedColor: 'emerald',
    selectedOutfit: 'sprout',
    title: 'Choose avatar',
  };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<AvatarPresetPickerSheet {...props} />);
  });
  const sheet = () => tree.root.findByType(BottomSheet).props;
  const get = (testID: string) => tree.root.findByProps({ testID });
  const openEmoji = () => act(() => get('cherry-avatar-emoji').props.onPress());

  expect(get('agent-avatar-picker-preview').props.animated).toBe(true);
  expect(tree.root.findAllByProps({ testID: 'grid' })).toHaveLength(0);
  openEmoji();
  expect(sheet().title).toBe('Emoji');
  expect(get('grid')).toBeDefined();
  act(() => sheet().backAction.onPress());
  expect(sheet().title).toBe('Choose avatar');
  expect(sheet().backAction).toBeUndefined();
  expect(props.onClose).not.toHaveBeenCalled();
  expect(props.onSelectOutfit).not.toHaveBeenCalled();

  openEmoji();
  act(() => tree.update(<AvatarPresetPickerSheet {...props} open={false} />));
  act(() => sheet().onClosed());
  expect(tree.root.findAllByProps({ testID: 'grid' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ testID: 'agent-avatar-picker-preview' })).toHaveLength(0);
  act(() => tree.update(<AvatarPresetPickerSheet {...props} />));
  expect(get('cherry-avatar-outfit-sprout').props.accessibilityState.selected).toBe(true);
  expect(tree.root.findAllByProps({ testID: 'grid' })).toHaveLength(0);

  act(() => tree.update(<AvatarPresetPickerSheet {...props} emojiPicker={undefined} />));
  expect(tree.root.findAllByProps({ testID: 'cherry-avatar-emoji' })).toHaveLength(0);
  act(() => get('cherry-avatar-photos').props.onPress());
  expect(props.onSelectPhotos).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});
