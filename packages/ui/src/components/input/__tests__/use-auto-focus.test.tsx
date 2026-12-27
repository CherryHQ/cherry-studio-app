import { createRef } from 'react';
import { type LayoutChangeEvent, Platform, type TextInputInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useAutoFocus } from '../use-auto-focus';

function layoutEvent(width: number, height: number): LayoutChangeEvent {
  return {
    nativeEvent: {
      layout: { height, width, x: 0, y: 0 },
    },
  } as LayoutChangeEvent;
}

describe('useAutoFocus', () => {
  const originalPlatformOS = Platform.OS;
  let renderer: ReactTestRenderer | undefined;
  let nextFrameId = 1;
  let scheduledFrames = new Map<number, FrameRequestCallback>();
  let rafSpy: jest.SpyInstance;
  let cancelRafSpy: jest.SpyInstance;

  function setPlatformOS(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: os,
    });
  }

  function flushAnimationFrames() {
    const callbacks = Array.from(scheduledFrames.values());
    scheduledFrames.clear();
    act(() => {
      for (const callback of callbacks) {
        callback(16);
      }
    });
  }

  beforeEach(() => {
    nextFrameId = 1;
    scheduledFrames = new Map();
    rafSpy = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = nextFrameId++;
      scheduledFrames.set(id, callback);
      return id;
    });
    cancelRafSpy = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
      if (typeof id === 'number') {
        scheduledFrames.delete(id);
      }
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    rafSpy.mockRestore();
    cancelRafSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalPlatformOS,
    });
  });

  let latestProps: ReturnType<typeof useAutoFocus> | undefined;

  function Harness({
    autoFocus,
    disabled = false,
    inputRef,
    onLayout,
  }: {
    autoFocus: boolean;
    disabled?: boolean;
    inputRef: React.RefObject<TextInputInstance | null>;
    onLayout?: (event: LayoutChangeEvent) => void;
  }) {
    latestProps = useAutoFocus({ autoFocus, disabled, inputRef, onLayout });
    return null;
  }

  test('preserves native autoFocus and caller onLayout on iOS without scheduling a frame', () => {
    setPlatformOS('ios');
    const focus = jest.fn();
    const onLayout = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;

    act(() => {
      renderer = create(<Harness autoFocus inputRef={inputRef} onLayout={onLayout} />);
    });

    expect(latestProps).toEqual({ autoFocus: true, onLayout });
    expect(rafSpy).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  test('honors a new iOS focus request without remounting or refocusing after edits', () => {
    setPlatformOS('ios');
    const focus = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;
    const show = (open: boolean, disabled = false) => (
      <Harness autoFocus={open} disabled={disabled} inputRef={inputRef} />
    );
    act(() => {
      renderer = create(show(true));
    });
    act(() => renderer!.update(show(false)));
    act(() => renderer!.update(show(true)));
    act(() => renderer!.update(show(false)));
    flushAnimationFrames();
    expect(focus).not.toHaveBeenCalled();
    act(() => renderer!.update(show(true)));
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(show(true, true)));
    act(() => renderer!.update(show(true)));
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  test('does not reuse a positive Android layout after a retained field has collapsed', () => {
    setPlatformOS('android');
    const focus = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;
    act(() => {
      renderer = create(<Harness autoFocus={false} inputRef={inputRef} />);
    });
    act(() => latestProps?.onLayout?.(layoutEvent(240, 48)));
    act(() => latestProps?.onLayout?.(layoutEvent(240, 0)));
    act(() => renderer!.update(<Harness autoFocus inputRef={inputRef} />));
    flushAnimationFrames();
    expect(focus).not.toHaveBeenCalled();
    act(() => latestProps?.onLayout?.(layoutEvent(240, 48)));
    act(() => latestProps?.onLayout?.(layoutEvent(0, 0)));
    flushAnimationFrames();
    expect(focus).not.toHaveBeenCalled();
    act(() => latestProps?.onLayout?.(layoutEvent(240, 48)));
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  test('waits for non-zero Android layout before scheduling focus on the next frame', () => {
    setPlatformOS('android');
    const focus = jest.fn();
    const onLayout = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;

    act(() => {
      renderer = create(<Harness autoFocus inputRef={inputRef} onLayout={onLayout} />);
    });

    expect(latestProps?.autoFocus).toBe(false);
    expect(rafSpy).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();

    // A detached 0x0 initial layout must not trigger premature focus.
    const zeroEvent = layoutEvent(0, 0);
    act(() => latestProps?.onLayout?.(zeroEvent));
    expect(onLayout).toHaveBeenCalledWith(zeroEvent);
    expect(rafSpy).not.toHaveBeenCalled();

    const measuredEvent = layoutEvent(320, 44);
    act(() => latestProps?.onLayout?.(measuredEvent));
    expect(onLayout).toHaveBeenCalledWith(measuredEvent);
    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();

    flushAnimationFrames();

    expect(focus).toHaveBeenCalledTimes(1);
  });

  test('cancels a pending Android autoFocus frame on unmount', () => {
    setPlatformOS('android');
    const focus = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;

    act(() => {
      renderer = create(<Harness autoFocus inputRef={inputRef} />);
    });
    act(() => latestProps?.onLayout?.(layoutEvent(320, 44)));

    act(() => renderer!.unmount());
    renderer = undefined;

    expect(cancelRafSpy).toHaveBeenCalledTimes(1);
    flushAnimationFrames();
    expect(focus).not.toHaveBeenCalled();
  });

  test('respects disabled state and does not steal focus again after toggling disabled', () => {
    setPlatformOS('android');
    const focus = jest.fn();
    const inputRef = createRef<TextInputInstance>();
    inputRef.current = { focus } as unknown as TextInputInstance;

    act(() => {
      renderer = create(<Harness autoFocus disabled inputRef={inputRef} />);
    });
    act(() => latestProps?.onLayout?.(layoutEvent(320, 44)));
    flushAnimationFrames();
    expect(focus).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(<Harness autoFocus disabled={false} inputRef={inputRef} />);
    });
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(1);

    // Toggling disabled later (for example while submitting) must not re-focus the field.
    act(() => {
      renderer!.update(<Harness autoFocus disabled inputRef={inputRef} />);
    });
    act(() => {
      renderer!.update(<Harness autoFocus disabled={false} inputRef={inputRef} />);
    });
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(1);

    // Resetting autoFocus false -> true allows a reusable surface to focus again.
    act(() => {
      renderer!.update(<Harness autoFocus={false} disabled={false} inputRef={inputRef} />);
    });
    act(() => {
      renderer!.update(<Harness autoFocus disabled={false} inputRef={inputRef} />);
    });
    flushAnimationFrames();
    expect(focus).toHaveBeenCalledTimes(2);
  });
});
