import { resolveProviderIcon } from '@cherrystudio/ui/icons';

import { getCloudProviderIconSource } from '@/frontend/utils/modelIcons';

import {
  DEFAULT_BRAND_ICON_SCALE,
  getBrandAvatarFallback,
  getBrandAvatarIconDisplayConfig,
} from '../brandAvatarStyles';

describe('brand avatar styles', () => {
  it.each(['cherry', 'cherryin', 'aihubmix', 'lmstudio', 'anthropic', 'yi', 'groq', 'aws-bedrock'])(
    'fills both frame shapes with the %s brand background',
    (providerId) => {
      const icon = resolveProviderIcon(providerId)!;
      expect(getBrandAvatarIconDisplayConfig(icon)).toEqual({ scale: 1 });
      expect(getBrandAvatarIconDisplayConfig(icon, 'circle')).toEqual({ scale: 1 });
    },
  );

  it('fills both frame shapes with the cherryai-subscription app logo background', () => {
    const icon = getCloudProviderIconSource()!;
    expect(icon).toBeDefined();
    expect(getBrandAvatarIconDisplayConfig(icon)).toEqual({ scale: 1 });
    expect(getBrandAvatarIconDisplayConfig(icon, 'circle')).toEqual({ scale: 1 });
  });

  it('preserves inset marks and keeps their corners inside a circular frame', () => {
    const icon = resolveProviderIcon('openai')!;
    const rounded = getBrandAvatarIconDisplayConfig(icon);
    const circle = getBrandAvatarIconDisplayConfig(icon, 'circle');
    expect(rounded.scale).toBe(0.8125);
    expect(circle.scale).toBeLessThanOrEqual(Math.SQRT1_2);
    expect(circle.scale).toBeGreaterThan(0.65);
  });

  it.each([
    ['yi', 'zero-one'],
    ['cherryai', 'cherryin'],
    ['cherryai-subscription', 'cherry'],
  ])('uses the same layout for %s and its resolved %s artwork', (alias, providerId) => {
    for (const shape of ['circle', 'rounded'] as const) {
      expect(getBrandAvatarIconDisplayConfig(resolveProviderIcon(alias)!, shape)).toEqual(
        getBrandAvatarIconDisplayConfig(resolveProviderIcon(providerId)!, shape),
      );
    }
  });

  it.each([
    ['opencode', 46],
    ['mimo', 48],
  ] as const)('removes the extra canvas inset from %s without cropping its mark', (id, bounds) => {
    const icon = resolveProviderIcon(id)!;
    const rounded = getBrandAvatarIconDisplayConfig(icon);
    const circle = getBrandAvatarIconDisplayConfig(icon, 'circle');
    expect((rounded.scale * bounds) / 72).toBeCloseTo(0.8125);
    expect((circle.scale * bounds) / 72).toBeLessThanOrEqual(Math.SQRT1_2);
  });

  it('keeps the desktop SVG canvas at its native scale outside provider lists', () => {
    expect(DEFAULT_BRAND_ICON_SCALE).toBe(1);
  });

  it('matches the desktop generated fallback colors and Unicode-safe initial', () => {
    expect(getBrandAvatarFallback('codex')).toEqual({
      backgroundColor: '#46429b',
      color: '#FFFFFF',
      initial: 'c',
    });
    expect(getBrandAvatarFallback('E')).toEqual({
      backgroundColor: '#438910',
      color: '#000000',
      initial: 'E',
    });
    expect(getBrandAvatarFallback('')).toEqual({
      backgroundColor: '#448898',
      color: '#000000',
      initial: 'P',
    });
  });

  it('defers resolving provider icon assets until display config is queried', () => {
    jest.isolateModules(() => {
      const anthropicGetter = jest.fn(() => ({ dark: 1, light: 1 }));
      const openCodeGetter = jest.fn(() => ({ dark: 2, light: 2 }));
      const mimoGetter = jest.fn(() => ({ dark: 3, light: 3 }));
      const providerIcons = {};
      Object.defineProperty(providerIcons, 'anthropic', { enumerable: true, get: anthropicGetter });
      const generalIcons = {};
      Object.defineProperty(generalIcons, 'open-code', { enumerable: true, get: openCodeGetter });
      const modelIcons = {};
      Object.defineProperty(modelIcons, 'mimo', { enumerable: true, get: mimoGetter });

      jest.doMock('@cherrystudio/ui/icons/providers', () => ({ PROVIDER_ICONS: providerIcons }));
      jest.doMock('@cherrystudio/ui/icons/general', () => ({ GENERAL_ICONS: generalIcons }));
      jest.doMock('@cherrystudio/ui/icons/models', () => ({ MODEL_ICONS: modelIcons }));

      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolated module mock test
      const lazyStyles = require('../brandAvatarStyles') as typeof import('../brandAvatarStyles');
      expect(anthropicGetter).not.toHaveBeenCalled();
      expect(openCodeGetter).not.toHaveBeenCalled();
      expect(mimoGetter).not.toHaveBeenCalled();

      lazyStyles.getBrandAvatarIconDisplayConfig({ light: 99, dark: 99 });
      expect(anthropicGetter).toHaveBeenCalledTimes(1);
      expect(openCodeGetter).toHaveBeenCalledTimes(1);
      expect(mimoGetter).toHaveBeenCalledTimes(1);
    });
  });
});
