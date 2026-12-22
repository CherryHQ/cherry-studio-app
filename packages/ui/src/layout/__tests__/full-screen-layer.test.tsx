import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  FullScreenLayerHost,
  FullScreenLayerProvider,
  useFullScreenLayer,
  useIsFullScreenLayerCoveringChrome,
  useIsFullScreenLayerPresented,
} from '../full-screen-layer';

jest.mock('react-native', () => {
  const React = jest.requireActual('react');
  const actual = jest.requireActual('react-native');
  const MockView = React.forwardRef(function MockView(
    props: Record<string, unknown>,
    ref: React.Ref<unknown>,
  ) {
    return React.createElement('MeasuredView', { ...props, ref });
  });
  return Object.defineProperties(Object.create(actual), {
    useWindowDimensions: {
      value: () => ({ fontScale: 1, height: 874, scale: 3, width: 402 }),
    },
    View: { value: MockView },
  });
});

jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: unknown) => ({ get: () => initial, set: () => undefined }),
}));

let presented: boolean[] = [];
let coveringChrome: boolean[] = [];

function Layer({ active, isCoveringChrome }: { active: boolean; isCoveringChrome?: boolean }) {
  useFullScreenLayer(active, isCoveringChrome);
  return null;
}

function Probe() {
  presented.push(useIsFullScreenLayerPresented());
  coveringChrome.push(useIsFullScreenLayerCoveringChrome());
  return null;
}

describe('FullScreenLayer', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    presented = [];
    coveringChrome = [];
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('the screen stays covered until every layer is released', () => {
    act(() => {
      renderer = create(tree(true, true));
    });
    expect(presented.at(-1)).toBe(true);
    expect(coveringChrome.at(-1)).toBe(true);

    act(() => renderer!.update(tree(false, true)));
    expect(presented.at(-1)).toBe(true);
    expect(coveringChrome.at(-1)).toBe(true);

    act(() => renderer!.update(tree(false, false)));
    expect(presented.at(-1)).toBe(false);
    expect(coveringChrome.at(-1)).toBe(false);
  });

  test('a layer can release peripheral chrome while keeping the host presented', () => {
    act(() => {
      renderer = create(
        <FullScreenLayerProvider>
          <FullScreenLayerHost>
            <Layer active isCoveringChrome />
          </FullScreenLayerHost>
          <Probe />
        </FullScreenLayerProvider>,
      );
    });
    expect(presented.at(-1)).toBe(true);
    expect(coveringChrome.at(-1)).toBe(true);

    act(() =>
      renderer!.update(
        <FullScreenLayerProvider>
          <FullScreenLayerHost>
            <Layer active isCoveringChrome={false} />
          </FullScreenLayerHost>
          <Probe />
        </FullScreenLayerProvider>,
      ),
    );
    expect(presented.at(-1)).toBe(true);
    expect(coveringChrome.at(-1)).toBe(false);

    act(() =>
      renderer!.update(
        <FullScreenLayerProvider>
          <FullScreenLayerHost>
            <Layer active={false} isCoveringChrome={false} />
          </FullScreenLayerHost>
          <Probe />
        </FullScreenLayerProvider>,
      ),
    );
    expect(presented.at(-1)).toBe(false);
    expect(coveringChrome.at(-1)).toBe(false);
  });

  test('chrome visibility changes do not rerender presented-only consumers', () => {
    const onPresentedRender = jest.fn();
    const onChromeRender = jest.fn();
    const onToggleReady = jest.fn();

    const { memo, useEffect, useState } = jest.requireActual<typeof import('react')>('react');
    const PresentedLeaf = memo(function PresentedLeaf() {
      const isPresented = useIsFullScreenLayerPresented();
      useEffect(() => {
        onPresentedRender(isPresented);
      });
      return null;
    });
    const ChromeLeaf = memo(function ChromeLeaf() {
      const isCoveringChrome = useIsFullScreenLayerCoveringChrome();
      useEffect(() => {
        onChromeRender(isCoveringChrome);
      });
      return null;
    });
    function Controller() {
      const [isCoveringChrome, setIsCoveringChrome] = useState(true);
      useEffect(() => {
        onToggleReady(setIsCoveringChrome);
      }, []);
      useFullScreenLayer(true, isCoveringChrome);
      return null;
    }

    act(() => {
      renderer = create(
        <FullScreenLayerProvider>
          <Controller />
          <PresentedLeaf />
          <ChromeLeaf />
        </FullScreenLayerProvider>,
      );
    });
    const toggleChrome = onToggleReady.mock.calls[0]?.[0] as
      | ((covering: boolean) => void)
      | undefined;
    const settledPresentedRenders = onPresentedRender.mock.calls.length;
    const settledChromeRenders = onChromeRender.mock.calls.length;

    act(() => toggleChrome?.(false));
    expect(onPresentedRender).toHaveBeenCalledTimes(settledPresentedRenders);
    expect(onChromeRender).toHaveBeenCalledTimes(settledChromeRenders + 1);
  });

  test('the host reaches over the composer to the screen end only while a layer is shown', () => {
    act(() => {
      const createWithNodeMock = create as unknown as (
        element: ReactElement,
        options: { createNodeMock: () => unknown },
      ) => ReactTestRenderer;
      renderer = createWithNodeMock(tree(false, false), {
        createNodeMock: () => ({
          measureInWindow: (callback: (...frame: number[]) => void) => callback(0, 0, 402, 758),
        }),
      });
    });
    act(() => host().props.onLayout());
    expect(host().props.style).toBeUndefined();

    act(() => renderer!.update(tree(true, false)));
    expect(host().props.style).toEqual({ marginBottom: -116 });
    expect(host().props.className).toContain('z-20');
    expect(host().props.accessibilityViewIsModal).toBe(true);

    act(() => renderer!.update(tree(false, false)));
    expect(host().props.style).toBeUndefined();
  });

  test('the host does not shrink with a positive margin when resting bottom exceeds window height', () => {
    act(() => {
      const createWithNodeMock = create as unknown as (
        element: ReactElement,
        options: { createNodeMock: () => unknown },
      ) => ReactTestRenderer;
      renderer = createWithNodeMock(tree(false, false), {
        createNodeMock: () => ({
          measureInWindow: (callback: (...frame: number[]) => void) => callback(0, 36, 402, 874),
        }),
      });
    });
    act(() => host().props.onLayout());

    act(() => renderer!.update(tree(true, false)));
    expect(host().props.style).toEqual({ marginBottom: 0 });
    expect(host().props.className).toContain('z-20');
  });

  function tree(first: boolean, second: boolean) {
    return (
      <FullScreenLayerProvider>
        <FullScreenLayerHost>
          <Layer active={first} />
          <Layer active={second} />
        </FullScreenLayerHost>
        <Probe />
      </FullScreenLayerProvider>
    );
  }

  function host() {
    return renderer!.root.find(
      (node) => typeof node.type === 'string' && typeof node.props.onLayout === 'function',
    );
  }
});
