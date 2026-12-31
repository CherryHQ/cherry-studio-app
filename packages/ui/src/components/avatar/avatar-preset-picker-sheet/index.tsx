import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import FaceSlightlySmilingIcon from '@cherrystudio/app-icons/icons/face-slightly-smiling';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import type { CherryIpColorId, CherryIpOutfitId } from '@cherrystudio/cherry-avatar';
import { BottomSheet } from '@ui/components/bottom-sheet';
import { Button } from '@ui/components/button';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph, type GlyphProps } from '@ui/components/typography/glyph';
import { haptics } from '@ui/haptics';
import { useLayoutWidth } from '@ui/layout/use-layout-width';
import { cn } from '@ui/utils/cn';
import { type ReactNode, useState } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';

import { CherryIpAvatar } from '../cherry-ip-avatar';

const PREVIEW_SIZE = 128;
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
  emojiPicker?: { label: string; backLabel: string; content: ReactNode };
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

function AvatarSourceAction({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: GlyphProps['icon'];
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="min-w-0 flex-1"
      contentClassName="min-h-11 items-center justify-center gap-1"
      onPress={onPress}
      testID={testID}
    >
      <Glyph icon={icon} size="control" tone="muted" />
      <Typography.Caption align="center" numberOfLines={2}>
        {label}
      </Typography.Caption>
    </TactilePressable>
  );
}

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
  const [page, setPage] = useState<'presets' | 'emoji' | null>(open ? 'presets' : null);
  const activePicker = page === 'emoji' ? emojiPicker : undefined;
  const { onLayout, width } = useLayoutWidth();
  const wrapColors = width > 0 && width < colors.length * COLOR_TARGET_SIZE;

  // Keep the outgoing content through dismissal, then release the grid until the next open.
  if (open && !page) setPage('presets');

  function showPresets() {
    Keyboard.dismiss();
    setPage('presets');
  }

  return (
    <BottomSheet
      avoidKeyboard
      backAction={
        activePicker
          ? { accessibilityLabel: activePicker.backLabel, onPress: showPresets }
          : undefined
      }
      closeAction={{ accessibilityLabel: closeLabel }}
      onBack={activePicker ? showPresets : undefined}
      onClose={onClose}
      onClosed={() => setPage(null)}
      open={open}
      presentation="default"
      size="large"
      testID={testID}
      title={activePicker?.label ?? title}
      titleAlign="center"
    >
      {activePicker ? (
        activePicker.content
      ) : page ? (
        <ScrollView
          alwaysBounceVertical={false}
          contentContainerClassName="grow justify-center gap-6 px-4 pt-2 pb-4"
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

          <View
            accessibilityLabel={presetsLabel}
            accessibilityRole="radiogroup"
            className="flex-row flex-wrap justify-center gap-y-2"
          >
            {outfits.map((outfit) => (
              <TactilePressable
                key={outfit.id}
                accessibilityLabel={outfit.label}
                accessibilityRole="radio"
                accessibilityState={{ selected: outfit.selected }}
                className="w-[16%] min-w-12 items-center"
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

          <View className="flex-row border-t border-border-subtle pt-4">
            {emojiPicker ? (
              <AvatarSourceAction
                icon={FaceSlightlySmilingIcon}
                label={emojiPicker.label}
                onPress={() => setPage('emoji')}
                testID="cherry-avatar-emoji"
              />
            ) : null}
            <AvatarSourceAction
              icon={CameraIcon}
              label={cameraLabel}
              onPress={onSelectCamera}
              testID="cherry-avatar-camera"
            />
            <AvatarSourceAction
              icon={ImageIcon}
              label={photosLabel}
              onPress={onSelectPhotos}
              testID="cherry-avatar-photos"
            />
          </View>
        </ScrollView>
      ) : null}
    </BottomSheet>
  );
}
