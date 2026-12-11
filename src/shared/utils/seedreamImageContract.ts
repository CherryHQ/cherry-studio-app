import { normalizeModelId } from '@cherrystudio/provider-registry';

export const SEEDREAM_5X_TARGET_IDS: ReadonlySet<string> = new Set(['doubao-seedream-5-5']);

export function isSeedream5xTargetModel(modelId: string): boolean {
  return SEEDREAM_5X_TARGET_IDS.has(normalizeModelId(modelId));
}

export type SeedreamParamIssue = 'size' | 'background-format';

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

function isValidPixelSize(width: unknown, height: unknown): boolean {
  const w = typeof width === 'string' && /^\d+$/.test(width) ? Number(width) : width;
  const h = typeof height === 'string' && /^\d+$/.test(height) ? Number(height) : height;
  return (
    typeof w === 'number' &&
    typeof h === 'number' &&
    Number.isSafeInteger(w) &&
    Number.isSafeInteger(h) &&
    w > 0 &&
    h > 0 &&
    w * h >= 921600 &&
    w * h <= 4624220 &&
    w <= 16 * h &&
    h <= 16 * w
  );
}

export function validateSeedreamImageParams(
  params: Readonly<Record<string, unknown>>,
): SeedreamParamIssue | undefined {
  const { imageResolution, size, customSize_width: width, customSize_height: height } = params;
  const hasCustomSides = isPresent(width) || isPresent(height);
  const hasPixelSize = isPresent(size) && size !== 'custom';
  const hasTier = isPresent(imageResolution) && imageResolution !== 'custom';
  if ((hasTier && (hasPixelSize || hasCustomSides)) || (hasPixelSize && hasCustomSides)) {
    return 'size';
  }
  if (
    hasTier &&
    imageResolution !== '1K' &&
    imageResolution !== '1.5K' &&
    imageResolution !== '2K'
  ) {
    return 'size';
  }
  if (hasCustomSides || imageResolution === 'custom' || size === 'custom') {
    if (!isValidPixelSize(width, height)) return 'size';
  } else if (hasPixelSize) {
    const match = typeof size === 'string' ? /^(\d+)x(\d+)$/.exec(size) : null;
    if (!match || !isValidPixelSize(match[1], match[2])) return 'size';
  }
  if (params.background === 'transparent' && params.outputFormat !== 'png') {
    return 'background-format';
  }
  return undefined;
}

export function sanitizeSeedreamImageParams(
  params: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result = { ...params };
  for (const key of [
    'numImages',
    'sequentialImageGeneration',
    'maxImages',
    'webSearch',
    'stream',
    'tools',
  ]) {
    delete result[key];
  }
  if (validateSeedreamImageParams(result) === 'size') return result;

  const { customSize_width: width, customSize_height: height } = result;
  if (isValidPixelSize(width, height)) result.size = `${width}x${height}`;
  if (isPresent(result.size)) {
    delete result.imageResolution;
  } else {
    delete result.size;
    if (!isPresent(result.imageResolution)) result.imageResolution = '1K';
  }
  delete result.customSize_width;
  delete result.customSize_height;
  if (!isPresent(result.outputFormat)) result.outputFormat = 'jpeg';
  if (!isPresent(result.background)) result.background = 'auto';
  if (!isPresent(result.addWatermark)) result.addWatermark = false;
  return result;
}
