import type { CanonicalParamKey, ImageGenerationMode } from '@cherrystudio/provider-registry';

import { parseImageRatio, type ImageParamField } from '@/shared/utils/imageGenerationParams';

const PRIMARY_KEYS: readonly CanonicalParamKey[] = [
  'aspectRatio',
  'size',
  'customSize',
  'imageResolution',
  'resolution',
  'numImages',
  'maxImages',
  'quality',
  'outputFormat',
  'background',
  'style',
  'styleType',
];

const EDIT_KEYS: readonly CanonicalParamKey[] = [
  'function',
  'strength',
  'refStrength',
  'refMode',
  'resemblance',
  'imageWeight',
  'upscaleFactor',
];

const ADVANCED_KEYS: readonly CanonicalParamKey[] = [
  // Prompting
  'negativePrompt',
  'promptExtend',
  'promptEnhancement',
  'magicPromptOption',
  // Reference, editing, and expansion
  'function',
  'strength',
  'refStrength',
  'refMode',
  'resemblance',
  'imageWeight',
  'isSketch',
  'upscaleFactor',
  'topScale',
  'bottomScale',
  'leftScale',
  'rightScale',
  'sourceLang',
  'targetLang',
  // Sampling and model tuning
  'seed',
  'numInferenceSteps',
  'guidanceScale',
  'cfg',
  'renderingSpeed',
  'complexity',
  'detail',
  'thinkingMode',
  'sequentialImageGeneration',
  'enableInterleave',
  // Output and animation
  'outputCompression',
  'addWatermark',
  'frameCount',
  'frameDurationMs',
  // Safety and policy
  'personGeneration',
  'moderation',
  'safetyTolerance',
];

const EDIT_PRIMARY_KEYS = [...PRIMARY_KEYS, ...EDIT_KEYS];

export function partitionPaintingSettingsFields(
  fields: readonly ImageParamField[],
  mode: ImageGenerationMode | undefined,
) {
  const primaryKeys = mode === 'edit' ? EDIT_PRIMARY_KEYS : PRIMARY_KEYS;
  const primaryFields = fields
    .filter(({ key }) => primaryKeys.includes(key))
    .sort((left, right) => primaryKeys.indexOf(left.key) - primaryKeys.indexOf(right.key));
  const advancedRank = (key: CanonicalParamKey) => {
    const index = ADVANCED_KEYS.indexOf(key);
    return index === -1 ? ADVANCED_KEYS.length : index;
  };
  const advancedFields = fields
    .filter(({ key }) => !primaryKeys.includes(key))
    .sort((left, right) => advancedRank(left.key) - advancedRank(right.key));

  return {
    primaryFields,
    advancedFields,
    visibleTopFields: primaryFields.length > 0 ? primaryFields : advancedFields,
  };
}

export function isVisualDimensionField(
  field: ImageParamField,
  fields: readonly ImageParamField[],
): boolean {
  // A temporary restriction can leave a visual enum with no selectable ratio.
  const spec = fields.find(({ key }) => key === field.key)?.spec ?? field.spec;
  return (
    spec.type === 'enum' &&
    spec.render === 'chips' &&
    spec.options.filter((option) => parseImageRatio(option) !== undefined).length >= 2
  );
}

export function isInlineStepperRange(spec: ImageParamField['spec']): boolean {
  if (spec.type !== 'range') return false;
  const step = spec.step ?? 1;
  return (
    spec.max > spec.min &&
    step >= 1 &&
    Number.isInteger(spec.min) &&
    Number.isInteger(spec.max) &&
    Math.floor((spec.max - spec.min) / step) + 1 <= 10
  );
}

const SHORT_TEXT_KEYS = new Set<CanonicalParamKey>([
  'seed',
  'maxImages',
  'numImages',
  'outputCompression',
]);

export function isShortInlineTextKey(key: CanonicalParamKey): boolean {
  return SHORT_TEXT_KEYS.has(key);
}

export function formatCustomSizeValue(width: unknown, height: unknown): string | undefined {
  const sides = [width, height].map((side) =>
    typeof side === 'number' || typeof side === 'string' ? Number(side) : NaN,
  );
  return sides.every((side) => Number.isFinite(side) && side > 0)
    ? `${sides[0]} × ${sides[1]} px`
    : undefined;
}
