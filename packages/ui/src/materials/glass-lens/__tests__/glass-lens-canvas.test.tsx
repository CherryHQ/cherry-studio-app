import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GlassLensCanvas } from '../glass-lens-canvas';

const mockDerivedUpdaters: (() => unknown)[] = [];

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Canvas', props, children);
  },
  ImageShader: (props: Record<string, unknown>) => {
    const React = jest.requireActual('react');
    return React.createElement('ImageShader', props);
  },
  Rect: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Rect', props, children);
  },
  Shader: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Shader', props, children);
  },
  Skia: {
    Color: () => new Float32Array([0.5, 0.5, 0.5, 1]),
    RuntimeEffect: {
      Make: () => ({ tag: 'test-effect' }),
    },
  },
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: `resolved:${className}`,
    color: `resolved:${className}`,
  }),
  useUniwind: () => ({ theme: 'light' }),
}));

jest.mock('react-native-worklets', () => ({
  createShareable: <T,>(_runtime: number, value: T) => ({ isHost: true, value }),
  UIRuntimeId: 1,
}));

jest.mock('react-native-reanimated', () => ({
  useDerivedValue: (factory: () => unknown) => {
    mockDerivedUpdaters.push(factory);
    const initial = factory();
    return {
      get: () => factory(),
      value: initial,
    };
  },
}));

function makeShared(initial: number) {
  let current = initial;
  const get = jest.fn(() => current);
  return {
    get,
    set: (next: number) => {
      current = next;
    },
    get value() {
      return current;
    },
    set value(next: number) {
      current = next;
    },
  };
}

describe('GlassLensCanvas idle caching', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockDerivedUpdaters.length = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('short-circuits uniforms and reuses cached idle uniforms and empty rect when lensProgress <= threshold', () => {
    const lensProgress = makeShared(0);
    const centerX = makeShared(50);
    const centerY = makeShared(24);
    const halfWidth = makeShared(38);
    const halfHeight = makeShared(22);

    act(() => {
      renderer = create(
        <GlassLensCanvas
          centerX={centerX as never}
          centerY={centerY as never}
          contentHeight={48}
          contentWidth={354}
          enabled
          halfHeight={halfHeight as never}
          halfWidth={halfWidth as never}
          lensProgress={lensProgress as never}
          snapshot={{ tag: 'snap' } as never}
          testID="lens-canvas"
        />,
      );
    });

    expect(centerX.get).not.toHaveBeenCalled();
    expect(halfWidth.get).not.toHaveBeenCalled();
    expect(halfHeight.get).not.toHaveBeenCalled();

    const [uniformsUpdater, rectUpdater] = mockDerivedUpdaters;
    const idleUniforms1 = uniformsUpdater();
    const idleRect1 = rectUpdater();

    centerX.set(180);
    halfWidth.set(44);
    halfHeight.set(28);

    const idleUniforms2 = uniformsUpdater();
    const idleRect2 = rectUpdater();

    expect(centerX.get).not.toHaveBeenCalled();
    expect(halfWidth.get).not.toHaveBeenCalled();
    expect(halfHeight.get).not.toHaveBeenCalled();
    expect(idleUniforms2).toBe(idleUniforms1);
    expect(idleRect2).toBe(idleRect1);
    expect(idleRect2).toMatchObject({ height: 88, width: 0, x: 0, y: 0 });
  });
});
