import type { AvatarFrameStyle } from '@cherrystudio/avatar-motion/schema';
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
import { useTranslation } from 'react-i18next';

import { AvatarStudioSheet, type AvatarStudioSelection } from '@/frontend/components/AvatarStudio';
import { useCameraAccess } from '@/frontend/hooks/useCameraAccess';

import { CHERRY_IP_COLOR_LABEL_KEYS, CHERRY_IP_OUTFIT_LABEL_KEYS } from '../utils/cherryIpLabels';
import { AgentAvatar } from './AgentAvatar';

type PickerSource = 'camera' | 'photos';

export type AgentAvatarPickerSheetProps = {
  agentName: string;
  agentInstructions?: string;
  currentAvatar?: string | null;
  currentAvatarUri?: string | null;
  currentAvatarMotionUri?: string | null;
  currentAvatarMotionFrame?: AvatarFrameStyle | null;
  onClose: () => void;
  onImagePickError: (error: unknown) => void;
  onSelectImage: (sourceUri: string) => Promise<void> | void;
  onSelectMotionAvatar?: (selection: AvatarStudioSelection) => Promise<void> | void;
  onSelectPreset: (outfit: CherryIpOutfitId, color: CherryIpColorId) => void;
  open: boolean;
};

/**
 * BottomSheet picker for Agent avatars: live Cherry IP character preview,
 * 11 minimal-flat shapes, 8 studio color palettes, random roll, AI Avatar Studio,
 * and camera/photo upload.
 */
export function AgentAvatarPickerSheet({
  agentName,
  agentInstructions,
  currentAvatar,
  currentAvatarUri,
  currentAvatarMotionUri,
  currentAvatarMotionFrame,
  onClose,
  onImagePickError,
  onSelectImage,
  onSelectMotionAvatar,
  onSelectPreset,
  open,
}: AgentAvatarPickerSheetProps) {
  const { t } = useTranslation();
  const isSelectingRef = useRef(false);
  const requestCameraAccess = useCameraAccess();
  const [isStudioOpen, setIsStudioOpen] = useState(false);

  const parsedSpec = parseCherryIpAvatarSpec(currentAvatar ?? undefined);
  const hasCustomArtwork = Boolean(currentAvatarMotionUri || currentAvatarUri);
  const selectedOutfit: CherryIpOutfitId = parsedSpec?.outfit ?? 'mochi';
  const selectedColor: CherryIpColorId = parsedSpec?.color ?? 'cherry';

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
        selected: !hasCustomArtwork && parsedSpec?.outfit === outfitId,
      })),
    [hasCustomArtwork, parsedSpec?.outfit, t],
  );

  const colors = useMemo<readonly AvatarPresetColorOption[]>(
    () =>
      CHERRY_IP_COLOR_IDS.map((colorId) => ({
        id: colorId,
        label: t(CHERRY_IP_COLOR_LABEL_KEYS[colorId]),
        selected: !hasCustomArtwork && selectedColor === colorId,
        swatch: CHERRY_IP_COLORS[colorId].swatch,
      })),
    [hasCustomArtwork, selectedColor, t],
  );

  const renderCustomPreview = hasCustomArtwork
    ? (previewSize: number) => (
        <AgentAvatar
          animated={Boolean(currentAvatarMotionUri && open)}
          avatar={currentAvatar}
          motionFrame={currentAvatarMotionFrame}
          motionUri={currentAvatarMotionUri}
          name={agentName}
          size={previewSize}
          testID="agent-avatar-picker-preview"
          uri={currentAvatarUri}
          variant="detail"
        />
      )
    : undefined;

  const handleOpenStudio = useCallback(() => {
    onClose();
    setIsStudioOpen(true);
  }, [onClose]);

  return (
    <>
      <AvatarPresetPickerSheet
        aiGenerateLabel={onSelectMotionAvatar ? t('avatarStudio.pickerEntry') : undefined}
        cameraLabel={t('chat.media.camera')}
        colorGroupLabel={t('agent.avatar.colorGroup')}
        colors={colors}
        onClose={onClose}
        onRandom={() => onSelectPreset(pickRandomCherryIpOutfit(selectedOutfit), selectedColor)}
        onSelectAiGenerate={onSelectMotionAvatar ? handleOpenStudio : undefined}
        onSelectCamera={() => void selectImage('camera')}
        onSelectColor={(colorId) => onSelectPreset(selectedOutfit, colorId)}
        onSelectOutfit={(outfitId) => onSelectPreset(outfitId, selectedColor)}
        onSelectPhotos={() => void selectImage('photos')}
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
      {isStudioOpen && onSelectMotionAvatar ? (
        <AvatarStudioSheet
          agentInstructions={agentInstructions}
          agentName={agentName}
          onApply={onSelectMotionAvatar}
          onClose={() => setIsStudioOpen(false)}
          open={isStudioOpen}
        />
      ) : null}
    </>
  );
}
