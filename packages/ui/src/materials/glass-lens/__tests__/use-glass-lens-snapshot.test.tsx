import { makeImageFromView } from '@shopify/react-native-skia';
import { createRef } from 'react';
import type { ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useGlassLensSnapshot } from '../use-glass-lens-snapshot';

const mockMakeImageFromView = jest.fn();
const mockMakeEffect = jest.fn(() => ({}));

jest.mock('@shopify/react-native-skia', () => ({
  makeImageFromView: (...args: unknown[]) => mockMakeImageFromView(...args),
  Skia: {
    RuntimeEffect: {
      Make: () => mockMakeEffect(),
    },
  },
}));

function makeFakeImage(id: string) {
  return { dispose: jest.fn(), id };
}

function Probe({
  active,
  cacheKey,
  enabled,
  keepPrevious,
  retainWhenInactive,
  targetRef,
  onValue,
}: {
  active: boolean;
  cacheKey?: string;
  enabled: boolean;
  keepPrevious?: boolean;
  retainWhenInactive?: boolean;
  targetRef: React.RefObject<ViewInstance | null>;
  onValue: (img: unknown) => void;
}) {
  const image = useGlassLensSnapshot(targetRef, {
    active,
    cacheKey,
    enabled,
    keepPrevious,
    retainWhenInactive,
  });
  onValue(image);
  return null;
}

describe('useGlassLensSnapshot', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('does not capture when inactive or disabled', () => {
    const ref = createRef<ViewInstance | null>();
    (ref as { current: object }).current = {};
    const onValue = jest.fn();

    act(() => {
      renderer = create(<Probe active={false} enabled onValue={onValue} targetRef={ref} />);
    });
    expect(mockMakeImageFromView).not.toHaveBeenCalled();
    expect(mockMakeEffect).not.toHaveBeenCalled();
    expect(onValue).toHaveBeenLastCalledWith(null);
    expect(makeImageFromView).toBeDefined();
  });

  test.each(['throw', 'reject'])(
    'keeps the native surface after a snapshot failure (%s) and retries on reactivation',
    async (failure) => {
      const ref = createRef<ViewInstance | null>();
      (ref as { current: object }).current = {};
      const onValue = jest.fn();
      const image = makeFakeImage('recovered');
      const error = new Error('View unavailable');
      mockMakeImageFromView
        .mockImplementationOnce(() => {
          if (failure === 'throw') throw error;
          return Promise.reject(error);
        })
        .mockResolvedValueOnce(image);
      const render = (active: boolean) => (
        <Probe active={active} enabled onValue={onValue} targetRef={ref} />
      );
      await act(async () => {
        renderer = create(render(true));
      });
      expect(onValue).toHaveBeenLastCalledWith(null);
      act(() => renderer?.update(render(false)));
      await act(async () => {
        renderer?.update(render(true));
      });
      expect(mockMakeImageFromView).toHaveBeenCalledTimes(2);
      expect(onValue).toHaveBeenLastCalledWith(image);
    },
  );

  test('captures lazily, disposes previous image on refresh, and disposes on unmount', async () => {
    const ref = createRef<ViewInstance | null>();
    (ref as { current: object }).current = {};
    const img1 = makeFakeImage('1');
    const img2 = makeFakeImage('2');
    let resolveSecond!: (value: unknown) => void;

    mockMakeImageFromView
      .mockResolvedValueOnce(img1)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    const onValue = jest.fn();

    await act(async () => {
      renderer = create(<Probe active cacheKey="k1" enabled onValue={onValue} targetRef={ref} />);
    });
    expect(onValue).toHaveBeenLastCalledWith(img1);

    // Refreshing cacheKey retains img1 until img2 resolves.
    await act(async () => {
      renderer!.update(<Probe active cacheKey="k2" enabled onValue={onValue} targetRef={ref} />);
    });
    expect(onValue).toHaveBeenLastCalledWith(img1);
    expect(img1.dispose).not.toHaveBeenCalled();

    await act(async () => {
      resolveSecond(img2);
    });
    expect(img1.dispose).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(img2);

    // Unmounting while active disposes img2 cleanly via ref (never via setState updater).
    act(() => {
      renderer!.unmount();
      renderer = undefined;
    });
    expect(img2.dispose).toHaveBeenCalledTimes(1);
  });

  test('disposes snapshot when deactivated', async () => {
    const ref = createRef<ViewInstance | null>();
    (ref as { current: object }).current = {};
    const img = makeFakeImage('active');
    mockMakeImageFromView.mockResolvedValueOnce(img);
    const onValue = jest.fn();

    await act(async () => {
      renderer = create(<Probe active cacheKey="k1" enabled onValue={onValue} targetRef={ref} />);
    });
    expect(onValue).toHaveBeenLastCalledWith(img);

    act(() => {
      renderer!.update(
        <Probe active={false} cacheKey="k1" enabled onValue={onValue} targetRef={ref} />,
      );
    });
    expect(img.dispose).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(null);
  });

  test('retains a warm snapshot while inactive when retainWhenInactive is true and disposes when disabled', async () => {
    const ref = createRef<ViewInstance | null>();
    (ref as { current: object }).current = {};
    const img = makeFakeImage('warm');
    mockMakeImageFromView.mockResolvedValueOnce(img);
    const onValue = jest.fn();

    await act(async () => {
      renderer = create(
        <Probe active cacheKey="k1" enabled onValue={onValue} retainWhenInactive targetRef={ref} />,
      );
    });
    expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(img);

    act(() => {
      renderer!.update(
        <Probe
          active={false}
          cacheKey="k1"
          enabled
          onValue={onValue}
          retainWhenInactive
          targetRef={ref}
        />,
      );
    });
    expect(img.dispose).not.toHaveBeenCalled();
    expect(onValue).toHaveBeenLastCalledWith(img);

    act(() => {
      renderer!.update(
        <Probe active cacheKey="k1" enabled onValue={onValue} retainWhenInactive targetRef={ref} />,
      );
    });
    expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(
        <Probe
          active={false}
          cacheKey="k1"
          enabled={false}
          onValue={onValue}
          retainWhenInactive
          targetRef={ref}
        />,
      );
    });
    expect(img.dispose).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(null);
  });

  test('returns null immediately on cacheKey change when keepPrevious is false', async () => {
    const ref = createRef<ViewInstance | null>();
    (ref as { current: object }).current = {};
    const img1 = makeFakeImage('1');
    const img2 = makeFakeImage('2');
    let resolveSecond!: (value: unknown) => void;

    mockMakeImageFromView
      .mockResolvedValueOnce(img1)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    const onValue = jest.fn();

    await act(async () => {
      renderer = create(
        <Probe
          active
          cacheKey="k1"
          enabled
          keepPrevious={false}
          onValue={onValue}
          targetRef={ref}
        />,
      );
    });
    expect(onValue).toHaveBeenLastCalledWith(img1);

    await act(async () => {
      renderer!.update(
        <Probe
          active
          cacheKey="k2"
          enabled
          keepPrevious={false}
          onValue={onValue}
          targetRef={ref}
        />,
      );
    });
    expect(onValue).toHaveBeenLastCalledWith(null);

    await act(async () => {
      resolveSecond(img2);
    });
    expect(img1.dispose).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(img2);
  });
});
