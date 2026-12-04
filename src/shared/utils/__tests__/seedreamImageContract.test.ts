import {
  isSeedream5xTargetModel,
  sanitizeSeedreamImageParams,
  validateSeedreamImageParams,
} from '../seedreamImageContract';

describe('Seedream 5.5 image request contract', () => {
  it.each(['doubao-seedream-5-5', 'Doubao-Seedream-5.5-2026-07-31'])(
    'recognizes the target model %s',
    (id) => expect(isSeedream5xTargetModel(id)).toBe(true),
  );

  it('leaves earlier Seedream models outside the contract', () => {
    expect(isSeedream5xTargetModel('doubao-seedream-5-0-lite')).toBe(false);
  });

  it.each(['1K', '1.5K', '2K'])('accepts the %s resolution tier', (imageResolution) => {
    expect(validateSeedreamImageParams({ imageResolution })).toBeUndefined();
  });

  it.each([
    '960x960', // Exactly 921600 pixels.
    '566x8170', // Exactly 4624220 pixels.
    '240x3840', // Exactly 1:16.
    '3840x240', // Exactly 16:1.
  ])('accepts boundary size %s', (size) => {
    expect(validateSeedreamImageParams({ size })).toBeUndefined();
  });

  it.each([
    '959x961',
    '566x8171',
    '240x3841',
    '3841x240',
    '0x1024',
    '-1x1024',
    '1024.5x1024',
    'auto',
  ])('rejects invalid size %s', (size) =>
    expect(validateSeedreamImageParams({ size })).toBe('size'),
  );

  it.each([
    { imageResolution: '4K' },
    { imageResolution: '1200x800' },
    { imageResolution: '1K', size: '1200x800' },
    { imageResolution: '2K', customSize_width: 1200, customSize_height: 800 },
    { size: '1200x800', customSize_width: 1200, customSize_height: 800 },
    { imageResolution: 'custom' },
    { imageResolution: 'custom', customSize_width: 1200 },
    { imageResolution: 'custom', customSize_width: 1200.5, customSize_height: 800 },
  ])('rejects conflicting or invalid size inputs %j', (params) => {
    expect(validateSeedreamImageParams(params)).toBe('size');
  });

  it('requires explicit PNG output with a transparent background', () => {
    const background = 'transparent';
    expect(validateSeedreamImageParams({ background, outputFormat: 'png' })).toBeUndefined();
    expect(validateSeedreamImageParams({ background, outputFormat: 'jpeg' })).toBe(
      'background-format',
    );
    expect(validateSeedreamImageParams({ background })).toBe('background-format');
  });

  it('combines valid custom sides, preserves explicit options, and strips unsupported fields', () => {
    const params = {
      imageResolution: 'custom',
      customSize_width: '1200',
      customSize_height: 800,
      background: 'transparent',
      outputFormat: 'png',
      addWatermark: true,
      numImages: 6,
      sequentialImageGeneration: 'auto',
      maxImages: 6,
      webSearch: true,
      stream: true,
      tools: [{ type: 'web_search' }],
    };

    expect(validateSeedreamImageParams(params)).toBeUndefined();
    expect(sanitizeSeedreamImageParams(Object.freeze(params))).toEqual({
      size: '1200x800',
      background: 'transparent',
      outputFormat: 'png',
      addWatermark: true,
    });
  });

  it('defaults missing options and preserves explicit false with either size source', () => {
    const defaults = {
      imageResolution: '1K',
      outputFormat: 'jpeg',
      background: 'auto',
      addWatermark: false,
    };
    expect(sanitizeSeedreamImageParams({})).toEqual(defaults);
    expect(sanitizeSeedreamImageParams({ imageResolution: '2K', addWatermark: false })).toEqual({
      ...defaults,
      imageResolution: '2K',
    });
    expect(sanitizeSeedreamImageParams({ size: '1200x800', addWatermark: false })).toEqual({
      size: '1200x800',
      outputFormat: 'jpeg',
      background: 'auto',
      addWatermark: false,
    });
  });
});
