import type { CanonicalParamKey } from '@cherrystudio/provider-registry';
import type { TFunction } from 'i18next';

import type { ImageParamField } from '@/shared/utils/imageGenerationParams';

import { imageParamOptionLabel, imageParamSummary } from '../imageGenerationLabels';
import {
  formatCustomSizeValue,
  isInlineStepperRange,
  isShortInlineTextKey,
  isVisualDimensionField,
  partitionPaintingSettingsFields,
} from '../paintingSettingsLayout';

const t = ((key: string) => key) as TFunction;
const fields = (...keys: CanonicalParamKey[]): ImageParamField[] =>
  keys.map((key) => ({ key, spec: { type: 'enum', options: [] } }));
const keys = (items: ImageParamField[]) => items.map((item) => item.key);

describe('painting settings layout', () => {
  it('orders common fields first and promotes editing controls in edit mode', () => {
    const inputs = fields(
      'strength',
      'quality',
      'numImages',
      'function',
      'size',
      'refMode',
      'style',
    );
    const generate = partitionPaintingSettingsFields(inputs, 'generate');
    const edit = partitionPaintingSettingsFields(inputs, 'edit');
    const common = ['size', 'numImages', 'quality', 'style'];
    expect(keys(generate.visibleTopFields)).toEqual(common);
    expect(keys(generate.advancedFields)).toEqual(['function', 'strength', 'refMode']);
    expect(keys(edit.visibleTopFields)).toEqual([...common, 'function', 'strength', 'refMode']);
    expect(edit.advancedFields).toEqual([]);
  });

  it('groups advanced controls by purpose and leaves unknown keys in their original order', () => {
    const laterKey = 'laterKey' as CanonicalParamKey;
    const otherKey = 'otherKey' as CanonicalParamKey;
    const inputs = fields(
      'personGeneration',
      laterKey,
      'frameCount',
      'seed',
      'topScale',
      'promptExtend',
      'negativePrompt',
      'function',
      otherKey,
      'cfg',
      'addWatermark',
      'moderation',
    );
    const layout = partitionPaintingSettingsFields(inputs, undefined);
    const expected = [
      'negativePrompt',
      'promptExtend',
      'function',
      'topScale',
      'seed',
      'cfg',
      'addWatermark',
      'frameCount',
      'personGeneration',
      'moderation',
      laterKey,
      otherKey,
    ];
    expect(layout.primaryFields).toEqual([]);
    expect(keys(layout.advancedFields)).toEqual(expected);
    expect(keys(layout.visibleTopFields)).toEqual(expected);
  });

  it('reserves visual cards for ratio choices and steppers for small, discrete ranges', () => {
    const dimensions: ImageParamField = {
      key: 'size',
      spec: { type: 'enum', render: 'chips', options: ['auto', '1:1', '1536x1024'] },
    };
    const tiers: ImageParamField = {
      key: 'imageResolution',
      spec: { type: 'enum', render: 'chips', options: ['1K', '2K', '4K'] },
    };
    expect(isVisualDimensionField(dimensions)).toBe(true);
    expect(isVisualDimensionField(tiers)).toBe(false);
    expect(isInlineStepperRange({ type: 'range', min: 1, max: 10 })).toBe(true);
    expect(isInlineStepperRange({ type: 'range', min: 1, max: 11 })).toBe(false);
    expect(isInlineStepperRange({ type: 'range', min: 0, max: 1, step: 0.1 })).toBe(false);
    expect(isInlineStepperRange({ type: 'range', min: 0.5, max: 2, step: 1 })).toBe(false);
    expect(isInlineStepperRange({ type: 'range', min: 1, max: 1 })).toBe(false);
    expect(isShortInlineTextKey('seed')).toBe(true);
    expect(isShortInlineTextKey('negativePrompt')).toBe(false);
    expect(formatCustomSizeValue('1536', 1024)).toBe('1536 × 1024 px');
    expect(formatCustomSizeValue('', 1024)).toBeUndefined();
    expect(formatCustomSizeValue(1024, -1)).toBeUndefined();
  });
});

describe('image parameter summary', () => {
  const available = fields(
    'size',
    'outputFormat',
    'numImages',
    'aspectRatio',
    'imageResolution',
    'resolution',
  );
  it('uses a single ratio without pixels and leaves the full selection label intact', () => {
    expect(imageParamSummary(t, available, { size: '1536x1024', numImages: 3 })).toBe('3:2');
    expect(imageParamSummary(t, available, { aspectRatio: '16:9', size: '1536x1024' })).toBe(
      '16:9',
    );
    expect(imageParamOptionLabel(t, 'size', '1536x1024')).toBe('3:2 · 1536×1024');
  });

  it('uses the short custom label even without dimensions', () => {
    expect(imageParamSummary(t, available, { size: 'custom' })).toBe(
      'painting.settings.option.custom',
    );
    expect(
      imageParamSummary(t, available, {
        imageResolution: 'custom',
        customSize_width: 1536,
        customSize_height: 1024,
      }),
    ).toBe('painting.settings.option.custom');
  });

  it('prefers resolution, then extra images, then automatic size before other fields', () => {
    expect(
      imageParamSummary(t, available, { size: 'auto', imageResolution: '2K', numImages: 3 }),
    ).toBe('2K');
    expect(imageParamSummary(t, available, { imageResolution: 'auto', resolution: '4K' })).toBe(
      '4K',
    );
    expect(imageParamSummary(t, available, { size: 'auto', numImages: '3' })).toBe('×3');
    expect(imageParamSummary(t, available, { size: 'auto', numImages: 1 })).toBe(
      'painting.settings.option.auto',
    );
    expect(imageParamSummary(t, available, { outputFormat: 'png' })).toBe('png');
    expect(imageParamOptionLabel(t, 'outputFormat', 'svg')).toBe('SVG');
    expect(imageParamSummary(t, available, {})).toBeUndefined();
  });
});
