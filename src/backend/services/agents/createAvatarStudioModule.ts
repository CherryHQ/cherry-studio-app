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
    'stylized modern 3D designer vinyl art-toy bust, tactile matte clay-and-satin finish, crisp sculptural minimalist geometry, refined studio rim lighting, clean charming stylized face, chunky head-heavy proportions',
  pet: 'charming designer mascot head-and-shoulders portrait, tactile soft plush or felted wool shading, warm sparkling expressive eyes, rounded head-heavy silhouette',
  anime:
    'crisp modern anime headshot bust, refined expressive lineart, luminous eyes, soft cel shading, cohesive color palette',
  flat: 'refined modern editorial vector character head, bold geometric silhouette, harmonious color blocks, crisp contrast',
  pixel:
    'high-craft 32-bit indie-game character bust sprite, bold readable silhouette, rich cohesive pixel shading, lively expression',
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
      ? `An iconic original mascot character inspired by the personality and motif of "${input.agentName ?? 'Cherry'}"${input.agentInstructions ? ` (${input.agentInstructions.slice(0, 180)})` : ''}.`
      : '';
  const subject = userSubject
    ? `Character concept: ${userSubject} (interpret abstract names or assistant titles as a charming, tasteful original mascot character with strong visual identity).`
    : personaHint || 'An iconic playful cherry-themed studio mascot character.';
  return [
    subject,
    `Art direction: ${STYLE_PROMPTS[input.style]}.`,
    'Framing: generous close-up head or chunky head-and-shoulders portrait filling ~85-90% of the square frame with balanced near-1:1 silhouette, so the face and expression read boldly at 48-64px mobile avatar size on both light and dark UI.',
    'Presentation: isolated single centered subject on a clean transparent background (alpha 0) with crisp clean edges.',
  ].join(' ');
}

function buildStateSheetPrompt(): string {
  return [
    'Using the attached character as the exact reference (identical identity, proportions, close-up framing, colors, material, and lighting), render a 2x2 expression sheet on a clean transparent background (alpha 0).',
    'Arrange 4 identically sized close-up portraits inside 4 evenly spaced invisible quadrants with pure transparent gaps between them, keeping scale and bottom alignment consistent across all 4 poses:',
    'Top-left: calm friendly neutral idle expression facing front.',
    'Top-right: joyful happy smile with both eyes gently closed (works for blink and celebration).',
    'Bottom-left: curious thoughtful thinking expression with a subtle head tilt.',
    'Bottom-right: lively energetic speaking expression with a bright open smile.',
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

  if (supports?.aspectRatio?.type === 'enum') {
    if (supports.aspectRatio.options.includes('1:1')) {
      params.aspectRatio = '1:1';
    } else if (supports.aspectRatio.options.includes('ASPECT_1_1')) {
      params.aspectRatio = 'ASPECT_1_1';
    }
  }
  if (supports?.size?.type === 'enum' && supports.size.options.includes('1024x1024')) {
    params.size = '1024x1024';
  }
  if (
    supports?.imageResolution?.type === 'enum' &&
    supports.imageResolution.options.includes('1K')
  ) {
    params.imageResolution = '1K';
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
