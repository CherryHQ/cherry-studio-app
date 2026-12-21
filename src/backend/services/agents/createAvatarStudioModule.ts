import { packAvatarMotion } from '@cherrystudio/avatar-motion/packer';
import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';
import { toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { PreferenceService } from '@/backend/data/PreferenceService';
import type { ModelService } from '@/backend/data/services/ModelService';
import type { ProviderService } from '@/backend/data/services/ProviderService';
import { imageUriToDataUrl } from '@/backend/services/file/fileStorage';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import type {
  AvatarStudioCapabilitySnapshot,
  AvatarStudioDraft,
  AvatarStudioModelOption,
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
import {
  generatedImageExtension,
  imageMediaTypeFromExtension,
} from '@/shared/utils/imageFileTypes';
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

const FRAMING_DIRECTIVE =
  'Framing: generous close-up head or chunky head-and-shoulders portrait filling ~85-90% of the square frame with balanced near-1:1 silhouette, so the face and expression read boldly at 48-64px mobile avatar size on both light and dark UI. Presentation: isolated single centered subject on a clean transparent background (alpha 0) with crisp clean edges.';

const STATE_SHEET_PROMPT = [
  'Using the attached character as the exact reference (identical identity, proportions, close-up framing, colors, material, and lighting), render a 2x2 expression sheet on a clean transparent background (alpha 0).',
  'Arrange 4 identically sized close-up portraits inside 4 evenly spaced invisible quadrants with pure transparent gaps between them, keeping scale and bottom alignment consistent across all 4 poses:',
  'Top-left: calm friendly neutral idle expression facing front.',
  'Top-right: joyful happy smile with both eyes gently closed (works for blink and celebration).',
  'Bottom-left: curious thoughtful thinking expression with a subtle head tilt.',
  'Bottom-right: lively energetic speaking expression with a bright open smile.',
].join(' ');

function writeDraftFile(filename: string, bytes: Uint8Array): string {
  const dir = new Directory(Paths.cache, DRAFTS_DIRECTORY);
  if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, filename);
  file.writeSync(bytes);
  return file.uri;
}

function buildBasePrompt(input: {
  prompt: string;
  style: AvatarStudioStyleId;
  agentName?: string;
  agentInstructions?: string;
  isRefine?: boolean;
}): string {
  const userSubject = input.prompt.trim();
  if (input.isRefine && userSubject) {
    return [
      `Refine the attached avatar character with this change: ${userSubject}.`,
      `Keep the same character identity and clean cohesive quality (${STYLE_PROMPTS[input.style]}).`,
      FRAMING_DIRECTIVE,
    ].join(' ');
  }

  const personaHint =
    !userSubject && (input.agentName || input.agentInstructions)
      ? `An iconic original mascot character inspired by "${input.agentName ?? 'Cherry'}"${input.agentInstructions ? ` (${input.agentInstructions.slice(0, 180)})` : ''}.`
      : '';
  const subject = userSubject
    ? `Character concept: ${userSubject} (interpret abstract names or assistant titles as a charming, tasteful original mascot character with strong visual identity).`
    : personaHint || 'An iconic playful cherry-themed studio mascot character.';
  return [subject, `Art direction: ${STYLE_PROMPTS[input.style]}.`, FRAMING_DIRECTIVE].join(' ');
}

function buildImageParams(
  model: Model,
  mode: ImageGenerationMode,
  explicitPngRequired: boolean,
): ParamValues {
  const supports = createPaintingGenerationStrategy(model).resolveParameters(
    mode === 'edit' ? 1 : 0,
    mode,
  )?.definition.supports;
  const params: ParamValues = {};

  if (supports?.aspectRatio?.type === 'enum') {
    const { options } = supports.aspectRatio;
    const ratio = ['1:1', 'ASPECT_1_1'].find((opt) => options.includes(opt));
    if (ratio) params.aspectRatio = ratio;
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
  if (
    supports?.outputFormat?.type === 'enum' &&
    supports.outputFormat.options.includes('png') &&
    (explicitPngRequired || supports.outputFormat.default !== 'png')
  ) {
    params.outputFormat = 'png';
  }
  return params;
}

function imageDataUrl(uri: string, signal?: AbortSignal): Promise<string> {
  const mediaType = imageMediaTypeFromExtension(uri.split('.').pop());
  return imageUriToDataUrl(uri, mediaType === 'image/*' ? 'image/png' : mediaType, signal);
}

type ResolvedStudioModel = {
  model: Model;
  uniqueModelId: UniqueModelId;
  capability: Exclude<ReturnType<typeof resolveAvatarMotionModelSupport>, { tier: 'unavailable' }>;
};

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
  models: Pick<ModelService, 'getById' | 'list'>;
  providers: Pick<ProviderService, 'list'>;
  screenAwake?: ScreenAwakePort;
}): AvatarStudioModule {
  async function discoverCapableModels(): Promise<ResolvedStudioModel[]> {
    const [defaultRawId, enabledProviders, enabledModels] = await Promise.all([
      dependencies.preference.get('feature.paintings.default_model_id'),
      dependencies.providers.list({ enabled: true }),
      dependencies.models.list({ enabled: true }),
    ]);

    const enabledProviderIds = new Set(enabledProviders.map((provider) => provider.id));
    const seen = new Set<string>();
    const results: ResolvedStudioModel[] = [];

    const tryAdd = (stored: Model | null | undefined) => {
      if (!stored || seen.has(stored.id)) return;
      const model = ModelSchema.parse(stored);
      const capability = resolveAvatarMotionModelSupport(model);
      if (capability.tier === 'unavailable') return;
      seen.add(model.id);
      results.push({ model, uniqueModelId: model.id, capability });
    };

    // Prefer the user's configured default drawing model when it already supports transparent avatars.
    if (isUniqueModelId(defaultRawId)) {
      const defaultModel = await dependencies.models.getById(defaultRawId);
      if (defaultModel && enabledProviderIds.has(defaultModel.providerId)) {
        tryAdd(defaultModel);
      }
    }

    const discovered: ResolvedStudioModel[] = [];
    for (const stored of enabledModels) {
      if (stored.isHidden || !enabledProviderIds.has(stored.providerId) || seen.has(stored.id)) {
        continue;
      }
      const model = ModelSchema.parse(stored);
      const capability = resolveAvatarMotionModelSupport(model);
      if (capability.tier === 'unavailable') continue;
      seen.add(model.id);
      discovered.push({ model, uniqueModelId: model.id, capability });
    }

    // Prefer L2 (state-sheet) models ahead of L1-only models when auto-falling back.
    discovered.sort((a, b) =>
      a.capability.tier === b.capability.tier ? 0 : a.capability.tier === 'state-sheet' ? -1 : 1,
    );
    return [...results, ...discovered];
  }

  async function resolveExecutionModel(
    requestedId?: UniqueModelId,
  ): Promise<ResolvedStudioModel | null> {
    if (requestedId) {
      const stored = await dependencies.models.getById(requestedId);
      if (stored) {
        const model = ModelSchema.parse(stored);
        const capability = resolveAvatarMotionModelSupport(model);
        if (capability.tier !== 'unavailable') {
          return { model, uniqueModelId: requestedId, capability };
        }
      }
    }
    const candidates = await discoverCapableModels();
    return candidates[0] ?? null;
  }

  async function generateAndPackDraft(params: {
    packMode: 'single' | 'state_sheet';
    prompt: string;
    uniqueModelId?: UniqueModelId;
    referenceUri?: string;
    existingBaseUri?: string;
    leaseKey: string;
    signal?: AbortSignal;
  }): Promise<AvatarStudioDraft> {
    const { signal } = params;
    signal?.throwIfAborted();
    const resolved = await resolveExecutionModel(params.uniqueModelId);
    if (
      !resolved ||
      (params.packMode === 'state_sheet' && resolved.capability.tier !== 'state-sheet')
    ) {
      throw new Error(
        params.packMode === 'state_sheet'
          ? 'Selected drawing model does not support 2x2 expression sheet upgrades.'
          : 'No enabled drawing model supports transparent avatar generation.',
      );
    }

    const { model, uniqueModelId, capability } = resolved;
    const lease = dependencies.screenAwake?.acquire(params.leaseKey);
    try {
      const useReference = Boolean(params.referenceUri && capability.supportsStateSheet);
      const strategy = createPaintingGenerationStrategy(model);
      const mode: ImageGenerationMode = useReference
        ? (strategy.resolveMode(1) ?? (params.packMode === 'state_sheet' ? 'edit' : 'generate'))
        : 'generate';
      const inputImages =
        useReference && params.referenceUri
          ? [await imageDataUrl(params.referenceUri, signal)]
          : undefined;

      const generated = await dependencies.ai.generateImage({
        mode,
        prompt: params.prompt,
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
      const ext = generatedImageExtension(first.mediaType);
      const generatedUri = writeDraftFile(
        `${draftId}.${params.packMode === 'single' ? 'base' : 'sheet'}.${ext}`,
        toByteArray(first.base64),
      );
      const baseImageUri = params.existingBaseUri ?? generatedUri;

      const packed = await packAvatarMotion({
        mode: params.packMode,
        baseImageUri,
        sheetImageUri: params.packMode === 'state_sheet' ? generatedUri : undefined,
        motionPreset: 'lively',
        frameStyle: 'bare',
        modelId: uniqueModelId,
        includeQaPreview: false,
        signal,
      });
      signal?.throwIfAborted();

      return {
        draftId,
        cavatarUri: writeDraftFile(`${draftId}.cavatar`, packed.archiveBytes),
        posterUri: writeDraftFile(`${draftId}.poster.webp`, packed.posterBytes),
        baseImageUri,
        manifest: packed.manifest,
        warnings: packed.warnings,
      };
    } finally {
      lease?.release();
    }
  }

  return {
    async getCapability(): Promise<AvatarStudioCapabilitySnapshot> {
      const candidates = await discoverCapableModels();
      const models: AvatarStudioModelOption[] = candidates.map((entry) => ({
        uniqueModelId: entry.uniqueModelId,
        name: entry.model.name,
        capability: entry.capability,
      }));
      return {
        defaultModelId: models[0]?.uniqueModelId ?? null,
        models,
      };
    },

    generateBase(input, options) {
      const isRefine = Boolean(input.refineFromUri && input.prompt.trim());
      return generateAndPackDraft({
        packMode: 'single',
        prompt: buildBasePrompt({ ...input, isRefine }),
        uniqueModelId: input.uniqueModelId,
        referenceUri: isRefine ? input.refineFromUri : input.referenceImageUri,
        leaseKey: 'avatar-studio-generate',
        signal: options?.signal,
      });
    },

    upgradeStateSheet(input, options) {
      return generateAndPackDraft({
        packMode: 'state_sheet',
        prompt: STATE_SHEET_PROMPT,
        uniqueModelId: input.uniqueModelId,
        referenceUri: input.baseImageUri,
        existingBaseUri: input.baseImageUri,
        leaseKey: 'avatar-studio-upgrade',
        signal: options?.signal,
      });
    },

    async discardDrafts(uris) {
      for (const uri of uris) {
        try {
          const file = new File(uri);
          if (file.exists) file.delete();
        } catch {
          // Best-effort draft cleanup.
        }
      }
    },
  };
}
