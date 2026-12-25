import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_COLORS,
  CHERRY_IP_OUTFIT_IDS,
  type CherryIpColorId,
  type CherryIpOutfitId,
  parseCherryIpAvatarSpec,
  pickRandomCherryIpOutfit,
} from '@cherrystudio/cherry-avatar';
import {
  type AvatarPresetColorOption,
  type AvatarPresetOutfitOption,
  AvatarPresetPickerSheet,
} from '@cherrystudio/ui/components';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { useCameraAccess } from '@/frontend/hooks/useCameraAccess';
import { useI18n } from '@/frontend/i18n';
import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

import {
  CHERRY_IP_COLOR_LABEL_KEYS,
  CHERRY_IP_OUTFIT_LABEL_KEYS,
} from '../../utils/cherryIpLabels';
import { extractAgentEmoji } from '../../utils/extractAgentEmoji';
import { AgentAvatar } from '../AgentAvatar';

type PickerSource = 'camera' | 'photos';

export type AgentAvatarPickerSheetProps = {
  agentName: string;
  currentAvatar?: string | null;
  currentAvatarUri?: string | null;
  onClose: () => void;
  onImagePickError: (error: unknown) => void;
  onSelectEmoji: (emoji: string) => void;
  onSelectImage: (sourceUri: string) => Promise<void> | void;
  onSelectPreset: (outfit: CherryIpOutfitId, color: CherryIpColorId) => void;
  open: boolean;
};

function pickRandomCherryIpColor(current: CherryIpColorId): CherryIpColorId {
  const pool = CHERRY_IP_COLOR_IDS.filter((id) => id !== current);
  return pool[Math.floor(Math.random() * pool.length)] ?? current;
}

/**
 * BottomSheet picker for Agent avatars: live Cherry IP character preview,
 * 11 minimal-flat shapes, 8 studio color palettes, random roll, native keyboard
 * emoji input, and camera/photo upload.
 */
