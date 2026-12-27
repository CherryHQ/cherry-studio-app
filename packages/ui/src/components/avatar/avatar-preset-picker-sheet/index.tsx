import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import type { CherryIpColorId, CherryIpOutfitId } from '@cherrystudio/cherry-avatar';
import { type ReactNode, useState } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';

import { haptics } from '../../../haptics';
import { useLayoutWidth } from '../../../layout/use-layout-width';
import { cn } from '../../../utils/cn';
import { BottomSheet } from '../../bottom-sheet';
import { Button } from '../../button';
import { Tabs } from '../../tabs';
import { TactilePressable } from '../../tactile-pressable';
import { CherryIpAvatar } from '../cherry-ip-avatar';

const PREVIEW_SIZE = 88;
const CHERRY_IP_PREVIEW_SIZE = Math.round(PREVIEW_SIZE * 0.84);
const GRID_AVATAR_SIZE = 44;
const COLOR_TARGET_SIZE = 44;

export type AvatarPresetOutfitOption = {
  id: CherryIpOutfitId;
  label: string;
  selected: boolean;
};

export type AvatarPresetColorOption = {
  id: CherryIpColorId;
  label: string;
  swatch: string;
  selected: boolean;
};

type AvatarTab = 'presets' | 'emoji';

export type AvatarPresetPickerSheetProps = {
  open: boolean;
  onClose: () => void;
  testID?: string;
  title: string;
  closeLabel: string;
  renderCustomPreview?: (previewSize: number) => ReactNode;
  selectedOutfit: CherryIpOutfitId;
  randomLabel: string;
  presetsLabel: string;
  colorGroupLabel: string;
  cameraLabel: string;
  emojiPicker?: { label: string; content: ReactNode };
  initialTab?: AvatarTab;
  photosLabel: string;
  outfits: readonly AvatarPresetOutfitOption[];
  colors: readonly AvatarPresetColorOption[];
  selectedColor: CherryIpColorId;
  onRandom: () => void;
  onSelectOutfit: (id: CherryIpOutfitId) => void;
  onSelectColor: (id: CherryIpColorId) => void;
  onSelectCamera: () => void;
  onSelectPhotos: () => void;
};

/** Keep one sheet and one keyboard owner when switching avatar sources. */
export function AvatarPresetPickerSheet({
  open,
  onClose,
  testID = 'agent-avatar-picker-sheet',
  title,
  closeLabel,
  renderCustomPreview,
  selectedOutfit,
  randomLabel,
  presetsLabel,
  colorGroupLabel,
  cameraLabel,
  emojiPicker,
  initialTab = 'presets',
  photosLabel,
  outfits,
  colors,
  selectedColor,
  onRandom,
  onSelectOutfit,
  onSelectColor,
  onSelectCamera,
  onSelectPhotos,
}: AvatarPresetPickerSheetProps) {
  const [tab, setTab] = useState<AvatarTab | null>(open ? initialTab : null);
  const { onLayout, width } = useLayoutWidth();
  const wrapColors = width > 0 && width < colors.length * COLOR_TARGET_SIZE;
  if (open && !tab) setTab(initialTab);

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={{ accessibilityLabel: closeLabel }}
      onClose={onClose}
      onClosed={() => setTab(null)}
      open={open}
      presentation="default"
      size="large"
      testID={testID}
      title={title}
    >
      {emojiPicker && tab ? (
        <View className="px-4 pb-3">
          <Tabs<AvatarTab>
            accessibilityLabel={title}
            items={[
              { value: 'presets', label: presetsLabel, testID: 'agent-avatar-presets-tab' },
              { value: 'emoji', label: emojiPicker.label, testID: 'agent-avatar-emoji-tab' },
            ]}
            onValueChange={(next) => {
              Keyboard.dismiss();
              setTab(next);
            }}
            value={tab}
          />
        </View>
      ) : null}
      {tab === 'emoji' && emojiPicker ? (
        emojiPicker.content
      ) : tab ? (
        <ScrollView
          alwaysBounceVertical={false}
          contentContainerClassName="grow justify-center gap-5 px-4 pt-2 pb-4"
          showsVerticalScrollIndicator={false}
        >
          <View className="items-center gap-2">
            <View
              className="items-center justify-center"
              style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
            >
              {renderCustomPreview ? (
                renderCustomPreview(PREVIEW_SIZE)
              ) : (
                <CherryIpAvatar
                  animated={open}
                  color={selectedColor}
                  outfit={selectedOutfit}
                  size={CHERRY_IP_PREVIEW_SIZE}
                  state="idle"
                  testID="agent-avatar-picker-preview"
                />
              )}
            </View>
            <Button
              haptic="selection"
              icon={<RefreshCwIcon className="size-4 text-foreground" />}
              onPress={onRandom}
              shape="pill"
              size="sm"
              testID="cherry-avatar-random"
              variant="secondary"
            >
              {randomLabel}
            </Button>
          </View>

          <View className="flex-row flex-wrap justify-center gap-y-2">
            {outfits.map((outfit) => (
              <TactilePressable
                key={outfit.id}
                accessibilityLabel={outfit.label}
                accessibilityRole="radio"
                accessibilityState={{ selected: outfit.selected }}
                className="w-1/6 min-w-12 items-center"
                contentClassName={cn(
                  'size-12 items-center justify-center',
                  outfit.selected && 'rounded-2xl border-2 border-border-selected bg-secondary',
                )}
                onPress={() => {
                  haptics.selection();
                  onSelectOutfit(outfit.id);
                }}
                testID={`cherry-avatar-outfit-${outfit.id}`}
              >
                <CherryIpAvatar
                  animated={false}
                  color={selectedColor}
                  outfit={outfit.id}
                  size={GRID_AVATAR_SIZE}
                />
              </TactilePressable>
            ))}
          </View>

          <View
            accessibilityLabel={colorGroupLabel}
            accessibilityRole="radiogroup"
            className="-mx-2 flex-row flex-wrap justify-center"
            onLayout={onLayout}
          >
            {colors.map((colorItem) => (
              <TactilePressable
                key={colorItem.id}
                accessibilityLabel={colorItem.label}
                accessibilityRole="radio"
                accessibilityState={{ selected: colorItem.selected }}
                className={cn('items-center', wrapColors ? 'w-1/4' : 'flex-1')}
                contentClassName="size-11 items-center justify-center"
                onPress={() => {
                  haptics.selection();
                  onSelectColor(colorItem.id);
                }}
                testID={`cherry-avatar-color-${colorItem.id}`}
              >
                <View
                  collapsable={false}
                  className={cn(
                    'size-9 items-center justify-center rounded-full',
                    colorItem.selected && 'border-2 border-foreground',
                  )}
                >
                  <View
                    className="size-7 rounded-full"
                    style={{ backgroundColor: colorItem.swatch }}
                  />
                </View>
              </TactilePressable>
            ))}
          </View>

          <View className="flex-row gap-3 border-t border-border-subtle pt-4">
            <View className="flex-1">
              <Button
                icon={<CameraIcon className="size-4 text-foreground" />}
                onPress={onSelectCamera}
                testID="cherry-avatar-camera"
                variant="secondary"
              >
                {cameraLabel}
              </Button>
            </View>
            <View className="flex-1">
              <Button
                icon={<ImageIcon className="size-4 text-foreground" />}
                onPress={onSelectPhotos}
                testID="cherry-avatar-photos"
                variant="secondary"
              >
                {photosLabel}
              </Button>
            </View>
          </View>
        </ScrollView>
      ) : null}
    </BottomSheet>
  );
}
