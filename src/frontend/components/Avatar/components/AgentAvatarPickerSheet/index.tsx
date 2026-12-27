import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_COLORS,
  CHERRY_IP_OUTFIT_IDS,
  type CherryIpColorId,
  type CherryIpOutfitId,
  parseCherryIpAvatarSpec,
  pickRandomCherryIpOutfit,
  tagCherryIpAvatar,
} from '@cherrystudio/cherry-avatar';
import {
  type AvatarPresetColorOption,
  type AvatarPresetOutfitOption,
  AvatarPresetPickerSheet,
} from '@cherrystudio/ui/components';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useMemo, useRef } from 'react';

import { EmojiPicker } from '@/frontend/components/EmojiPicker';
import { useCameraAccess } from '@/frontend/hooks/useCameraAccess';
import { useI18n } from '@/frontend/i18n';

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
  initialTab?: 'presets' | 'emoji';
  onClose: () => void;
  onImagePickError: (error: unknown) => void;
  onSelectAvatar: (avatar: string) => void;
  onSelectImage: (sourceUri: string) => Promise<void> | void;
  open: boolean;
};

function pickRandomCherryIpColor(current: CherryIpColorId): CherryIpColorId {
  const pool = CHERRY_IP_COLOR_IDS.filter((id) => id !== current);
  return pool[Math.floor(Math.random() * pool.length)] ?? current;
}

/** The form owns the avatar. A selection either updates its draft or enters its save queue. */
export function AgentAvatarPickerSheet({
  agentName,
  currentAvatar,
  currentAvatarUri,
  initialTab,
  onClose,
  onImagePickError,
  onSelectAvatar,
  onSelectImage,
  open,
}: AgentAvatarPickerSheetProps) {
  const { t } = useI18n();
  const isSelectingRef = useRef(false);
  const requestCameraAccess = useCameraAccess();

  const parsedSpec = parseCherryIpAvatarSpec(currentAvatar ?? undefined);
  const hasCustomImage = Boolean(currentAvatarUri);
  const currentEmoji =
    !hasCustomImage && currentAvatar ? extractAgentEmoji(currentAvatar) : undefined;
  const selectedOutfit: CherryIpOutfitId = parsedSpec?.outfit ?? 'mochi';
  const selectedColor: CherryIpColorId = parsedSpec?.color ?? 'cherry';

  function selectPreset(outfit: CherryIpOutfitId, color: CherryIpColorId) {
    const next = tagCherryIpAvatar(outfit, color);
    if (open && (hasCustomImage || next !== currentAvatar)) onSelectAvatar(next);
  }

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
      closeLabel={t('common.close')}
      colorGroupLabel={t('agent.avatar.colorGroup')}
      colors={colors}
      emojiPicker={{
        label: t('agent.avatar.emojiLabel'),
        content: (
          <EmojiPicker
            value={currentEmoji}
            onSelect={(emoji) => {
              if (!open || !extractAgentEmoji(emoji)) return;
              if (emoji !== currentEmoji) onSelectAvatar(emoji);
              onClose();
            }}
          />
        ),
      }}
      initialTab={initialTab ?? (currentEmoji ? 'emoji' : 'presets')}
      onClose={onClose}
      onRandom={() => {
        selectPreset(
          pickRandomCherryIpOutfit(selectedOutfit),
          pickRandomCherryIpColor(selectedColor),
        );
      }}
      onSelectCamera={() => {
        void selectImage('camera');
      }}
      onSelectColor={(colorId) => {
        selectPreset(selectedOutfit, colorId);
      }}
      onSelectOutfit={(outfitId) => {
        selectPreset(outfitId, selectedColor);
      }}
      onSelectPhotos={() => {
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
