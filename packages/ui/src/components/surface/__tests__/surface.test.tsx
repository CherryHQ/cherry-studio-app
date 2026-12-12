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
}));

describe('Surface', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  test.each([
    ['circle', 'sidebar-accent', 'bg-sidebar-accent rounded-full', 9999, 'bg-sidebar-accent'],
    ['pill', 'sidebar-primary', 'bg-sidebar-primary rounded-full', 9999, 'bg-sidebar-primary'],
    ['rounded', 'default', 'bg-card rounded-2xl', 14.4, 'bg-card'],
    ['pill', 'chrome', 'bg-card/95 border border-border rounded-full', 9999, undefined],
    [
      'card',
      'popover',
      'border border-border-subtle bg-popover shadow-md rounded-3xl',
      17.6,
      undefined,
    ],
  ] as const)(
    'maps %s and %s to one fallback and glass specification',
    (shape, tone, className, cornerRadius, tintClassName) => {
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
        interactive: true,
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
      className: 'border border-border-subtle bg-popover shadow-md rounded-2xl h-11 w-9',
      cornerRadius: 14.4,
      style: { opacity: 0.9 },
      tintClassName: undefined,
    });
  });

  it('defaults to the rounded card surface', () => {
    act(() => {
      renderer = create(<Surface />);
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      className: 'bg-card rounded-2xl',
      cornerRadius: 14.4,
      tintClassName: 'bg-card',
    });
  });
});
