import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const { GlassLensFrame } = jest.requireActual<
  typeof import('../glass-lens-frame/glass-lens-frame')
>('../glass-lens-frame/glass-lens-frame.tsx');

describe('GlassLensFrame non-native fallback', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders null on non-native platforms', () => {
    const shared = { get: () => 0, set: jest.fn(), value: 0 } as never;
    act(() => {
      renderer = create(
        <GlassLensFrame
          centerX={shared}
          centerY={shared}
          contentHeight={48}
          contentWidth={354}
          enabled
          halfHeight={shared}
          halfWidth={shared}
          lensProgress={shared}
          snapshot={null}
          testID="fallback-lens"
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
  });
});
