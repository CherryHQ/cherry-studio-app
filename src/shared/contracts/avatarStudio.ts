import type {
  AvatarFrameStyle,
  AvatarMotionManifest,
  AvatarMotionPreset,
  AvatarPackWarningCode,
} from '@cherrystudio/avatar-motion/schema';

import type { UniqueModelId } from '@/shared/data/types/model';
import type { AvatarMotionCapability } from '@/shared/utils/avatarMotionSupport';

export const AVATAR_STUDIO_STYLES = ['toy3d', 'pet', 'anime', 'flat', 'pixel'] as const;
export type AvatarStudioStyleId = (typeof AVATAR_STUDIO_STYLES)[number];

export type AvatarStudioCapabilitySnapshot = {
  capability: AvatarMotionCapability;
  modelName: string | null;
  uniqueModelId: UniqueModelId | null;
};

export type AvatarStudioDraft = {
  draftId: string;
  cavatarUri: string;
  posterUri: string;
  baseImageUri: string;
  qaPreviewUri?: string;
  manifest: AvatarMotionManifest;
  warnings: readonly AvatarPackWarningCode[];
};

export type AvatarStudioGenerateBaseInput = {
  prompt: string;
  style: AvatarStudioStyleId;
  agentName?: string;
  agentInstructions?: string;
  referenceImageUri?: string;
  motionPreset?: AvatarMotionPreset;
  frameStyle?: AvatarFrameStyle;
};

export type AvatarStudioUpgradeSheetInput = {
  baseImageUri: string;
  motionPreset: AvatarMotionPreset;
  frameStyle: AvatarFrameStyle;
};

export type AvatarStudioUpdatePresentationInput = {
  cavatarUri: string;
  motionPreset: AvatarMotionPreset;
  frameStyle: AvatarFrameStyle;
};

export interface AvatarStudioModule {
  getCapability(): Promise<AvatarStudioCapabilitySnapshot>;
  generateBase(
    input: AvatarStudioGenerateBaseInput,
    options?: { signal?: AbortSignal },
  ): Promise<AvatarStudioDraft>;
  upgradeStateSheet(
    input: AvatarStudioUpgradeSheetInput,
    options?: { signal?: AbortSignal },
  ): Promise<AvatarStudioDraft>;
  updateDraftPresentation(
    input: AvatarStudioUpdatePresentationInput,
  ): Promise<{ cavatarUri: string; manifest: AvatarMotionManifest }>;
  discardDrafts(uris: readonly string[]): Promise<void>;
}
