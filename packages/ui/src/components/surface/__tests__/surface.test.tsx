import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { Surface } from '../surface';

jest.mock('../surface-frame/surface-frame', () => {
  const React = jest.requireActual('react');

  return {
    SurfaceFrame: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement('SurfaceFrame', props, children),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn(),
  withUniwind: (Component: unknown) => Component,
}));

describe('Surface', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  test.each([
    [
      'rounded',
      'default',
      'bg-card rounded-2xl border-continuous',
      14.4,
      'bg-card',
      undefined,
      { borderCurve: 'continuous' },
    ],
    [
      'pill',
      'chrome',
      'bg-card/95 border border-border rounded-full',
      9999,
      undefined,
      undefined,
      undefined,
    ],
    [
      'card',
      'popover',
      'border border-border-subtle bg-popover shadow-md rounded-3xl border-continuous',
      17.6,
      undefined,
      'dark:bg-secondary',
      { borderCurve: 'continuous' },
    ],
    [
      'card',
      'popover-tinted',
      'border border-border-subtle bg-popover shadow-md rounded-3xl border-continuous',
      17.6,
      'bg-popover',
      'dark:bg-secondary',
      { borderCurve: 'continuous' },
      'tinted',
    ],
  ] as const)(
    'maps %s and %s to one fallback and glass specification',
    (
      shape,
      tone,
      className,
      cornerRadius,
      tintClassName,
      fallbackOverlayClassName,
      style,
      expectedMaterial: 'frosted' | 'tinted' = 'frosted',
    ) => {
      act(() => {
        renderer = create(
          <Surface interactive shape={shape} testID="surface" tone={tone}>
            <View testID="content" />
          </Surface>,
        );
      });

      expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
        className,
        cornerRadius,
        fallbackOverlayClassName,
        interactive: true,
        material: expectedMaterial,
        style,
        testID: 'surface',
        tintClassName,
      });
      expect(useResolveClassNames).not.toHaveBeenCalled();
      expect(renderer!.root.findByProps({ testID: 'content' })).toBeDefined();
    },
  );

  it('forwards optional className and style to SurfaceFrame', () => {
    act(() => {
      renderer = create(
        <Surface className="h-11 w-9" shape="rounded" style={{ opacity: 0.9 }} tone="popover">
          <View testID="content" />
        </Surface>,
      );
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      className:
        'border border-border-subtle bg-popover shadow-md rounded-2xl border-continuous h-11 w-9',
      cornerRadius: 14.4,
      fallbackOverlayClassName: 'dark:bg-secondary',
      style: [{ borderCurve: 'continuous' }, { opacity: 0.9 }],
      tintClassName: undefined,
    });
  });

  it('defaults to the rounded card surface', () => {
    act(() => {
      renderer = create(<Surface />);
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      className: 'bg-card rounded-2xl border-continuous',
      cornerRadius: 14.4,
      material: 'frosted',
      style: { borderCurve: 'continuous' },
      tintClassName: 'bg-card',
    });
  });

  it('resolves tinted popover fallback to bg-popover and clears tint for material="clear"', () => {
    act(() => {
      renderer = create(<Surface material="tinted" shape="card" tone="popover" />);
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      material: 'tinted',
      tintClassName: 'bg-popover',
    });

    act(() => {
      renderer!.update(<Surface material="clear" shape="pill" tone="popover-tinted" />);
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      material: 'clear',
      tintClassName: undefined,
    });
  });
});
