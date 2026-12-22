import { createElement } from 'react';
import * as outerReact from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

type StackAppearanceResult = ReturnType<typeof import('../stack-appearance').useStackAppearance>;

function renderAppearance({ glass, os }: { glass: boolean; os: 'ios' | 'android' }) {
  let result!: StackAppearanceResult;

  jest.isolateModules(() => {
    jest.doMock('react', () => outerReact);
    jest.doMock('react-native', () => ({
      Platform: {
        OS: os,
        select: <T>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[os] ?? spec.default,
      },
    }));
    jest.doMock('uniwind', () => ({
      useUniwind: () => ({ theme: 'light' }),
    }));
    jest.doMock('../../materials/glass-capability', () => ({
      supportsLiquidGlass: () => glass,
    }));
    jest.doMock('../../utils/use-theme-color', () => ({
      useThemeColor: () => ['#ffffff', '#111111', '#f5f5f5'],
    }));

    const { useStackAppearance } =
      jest.requireActual<typeof import('../stack-appearance')>('../stack-appearance');
    function Probe() {
      result = useStackAppearance();
      return null;
    }

    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(createElement(Probe));
    });
    act(() => renderer?.unmount());
  });

  return result;
}

describe('useStackAppearance', () => {
  test.each([
    {
      name: 'iOS 26+ with Liquid Glass',
      os: 'ios' as const,
      glass: true,
      expectedModule: {
        headerTransparent: true,
        headerStyle: undefined,
        scrollEdgeEffects: { top: 'soft' },
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: undefined,
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: { top: 'automatic' },
      },
    },
    {
      name: 'iOS pre-26 without Liquid Glass',
      os: 'ios' as const,
      glass: false,
      expectedModule: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: undefined,
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: undefined,
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: undefined,
        scrollEdgeEffects: undefined,
      },
    },
    {
      name: 'Android',
      os: 'android' as const,
      glass: false,
      expectedModule: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
        scrollEdgeEffects: undefined,
      },
      expectedForm: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
      },
      expectedConstrained: {
        headerTransparent: false,
        headerStyle: { backgroundColor: '#ffffff' },
        scrollEdgeEffects: undefined,
      },
    },
  ])(
    'aligns moduleStack, form, and constrained appearance on $name',
    ({ expectedConstrained, expectedForm, expectedModule, glass, os }) => {
      const appearance = renderAppearance({ glass, os });

      expect(appearance.moduleStack).toMatchObject({
        ...expectedModule,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
      });
      expect(appearance.form).toMatchObject({
        ...expectedForm,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
      });
      expect(appearance.constrained).toMatchObject({
        ...expectedConstrained,
        contentStyle: { backgroundColor: '#ffffff' },
        headerBackVisible: false,
        headerShadowVisible: false,
        headerTintColor: '#111111',
      });
    },
  );
});
