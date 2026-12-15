import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useTransientValue } from '../use-transient-value';

describe('useTransientValue', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('auto-clears after durationMs and resets when resetKey changes', () => {
    let state!: ReturnType<typeof useTransientValue<string>>;
    function Probe({ resetKey }: { resetKey: string }) {
      state = useTransientValue<string>(500, resetKey);
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe resetKey="session-1" />);
    });
    expect(state.value).toBeUndefined();

    act(() => state.show('msg-1'));
    expect(state.value).toBe('msg-1');

    act(() => jest.advanceTimersByTime(499));
    expect(state.value).toBe('msg-1');

    act(() => jest.advanceTimersByTime(1));
    expect(state.value).toBeUndefined();

    act(() => state.show('msg-2'));
    expect(state.value).toBe('msg-2');
    act(() => renderer.update(<Probe resetKey="session-2" />));
    expect(state.value).toBeUndefined();

    act(() => renderer.unmount());
  });

  it('replaces the timer when feedback is repeated and clears it on unmount', () => {
    let state!: ReturnType<typeof useTransientValue<string>>;
    function Probe() {
      state = useTransientValue(500);
      return null;
    }
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });
    act(() => state.show('first'));
    act(() => jest.advanceTimersByTime(400));
    act(() => state.show('next'));
    act(() => jest.advanceTimersByTime(100));
    expect(state.value).toBe('next');
    act(() => renderer.unmount());
    expect(jest.getTimerCount()).toBe(0);
  });
});
