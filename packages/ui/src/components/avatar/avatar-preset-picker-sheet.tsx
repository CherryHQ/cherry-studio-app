import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type { CherryIpColorId, CherryIpOutfitId } from '@cherrystudio/cherry-avatar';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { BottomSheet } from '../bottom-sheet';
import { Button } from '../button';
import { Input } from '../input';
import { CherryIpAvatar } from './cherry-ip-avatar';

const PREVIEW_SIZE = 88;
const CHERRY_IP_PREVIEW_SIZE = Math.round(PREVIEW_SIZE * 0.84);
const GRID_AVATAR_SIZE = 44;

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
  renderCustomPreview?: (previewSize: number) => ReactNode;
  selectedOutfit: CherryIpOutfitId;
  randomLabel: string;
  presetsLabel: string;
  colorGroupLabel: string;
  cameraLabel: string;
  emojiAccessibilityLabel?: string;
  emojiPlaceholder?: string;
  emojiValue?: string;
  photosLabel: string;
  aiGenerateLabel?: string;
  outfits: readonly AvatarPresetOutfitOption[];
  colors: readonly AvatarPresetColorOption[];
  selectedColor: CherryIpColorId;
  onBlurEmojiInput?: () => void;
  onChangeEmojiText?: (text: string) => void;
  onRandom: () => void;
  onSelectOutfit: (id: CherryIpOutfitId) => void;
  onSelectColor: (id: CherryIpColorId) => void;
  onSelectCamera: () => void;
  onSelectPhotos: () => void;
  onSelectAiGenerate?: () => void;
};

/**
 * Presentation bottom sheet for selecting an animated Cherry IP character,
 * palette swatch, optional native keyboard emoji, or custom camera/photo avatar.
 */
export function AvatarPresetPickerSheet({
  open,
  onClose,
  testID = 'agent-avatar-picker-sheet',
  title,
  renderCustomPreview,
  selectedOutfit,
  randomLabel,
  presetsLabel,
  colorGroupLabel,
  cameraLabel,
  emojiAccessibilityLabel,
  emojiPlaceholder,
  emojiValue,
  photosLabel,
  aiGenerateLabel,
  outfits,
  colors,
  selectedColor,
  onBlurEmojiInput,
  onChangeEmojiText,
  onRandom,
  onSelectOutfit,
  onSelectColor,
  onSelectCamera,
  onSelectPhotos,
  onSelectAiGenerate,
}: AvatarPresetPickerSheetProps) {
  return (
    <BottomSheet
      avoidKeyboard={Boolean(onChangeEmojiText)}
      onClose={onClose}
      open={open}
      size="content"
      testID={testID}
      title={title}
    >
      <View className="gap-5 px-4 pb-2">
        <View className="items-center gap-3">
          {renderCustomPreview ? (
            renderCustomPreview(PREVIEW_SIZE)
          ) : (
            <View className="items-center justify-center p-1.5">
              <CherryIpAvatar
                animated={open}
                color={selectedColor}
                outfit={selectedOutfit}
                size={CHERRY_IP_PREVIEW_SIZE}
                state="idle"
                testID="agent-avatar-picker-preview"
              />
            </View>
          )}
          <Button
            icon={<RefreshCwIcon className="size-4 text-foreground" />}
            onPress={onRandom}
            size="sm"
            testID="cherry-avatar-random"
            variant="secondary"
          >
            <Button.Label>{randomLabel}</Button.Label>
          </Button>
        </View>

        <View className="gap-2.5">
          <Text className="font-medium text-xs text-muted-foreground">{presetsLabel}</Text>
          <View className="flex-row flex-wrap justify-center gap-2">
            {outfits.map((outfit) => (
              <Pressable
                key={outfit.id}
                accessibilityLabel={outfit.label}
                accessibilityRole="button"
                accessibilityState={{ selected: outfit.selected }}
                className={
                  outfit.selected
                    ? 'size-14 items-center justify-center rounded-2xl border-2 border-primary'
                    : 'size-14 items-center justify-center rounded-2xl border border-transparent'
                }
                onPress={() => onSelectOutfit(outfit.id)}
                testID={`cherry-avatar-outfit-${outfit.id}`}
              >
                <CherryIpAvatar
                  animated={false}
                  color={selectedColor}
                  outfit={outfit.id}
                  size={GRID_AVATAR_SIZE}
                />
              </Pressable>
            ))}
          </View>
        </View>

        <View
          accessibilityLabel={colorGroupLabel}
          className="flex-row flex-wrap items-center justify-center gap-3 border-t border-border pt-4"
        >
          {colors.map((colorItem) => (
            <Pressable
              key={colorItem.id}
              accessibilityLabel={colorItem.label}
              accessibilityRole="button"
              accessibilityState={{ selected: colorItem.selected }}
              className={
                colorItem.selected
                  ? 'size-8 items-center justify-center rounded-full border-2 border-foreground p-0.5'
                  : 'size-8 items-center justify-center rounded-full'
              }
              onPress={() => onSelectColor(colorItem.id)}
              testID={`cherry-avatar-color-${colorItem.id}`}
            >
              <View
                className="size-full rounded-full"
                style={{ backgroundColor: colorItem.swatch }}
              />
            </Pressable>
          ))}
        </View>

        <View className="gap-3 border-t border-border pt-4">
          {onChangeEmojiText ? (
            <Input
              accessibilityLabel={emojiAccessibilityLabel ?? emojiPlaceholder ?? title}
              autoCapitalize="none"
              autoCorrect={false}
              onBlur={onBlurEmojiInput}
              onChangeText={onChangeEmojiText}
              placeholder={emojiPlaceholder}
              returnKeyType="done"
              testID="agent-avatar-emoji-input"
              value={emojiValue ?? ''}
            />
          ) : null}
          {onSelectAiGenerate && aiGenerateLabel ? (
            <Button
              icon={<SparklesIcon />}
              onPress={onSelectAiGenerate}
              size="sm"
              testID="cherry-avatar-ai-generate"
              variant="default"
            >
              <Button.Label>{aiGenerateLabel}</Button.Label>
            </Button>
          ) : null}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button
                icon={<CameraIcon className="size-4 text-foreground" />}
                onPress={onSelectCamera}
                size="sm"
                testID="cherry-avatar-camera"
                variant="secondary"
              >
                <Button.Label>{cameraLabel}</Button.Label>
              </Button>
            </View>
            <View className="flex-1">
              <Button
                icon={<ImageIcon className="size-4 text-foreground" />}
                onPress={onSelectPhotos}
                size="sm"
                testID="cherry-avatar-photos"
                variant="secondary"
              >
                <Button.Label>{photosLabel}</Button.Label>
              </Button>
            </View>
          </View>
        </View>
      </View>
    </BottomSheet>
  );
}
