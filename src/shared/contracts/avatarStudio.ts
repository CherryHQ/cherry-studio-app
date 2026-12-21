import type {
  AvatarMotionManifest,
  AvatarPackWarningCode,
} from '@cherrystudio/avatar-motion/schema';

import type { UniqueModelId } from '@/shared/data/types/model';
import type { AvatarMotionCapability } from '@/shared/utils/avatarMotionSupport';

export const AVATAR_STUDIO_STYLES = ['toy3d', 'pet', 'anime', 'flat', 'pixel'] as const;
export type AvatarStudioStyleId = (typeof AVATAR_STUDIO_STYLES)[number];

export type AvatarStudioModelOption = {
  uniqueModelId: UniqueModelId;
  name: string;
  capability: Exclude<AvatarMotionCapability, { tier: 'unavailable' }>;
};

export type AvatarStudioCapabilitySnapshot = {
  defaultModelId: UniqueModelId | null;
  models: readonly AvatarStudioModelOption[];
};

export type AvatarStudioDraft = {
  draftId: string;
  cavatarUri: string;
  posterUri: string;
  baseImageUri: string;
  manifest: AvatarMotionManifest;
  warnings: readonly AvatarPackWarningCode[];
};

export type AvatarStudioGenerateBaseInput = {
  prompt: string;
  style: AvatarStudioStyleId;
  uniqueModelId?: UniqueModelId;
  agentName?: string;
  agentInstructions?: string;
  referenceImageUri?: string;
  /** Existing draft base image to iteratively refine while preserving character identity. */
  refineFromUri?: string;
};

export type AvatarStudioUpgradeSheetInput = {
  baseImageUri: string;
  uniqueModelId?: UniqueModelId;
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
  discardDrafts(uris: readonly string[]): Promise<void>;
}
