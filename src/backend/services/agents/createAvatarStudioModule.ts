import { packAvatarMotion } from '@cherrystudio/avatar-motion/packer';
import {
  decodeAvatarArchive,
  encodeAvatarArchive,
  type AvatarFrameStyle,
  type AvatarMotionPreset,
} from '@cherrystudio/avatar-motion/schema';
import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';
import { fromByteArray, toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { PreferenceService } from '@/backend/data/PreferenceService';
import type { ModelService } from '@/backend/data/services/ModelService';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import type {
  AvatarStudioCapabilitySnapshot,
  AvatarStudioDraft,
  AvatarStudioModule,
  AvatarStudioStyleId,
} from '@/shared/contracts/avatarStudio';
import {
  isUniqueModelId,
  ModelSchema,
  type Model,
  type UniqueModelId,
} from '@/shared/data/types/model';
import { resolveAvatarMotionModelSupport } from '@/shared/utils/avatarMotionSupport';
import { createPaintingGenerationStrategy } from '@/shared/utils/paintingGenerationStrategy';

const DRAFTS_DIRECTORY = 'avatar-studio-drafts';

const STYLE_PROMPTS: Record<AvatarStudioStyleId, string> = {
  toy3d:
    'designer vinyl 3D collectible figure, soft matte studio lighting, clean silhouette, adorable proportions',
  pet: 'charming stylized plush/illustrated mascot character, warm expressive eyes, soft clean shading',
  anime:
    'crisp modern anime bust illustration, clean lineart, vibrant clear face expression, soft cel shading',
  flat: 'refined modern vector-style flat character illustration, bold geometric silhouette, clean contrast',
  pixel:
    'crisp high-craft 32-bit pixel art character sprite, bold readable silhouette, clean edges',
};

function draftDirectory(): Directory {
  const dir = new Directory(Paths.cache, DRAFTS_DIRECTORY);
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function writeDraftFile(filename: string, bytes: Uint8Array): string {
  const file = new File(draftDirectory(), filename);
  file.writeSync(bytes);
  return file.uri;
}

function buildBasePrompt(input: {
  prompt: string;
  style: AvatarStudioStyleId;
  agentName?: string;
  agentInstructions?: string;
}): string {
  const userSubject = input.prompt.trim();
  const personaHint =
    !userSubject && (input.agentName || input.agentInstructions)
      ? `A friendly AI companion mascot inspired by "${input.agentName ?? 'Assistant'}" (${(input.agentInstructions ?? '').slice(0, 180)}).`
      : '';
  const subject = userSubject || personaHint || 'A cute friendly cherry-themed studio mascot';
  return [
    subject,
    `Art direction: ${STYLE_PROMPTS[input.style]}.`,
    'Composition: single centered front-facing bust or compact full-body character with ~12% empty margin on all four sides, readable at 64x64 mobile avatar size in both light and dark UI.',
    'Background: completely transparent background (alpha 0), no ground shadow, no border frame, no text, no watermark, no props floating at the edges.',
  ].join(' ');
}

function buildStateSheetPrompt(): string {
  return [
    'Using the attached character as the exact reference (identical identity, colors, art style, lighting, framing, and scale), draw a 2x2 expression sheet on a completely transparent background.',
    'Place 4 equal-sized poses inside 4 invisible evenly spaced quadrants with generous padding, NO grid lines, NO borders, NO labels, NO text, and NO shadows:',
    'Top-left: calm friendly neutral idle expression facing front.',
    'Top-right: joyful happy smile with both eyes gently closed (suitable for blink and celebration).',
    'Bottom-left: curious thoughtful thinking expression with slight head tilt.',
    'Bottom-right: energetic lively speaking expression with open smile.',
    'Keep the character size and bottom alignment identical across all four quadrants.',
  ].join(' ');
}

function buildImageParams(
  model: Model,
  mode: ImageGenerationMode,
  explicitPngRequired: boolean,
): ParamValues {
  const strategy = createPaintingGenerationStrategy(model);
  const supports = strategy.resolveParameters(mode === 'edit' ? 1 : 0, mode)?.definition.supports;
  const params: ParamValues = {};

  if (supports?.aspectRatio?.type === 'enum' && supports.aspectRatio.options.includes('1:1')) {
    params.aspectRatio = '1:1';
  }
  if (
    supports?.background?.type === 'enum' &&
    supports.background.options.includes('transparent')
  ) {
    params.background = 'transparent';
  }
  if (supports?.outputFormat?.type === 'enum' && supports.outputFormat.options.includes('png')) {
    if (explicitPngRequired || supports.outputFormat.default !== 'png') {
      params.outputFormat = 'png';
    }
  }
  return params;
}

async function readImageDataUrl(uri: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const file = new File(uri);
  if (!file.exists) {
    throw new Error('Reference image is unavailable.');
  }
  const bytes = await file.bytes();
  signal?.throwIfAborted();
  const lower = uri.toLowerCase();
  const mediaType = lower.endsWith('.webp')
    ? 'image/webp'
    : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png';
  return `data:${mediaType};base64,${fromByteArray(bytes)}`;
}

export function createAvatarStudioModule(dependencies: {
  ai: {
    generateImage(request: {
      mode: ImageGenerationMode;
      prompt: string;
      paramValues: ParamValues;
      inputImages?: string[];
      requestOptions?: { signal?: AbortSignal };
      uniqueModelId: UniqueModelId;
    }): Promise<{ images: readonly { base64: string; mediaType: string }[] }>;
  };
  preference: Pick<PreferenceService, 'get'>;
  models: Pick<ModelService, 'getById'>;
  screenAwake?: ScreenAwakePort;
}): AvatarStudioModule {
  async function resolveConfiguredModel(): Promise<{
    model?: Model;
    uniqueModelId: UniqueModelId | null;
  }> {
    const rawId = await dependencies.preference.get('feature.paintings.default_model_id');
    if (!isUniqueModelId(rawId)) return { uniqueModelId: null };
    const stored = await dependencies.models.getById(rawId);
    if (!stored) return { uniqueModelId: null };
    return { model: ModelSchema.parse(stored), uniqueModelId: rawId };
  }

  async function getCapability(): Promise<AvatarStudioCapabilitySnapshot> {
    const { model, uniqueModelId } = await resolveConfiguredModel();
    return {
      capability: resolveAvatarMotionModelSupport(model),
      modelName: model?.name ?? null,
      uniqueModelId,
    };
  }

  return {
    getCapability,

    async generateBase(input, options) {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const { model, uniqueModelId } = await resolveConfiguredModel();
      const capability = resolveAvatarMotionModelSupport(model);
      if (!model || !uniqueModelId || capability.tier === 'unavailable') {
        throw new Error('Configured drawing model does not support transparent avatar generation.');
      }

      const lease = dependencies.screenAwake?.acquire('avatar-studio-generate');
      try {
        const hasReference = Boolean(input.referenceImageUri && capability.supportsStateSheet);
        const strategy = createPaintingGenerationStrategy(model);
        const mode = hasReference ? (strategy.resolveMode(1) ?? 'generate') : 'generate';
        const inputImages =
          hasReference && input.referenceImageUri
            ? [await readImageDataUrl(input.referenceImageUri, signal)]
            : undefined;

        const generated = await dependencies.ai.generateImage({
          mode,
          prompt: buildBasePrompt(input),
          paramValues: buildImageParams(model, mode, capability.explicitPngRequired),
          ...(inputImages ? { inputImages } : {}),
          requestOptions: { signal },
          uniqueModelId,
        });
        signal?.throwIfAborted();

        const first = generated.images[0];
        if (!first) {
          throw new Error('The image provider returned no avatar image.');
        }

        const draftId = randomUUID();
        const baseExt = first.mediaType === 'image/webp' ? 'webp' : 'png';
        const baseImageUri = writeDraftFile(
          `${draftId}.base.${baseExt}`,
          toByteArray(first.base64),
        );

        const packed = await packAvatarMotion({
          mode: 'single',
          baseImageUri,
          motionPreset: input.motionPreset ?? 'lively',
          frameStyle: input.frameStyle ?? 'bare',
          modelId: uniqueModelId,
          includeQaPreview: false,
          signal,
        });
        signal?.throwIfAborted();

        const cavatarUri = writeDraftFile(`${draftId}.cavatar`, packed.archiveBytes);
        const posterUri = writeDraftFile(`${draftId}.poster.webp`, packed.posterBytes);

        return {
          draftId,
          cavatarUri,
          posterUri,
          baseImageUri,
          manifest: packed.manifest,
          warnings: packed.warnings,
        } satisfies AvatarStudioDraft;
      } finally {
        lease?.release();
      }
    },

    async upgradeStateSheet(input, options) {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const { model, uniqueModelId } = await resolveConfiguredModel();
      const capability = resolveAvatarMotionModelSupport(model);
      if (!model || !uniqueModelId || capability.tier !== 'state-sheet') {
        throw new Error('Configured drawing model does not support 2x2 expression sheet upgrades.');
      }

      const lease = dependencies.screenAwake?.acquire('avatar-studio-upgrade');
      try {
        const strategy = createPaintingGenerationStrategy(model);
        const mode = strategy.resolveMode(1) ?? 'edit';
        const baseDataUrl = await readImageDataUrl(input.baseImageUri, signal);

        const generated = await dependencies.ai.generateImage({
          mode,
          prompt: buildStateSheetPrompt(),
          paramValues: buildImageParams(model, mode, capability.explicitPngRequired),
          inputImages: [baseDataUrl],
          requestOptions: { signal },
          uniqueModelId,
        });
        signal?.throwIfAborted();

        const first = generated.images[0];
        if (!first) {
          throw new Error('The image provider returned no expression sheet image.');
        }

        const draftId = randomUUID();
        const sheetExt = first.mediaType === 'image/webp' ? 'webp' : 'png';
        const sheetUri = writeDraftFile(`${draftId}.sheet.${sheetExt}`, toByteArray(first.base64));

        const packed = await packAvatarMotion({
          mode: 'state_sheet',
          baseImageUri: input.baseImageUri,
          sheetImageUri: sheetUri,
          motionPreset: input.motionPreset,
          frameStyle: input.frameStyle,
          modelId: uniqueModelId,
          includeQaPreview: true,
          signal,
        });
        signal?.throwIfAborted();

        const cavatarUri = writeDraftFile(`${draftId}.cavatar`, packed.archiveBytes);
        const posterUri = writeDraftFile(`${draftId}.poster.webp`, packed.posterBytes);
        const qaPreviewUri = packed.qaPreviewPngBytes
          ? writeDraftFile(`${draftId}.qa.png`, packed.qaPreviewPngBytes)
          : undefined;

        return {
          draftId,
          cavatarUri,
          posterUri,
          baseImageUri: input.baseImageUri,
          qaPreviewUri,
          manifest: packed.manifest,
          warnings: packed.warnings,
        } satisfies AvatarStudioDraft;
      } finally {
        lease?.release();
      }
    },

    async updateDraftPresentation(input) {
      const source = new File(input.cavatarUri);
      if (!source.exists) {
        throw new Error('Draft avatar archive is no longer available.');
      }
      const decoded = decodeAvatarArchive(await source.bytes());
      const nextFrameStyle: AvatarFrameStyle = decoded.manifest.hasTransparency
        ? input.frameStyle
        : 'circle';
      const nextPreset: AvatarMotionPreset = input.motionPreset;
      const manifest = {
        ...decoded.manifest,
        frameStyle: nextFrameStyle,
        motionPreset: nextPreset,
      };
      const archiveBytes = encodeAvatarArchive({
        manifest,
        posterBytes: decoded.posterBytes,
        atlasBytes: decoded.atlasBytes,
      });
      const nextUri = writeDraftFile(`${randomUUID()}.cavatar`, archiveBytes);
      return { cavatarUri: nextUri, manifest };
    },

    async discardDrafts(uris) {
      for (const uri of uris) {
        try {
          const file = new File(uri);
          if (file.exists) {
            file.delete();
          }
        } catch {
          // Best-effort draft cleanup.
        }
      }
    },
  };
}
