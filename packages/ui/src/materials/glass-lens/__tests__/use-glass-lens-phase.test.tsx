import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration } from '../../../motion';
import { useGlassLensPhase } from '../use-glass-lens-phase';

let mockReducedTransparency = false;

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  cancelAnimation: jest.fn(),
  useSharedValue: (initial: number) => {
    const React = jest.requireActual('react');
    const ref = React.useRef(null) as {
      current: { get: () => number; set: (next: number) => void } | null;
    };
    if (ref.current === null) {
      let current = initial;
      ref.current = {
        get: () => current,
        set: (next: number) => {
          current = next;
        },
      };
    }
    return ref.current;
  },
}));

describe('useGlassLensPhase', () => {
  let latest: ReturnType<typeof useGlassLensPhase>;
  let renderer: ReactTestRenderer | undefined;

  function Harness({ enabled = true, reducedMotion = false }) {
    latest = useGlassLensPhase({ enabled, reducedMotion });
    return null;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    mockReducedTransparency = false;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  test('starts idle, activates on startLens, settles on endLens, and auto-unmounts after timeout', () => {
    act(() => {
      renderer = create(<Harness />);
    });
    expect(latest.canUseLens).toBe(true);
    expect(latest.lensPhase).toBe('idle');
    expect(latest.lensActive).toBe(false);

    act(() => {
      latest.startLens();
    });
    expect(latest.lensPhase).toBe('active');
    expect(latest.lensActive).toBe(true);

    act(() => {
      latest.endLens();
    });
    expect(latest.lensPhase).toBe('settling');
    expect(latest.lensActive).toBe(true);

    act(() => {
      jest.advanceTimersByTime(duration.loupeBloom + duration.loupeSettle + 40);
    });
    expect(latest.lensPhase).toBe('idle');
    expect(latest.lensActive).toBe(false);
  });

  test('activates transiently on pulseLens', () => {
    act(() => {
      renderer = create(<Harness />);
    });
    act(() => {
      latest.pulseLens();
    });
    expect(latest.lensPhase).toBe('settling');
    expect(latest.lensActive).toBe(true);

    act(() => {
      jest.advanceTimersByTime(duration.loupeBloom + duration.loupeSettle + 40);
    });
    expect(latest.lensActive).toBe(false);
  });

  test('gates and resets immediately when reducedMotion or reducedTransparency is enabled', () => {
    act(() => {
      renderer = create(<Harness />);
    });
    act(() => {
      latest.startLens();
    });
    expect(latest.lensActive).toBe(true);

    act(() => {
      renderer!.update(<Harness reducedMotion />);
    });
    expect(latest.canUseLens).toBe(false);
    expect(latest.lensPhase).toBe('idle');
    expect(latest.lensActive).toBe(false);

    act(() => {
      renderer!.update(<Harness reducedMotion={false} />);
    });
    act(() => {
      latest.pulseLens();
    });
    expect(latest.lensActive).toBe(true);

    mockReducedTransparency = true;
    act(() => {
      renderer!.update(<Harness enabled />);
    });
    expect(latest.canUseLens).toBe(false);
    expect(latest.lensPhase).toBe('idle');
    expect(latest.lensActive).toBe(false);
  });
});
