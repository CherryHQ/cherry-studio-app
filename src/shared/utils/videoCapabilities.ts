import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import type {
  VideoMode,
  VideoRatio,
  VideoRequest,
  VideoResolution,
} from '@/shared/data/types/video';

import { isVideoGenerationModel } from './modelPurpose';

export type VideoProtocol =
  | 'ppio'
  | 'aihubmix'
  | 'hailuo'
  | 'vidu'
  | 'happyhorse'
  | 'ark'
  | 'xai'
  | 'omni';

export interface VideoCapabilities {
  protocol: VideoProtocol;
  modes: readonly VideoMode[];
  durations?: readonly number[];
  ratios?: readonly VideoRatio[];
  resolutions?: readonly VideoResolution[];
  maxReferenceImages?: number;
  referenceAudio?: boolean;
  generateAudio?: boolean;
}

const commonRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const;
const frameModes = ['t2v', 'i2v', 'keyframe'] as const;
const singleFrameModes = ['t2v', 'i2v'] as const;

// The shipped registry declares video output but has no per-mode parameter catalog yet.
// Only advertise modes that the account's transport can actually serialize and retrieve.
export function getVideoCapabilities(provider: Provider, model: Model): VideoCapabilities | null {
  return provider.isEnabled && model.isEnabled && !model.isHidden
    ? videoCapabilitiesForModel(provider, model)
    : null;
}

// Activation and catalog discovery run before accounts and models can be enabled.
export function videoCapabilitiesForModel(
  provider: Provider,
  model: Model,
): VideoCapabilities | null {
  if (
    provider.authType !== 'api-key' ||
    provider.id !== model.providerId ||
    !isVideoGenerationModel(model)
  )
    return null;

  const id = (model.apiModelId || model.modelId).toLowerCase();
  const preset = provider.presetProviderId ?? provider.id;
  switch (preset) {
    case 'ppio':
    case 'aihubmix': {
      const protocol = preset;
      if (/(?:r2v|motion-control)/.test(id)) return null;
      if (id.includes('i2v')) return { protocol, modes: ['i2v'] };
      if (id.includes('t2v')) return { protocol, modes: ['t2v'] };
      return { protocol, modes: protocol === 'ppio' ? frameModes : singleFrameModes };
    }
    case 'dmxapi':
      if (id.startsWith('minimax-hailuo')) return { protocol: 'hailuo', modes: frameModes };
      if (id.startsWith('vidu')) return { protocol: 'vidu', modes: frameModes };
      if (id.startsWith('happyhorse')) return { protocol: 'happyhorse', modes: singleFrameModes };
      return null;
    case 'gemini':
      if (!/^gemini-omni-1[.-]2-flash$/.test(id)) return null;
      return {
        protocol: 'omni',
        modes: ['t2v', 'reference', 'edit', 'multishot'],
        durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        ratios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
        maxReferenceImages: 6,
      };
    case 'doubao':
      if (!/^(doubao-)?seedance-2[-.][056](?:-|$)/.test((model.presetModelId || id).toLowerCase()))
        return null;
      return {
        protocol: 'ark',
        modes: [...frameModes, 'reference', 'multishot'],
        durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        ratios: commonRatios,
        resolutions: ['720p'],
        maxReferenceImages: 9,
        referenceAudio: true,
        generateAudio: true,
      };
    case 'grok':
    case 'xai': {
      if (!/^grok-imagine-video(?:-1[.-]5(?:-lite)?)?$/.test(id)) return null;
      const original = id === 'grok-imagine-video';
      return {
        protocol: 'xai',
        modes: original
          ? [...singleFrameModes, 'reference', 'multishot', 'extend', 'edit']
          : [...singleFrameModes, 'reference', 'multishot'],
        durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        ratios: commonRatios,
        resolutions: original ? ['480p', '720p'] : ['480p', '720p', '1080p'],
        maxReferenceImages: 7,
      };
    }
    default:
      return null;
  }
}

/** A missing list means the provider owns that setting. Never drop a user's explicit value. */
export function videoOptionsForMode(
  capabilities: VideoCapabilities,
  mode: VideoMode,
): {
  durations: readonly number[];
  ratios: readonly VideoRatio[];
  resolutions: readonly VideoResolution[];
  generateAudio: boolean;
} {
  if (mode === 'edit') return { durations: [], ratios: [], resolutions: [], generateAudio: false };
  if (mode === 'extend')
    return {
      durations: [2, 3, 4, 5, 6, 7, 8, 9, 10],
      ratios: [],
      resolutions: [],
      generateAudio: false,
    };
  const xaiReference = capabilities.protocol === 'xai' && mode === 'reference';
  const frames = mode === 'i2v' || mode === 'keyframe';
  return {
    durations: (capabilities.durations ?? []).filter((value) => !xaiReference || value <= 10),
    ratios: frames && capabilities.protocol === 'ark' ? [] : (capabilities.ratios ?? []),
    resolutions: (capabilities.resolutions ?? []).filter(
      (value) => !xaiReference || value !== '1080p',
    ),
    generateAudio: capabilities.generateAudio ?? false,
  };
}

export type VideoIssue = 'model' | 'mode' | 'prompt' | 'inputs' | 'shots' | 'options';

export function validateVideoRequest(
  request: VideoRequest,
  capabilities: VideoCapabilities | null,
): VideoIssue | null {
  if (!capabilities) return 'model';
  const { mode, inputs, shots, duration, ratio, resolution, generateAudio } = request;
  if (!capabilities.modes.includes(mode)) return 'mode';
  if (mode !== 'multishot' && !request.prompt.trim()) return 'prompt';
  if (
    mode === 'multishot'
      ? shots.length < 2 ||
        shots.some(
          (shot) => !shot.prompt.trim() || !Number.isInteger(shot.seconds) || shot.seconds < 1,
        ) ||
        shots.reduce((sum, shot) => sum + shot.seconds, 0) !== duration
      : shots.length > 0
  )
    return 'shots';

  const count = (role: VideoRequest['inputs'][number]['role']) =>
    inputs.filter((input) => input.role === role).length;
  switch (mode) {
    case 't2v':
    case 'multishot':
      if (inputs.length) return 'inputs';
      break;
    case 'i2v':
      if (inputs.length !== 1 || count('firstFrame') !== 1) return 'inputs';
      break;
    case 'keyframe':
      if (inputs.length !== 2 || count('firstFrame') !== 1 || count('lastFrame') !== 1)
        return 'inputs';
      break;
    case 'reference': {
      const images = count('referenceImage');
      const audio = count('referenceAudio');
      if (
        images < 1 ||
        images > (capabilities.maxReferenceImages ?? 0) ||
        audio > (capabilities.referenceAudio ? 1 : 0) ||
        images + audio !== inputs.length
      )
        return 'inputs';
      break;
    }
    case 'edit':
    case 'extend':
      if (inputs.length !== 1 || count('sourceVideo') !== 1) return 'inputs';
      break;
  }
  const options = videoOptionsForMode(capabilities, mode);
  if (
    (duration !== undefined && !options.durations.includes(duration)) ||
    (ratio !== undefined && !options.ratios.includes(ratio)) ||
    (resolution !== undefined && !options.resolutions.includes(resolution)) ||
    (generateAudio !== undefined && !options.generateAudio)
  )
    return 'options';
  return null;
}
