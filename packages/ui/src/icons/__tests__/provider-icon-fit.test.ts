import { fitProviderIcon } from '../provider-icon-fit';
import { resolveProviderIcon } from '../registry';
describe('provider mark layout', () => {
  it.each(['cherry', 'cherryin', 'aihubmix', 'lmstudio', 'anthropic', 'yi', 'groq', 'aws-bedrock'])(
    'fills both frame shapes with the %s brand background',
    (providerId) => {
      const icon = resolveProviderIcon(providerId)!;
      expect(fitProviderIcon(icon)).toBe(icon);
    },
  );

  it('preserves inset marks and keeps their corners inside a circular frame', () => {
    const icon = resolveProviderIcon('openai')!;
    const { rounded, circle } = fitProviderIcon(icon).fit!;
    expect(rounded).toBe(0.8125);
    expect(circle).toBeLessThanOrEqual(Math.SQRT1_2);
    expect(circle).toBeGreaterThan(0.65);
  });

  it.each([
    ['yi', 'zero-one'],
    ['cherryai', 'cherryin'],
    ['cherryai-subscription', 'cherry'],
  ])('uses the same layout for %s and its resolved %s artwork', (alias, providerId) => {
    expect(fitProviderIcon(resolveProviderIcon(alias)!)).toEqual(
      fitProviderIcon(resolveProviderIcon(providerId)!),
    );
  });

  it.each([
    ['opencode', 46],
    ['mimo', 48],
  ] as const)('removes the extra canvas inset from %s without cropping its mark', (id, bounds) => {
    const icon = resolveProviderIcon(id)!;
    const { rounded, circle } = fitProviderIcon(icon).fit!;
    expect((rounded * bounds) / 72).toBeCloseTo(0.8125);
    expect((circle * bounds) / 72).toBeLessThanOrEqual(Math.SQRT1_2);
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

      jest.doMock('../../icons-webp/providers', () => ({ PROVIDER_ICONS: providerIcons }));
      jest.doMock('../../icons-webp/general', () => ({ GENERAL_ICONS: generalIcons }));
      jest.doMock('../../icons-webp/models', () => ({ MODEL_ICONS: modelIcons }));

      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolated module mock test
      const lazyStyles = require('../provider-icon-fit') as typeof import('../provider-icon-fit');
      expect(anthropicGetter).not.toHaveBeenCalled();
      expect(openCodeGetter).not.toHaveBeenCalled();
      expect(mimoGetter).not.toHaveBeenCalled();

      lazyStyles.fitProviderIcon({ light: 99, dark: 99 });
      expect(anthropicGetter).toHaveBeenCalledTimes(1);
      expect(openCodeGetter).toHaveBeenCalledTimes(1);
      expect(mimoGetter).toHaveBeenCalledTimes(1);
    });
  });
});