export function AgentAvatarPickerSheet({
  agentName,
  currentAvatar,
  currentAvatarUri,
  onClose,
  onImagePickError,
  onSelectEmoji,
  onSelectImage,
  onSelectPreset,
  open,
}: AgentAvatarPickerSheetProps) {
  const { t } = useI18n();
  const isSelectingRef = useRef(false);
  const requestCameraAccess = useCameraAccess();

  const parsedSpec = parseCherryIpAvatarSpec(currentAvatar ?? undefined);
  const hasCustomImage = Boolean(currentAvatarUri);
  const currentEmoji =
    !hasCustomImage && currentAvatar && AgentEmojiAvatarSchema.safeParse(currentAvatar).success
      ? currentAvatar
      : undefined;
  const normalizedCurrentEmoji = currentEmoji ?? '';
  const selectedOutfit: CherryIpOutfitId = parsedSpec?.outfit ?? 'mochi';
  const selectedColor: CherryIpColorId = parsedSpec?.color ?? 'cherry';

  const [emojiDraft, setEmojiDraft] = useState(normalizedCurrentEmoji);
  const [syncedEmoji, setSyncedEmoji] = useState(normalizedCurrentEmoji);
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    setSyncedEmoji(normalizedCurrentEmoji);
    setEmojiDraft(normalizedCurrentEmoji);
  } else if (normalizedCurrentEmoji !== syncedEmoji) {
    setSyncedEmoji(normalizedCurrentEmoji);
    setEmojiDraft(normalizedCurrentEmoji);
  }

  const handleChangeEmojiText = useCallback(
    (text: string) => {
      if (text.length < emojiDraft.length && emojiDraft.startsWith(text)) {
        setEmojiDraft('');
        return;
      }

      const nextEmoji = extractAgentEmoji(text, currentEmoji);
      if (nextEmoji) {
        setEmojiDraft(nextEmoji);
        if (nextEmoji !== currentEmoji) {
          onSelectEmoji(nextEmoji);
        }
      }
    },
    [currentEmoji, emojiDraft, onSelectEmoji],
  );

  const handleBlurEmojiInput = useCallback(() => {
    setEmojiDraft(normalizedCurrentEmoji);
  }, [normalizedCurrentEmoji]);

  const dismissEmojiInput = useCallback(() => {
    Keyboard.dismiss();
    setEmojiDraft(normalizedCurrentEmoji);
  }, [normalizedCurrentEmoji]);

  const selectImage = useCallback(
    async (source: PickerSource) => {
      if (isSelectingRef.current) return;

      isSelectingRef.current = true;
      try {
        if (source === 'camera' && !(await requestCameraAccess())) return;

        const commonOptions = {
          allowsEditing: true,
          aspect: [1, 1] as [number, number],
          mediaTypes: ['images'] as ImagePicker.MediaType[],
          quality: 1,
        };
        const result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync(commonOptions)
            : await ImagePicker.launchImageLibraryAsync({
                ...commonOptions,
                selectionLimit: 1,
              });
        const assetUri = result.canceled ? undefined : result.assets[0]?.uri;

        if (assetUri) {
          onClose();
          await onSelectImage(assetUri);
        }
      } catch (error) {
        onImagePickError(error);
      } finally {
        isSelectingRef.current = false;
      }
    },
    [onClose, onImagePickError, onSelectImage, requestCameraAccess],
  );

  const outfits = useMemo<readonly AvatarPresetOutfitOption[]>(
    () =>
      CHERRY_IP_OUTFIT_IDS.map((outfitId) => ({
        id: outfitId,
        label: t(CHERRY_IP_OUTFIT_LABEL_KEYS[outfitId]),
        selected: !hasCustomImage && parsedSpec?.outfit === outfitId,
      })),
    [hasCustomImage, parsedSpec?.outfit, t],
  );

  const colors = useMemo<readonly AvatarPresetColorOption[]>(
    () =>
      CHERRY_IP_COLOR_IDS.map((colorId) => ({
        id: colorId,
        label: t(CHERRY_IP_COLOR_LABEL_KEYS[colorId]),
        selected: !hasCustomImage && !currentEmoji && selectedColor === colorId,
        swatch: CHERRY_IP_COLORS[colorId].swatch,
      })),
    [currentEmoji, hasCustomImage, selectedColor, t],
  );

  const renderCustomPreview =
    hasCustomImage || Boolean(currentEmoji)
      ? (previewSize: number) => (
          <AgentAvatar
            animated={false}
            avatar={currentAvatar}
            name={agentName}
            size={previewSize}
            testID="agent-avatar-picker-preview"
            uri={currentAvatarUri}
            variant="detail"
          />
        )
      : undefined;

  return (
    <AvatarPresetPickerSheet
      cameraLabel={t('chat.media.camera')}
      colorGroupLabel={t('agent.avatar.colorGroup')}
      colors={colors}
      emojiAccessibilityLabel={t('agent.avatar.emojiLabel')}
      emojiPlaceholder={t('agent.avatar.emojiPlaceholder')}
      emojiValue={emojiDraft}
      onBlurEmojiInput={handleBlurEmojiInput}
      onChangeEmojiText={handleChangeEmojiText}
      onClose={onClose}
      onRandom={() => {
        dismissEmojiInput();
        onSelectPreset(
          pickRandomCherryIpOutfit(selectedOutfit),
          pickRandomCherryIpColor(selectedColor),
        );
      }}
      onSelectCamera={() => {
        dismissEmojiInput();
        void selectImage('camera');
      }}
      onSelectColor={(colorId) => {
        dismissEmojiInput();
        onSelectPreset(selectedOutfit, colorId);
      }}
      onSelectOutfit={(outfitId) => {
        dismissEmojiInput();
        onSelectPreset(outfitId, selectedColor);
      }}
      onSelectPhotos={() => {
        dismissEmojiInput();
        void selectImage('photos');
      }}
      open={open}
      outfits={outfits}
      photosLabel={t('chat.media.photos')}
      presetsLabel={t('agent.avatar.presets')}
      randomLabel={t('agent.avatar.random')}
      renderCustomPreview={renderCustomPreview}
      selectedColor={selectedColor}
      selectedOutfit={selectedOutfit}
      testID="agent-avatar-picker-sheet"
      title={t('agent.avatar.pickerTitle')}
    />
  );
}
