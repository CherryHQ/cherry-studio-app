import { v7 as uuid } from 'uuid';

import type { LocaleFormat, Translate } from '@/frontend/i18n';
import type { VideoMode } from '@/shared/data/types/video';
import type { BoardInput, VideoRecipe } from '@/shared/data/types/videoBoard';
import { videoOptionsForMode, type VideoCapabilities } from '@/shared/utils/videoCapabilities';

export type RecipeOptions = Pick<
  VideoRecipe,
  'ratio' | 'duration' | 'resolution' | 'generateAudio'
>;

export function recipeOptions({
  ratio,
  duration,
  resolution,
  generateAudio,
}: VideoRecipe): RecipeOptions {
  return { ratio, duration, resolution, generateAudio };
}

export function compatibleOptions(
  recipe: RecipeOptions,
  mode: VideoMode,
  capabilities: VideoCapabilities,
): RecipeOptions {
  const options = videoOptionsForMode(capabilities, mode);
  return {
    ratio: recipe.ratio && options.ratios.includes(recipe.ratio) ? recipe.ratio : undefined,
    duration:
      recipe.duration && options.durations.includes(recipe.duration) ? recipe.duration : undefined,
    resolution:
      recipe.resolution && options.resolutions.includes(recipe.resolution)
        ? recipe.resolution
        : undefined,
    generateAudio: options.generateAudio ? recipe.generateAudio : undefined,
  };
}

export function seconds(format: LocaleFormat, value: number) {
  return format.number(value, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'short',
    maximumFractionDigits: 3,
  });
}

export function describeOptions(t: Translate, format: LocaleFormat, options: RecipeOptions) {
  const values = [
    options.ratio,
    options.duration && seconds(format, options.duration),
    options.resolution,
    options.generateAudio === undefined
      ? undefined
      : [
          t('videoStudio.sound'),
          t(options.generateAudio ? 'chat.interactive.on' : 'chat.interactive.off'),
        ].join(' '),
  ];
  return values.filter(Boolean).join(' · ') || t('painting.settings.option.default');
}

export function inputSlots(
  recipe: VideoRecipe,
  caps: VideoCapabilities | null,
): BoardInput['role'][] {
  switch (recipe.mode) {
    case 't2v':
    case 'multishot':
      return [];
    case 'i2v':
      return ['firstFrame'];
    case 'keyframe':
      return ['firstFrame', 'lastFrame'];
    case 'edit':
    case 'extend':
      return ['sourceVideo'];
    case 'reference':
      return caps?.referenceAudio ? ['referenceImage', 'referenceAudio'] : ['referenceImage'];
  }
}

export function changeMode(recipe: VideoRecipe, mode: VideoMode): VideoRecipe {
  if (mode === 'multishot' && !recipe.shots.length) {
    const duration = Math.max(recipe.duration ?? 6, 2);
    const first = Math.floor(duration / 2);
    return {
      ...recipe,
      mode,
      duration,
      shots: [
        { id: uuid(), seconds: first, prompt: '' },
        { id: uuid(), seconds: duration - first, prompt: '' },
      ],
    };
  }
  // Keep every earlier input visible until the user explicitly resolves a mismatch.
  return { ...recipe, mode };
}
