import { createElement } from 'react';
import * as outerReact from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

type StackAppearanceResult = ReturnType<typeof import('../stack-appearance').useStackAppearance>;

function renderAppearance({
  glass,
  height = 844,
  isPad = false,
  os,
  width = 390,
}: {
  glass: boolean;
  height?: number;
  isPad?: boolean;
  os: 'ios' | 'android';
  width?: number;
}) {
  let result!: StackAppearanceResult;

  jest.isolateModules(() => {
    jest.doMock('react', () => outerReact);
    jest.doMock('react-native', () => ({
      Dimensions: {
        get: () => ({ width, height, scale: 3, fontScale: 1 }),
      },
      Platform: {
        OS: os,
        isPad,
        select: <T>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[os] ?? spec.default,
      },
      useWindowDimensions: () => ({ width, height, scale: 3, fontScale: 1 }),
    }));
    jest.doMock('react-native-safe-area-context', () => ({
      useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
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
        orientation: 'portrait_up',
      });
      expect(appearance.viewer.orientation).toBe('default');
    },
  );

  it('leaves iPad unrestricted and explicitly unlocks Android tablets', () => {
    const ipad = renderAppearance({
      glass: true,
      os: 'ios',
      isPad: true,
      width: 768,
      height: 1024,
    });
    expect(ipad.root.orientation).toBeUndefined();
    expect(ipad.viewer.orientation).toBeUndefined();

    const tablet = renderAppearance({ glass: false, os: 'android', width: 800, height: 1280 });
    expect(tablet.root.orientation).toBe('default');
    expect(tablet.viewer.orientation).toBe('default');
  });
});
