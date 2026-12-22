import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useLoadingFeedback } from '../use-loading-feedback';

test('keeps the last settled source and cancels superseded loading indicators', () => {
  jest.useFakeTimers();
  let renderer: ReactTestRenderer | undefined;
  let visible = false;
  function Feedback({ source }: { source: string }) {
    visible = useLoadingFeedback(source);
    return null;
  }
  try {
    act(() => {
      renderer = create(<Feedback source="a" />);
    });
    expect(visible).toBe(false);
    act(() => jest.advanceTimersByTime(200));
    expect(visible).toBe(true);
    act(() => renderer?.update(<Feedback source="b" />));
    act(() => jest.advanceTimersByTime(150));
    expect(visible).toBe(false);
    act(() => renderer?.update(<Feedback source="a" />));
    expect(visible).toBe(true);
    act(() => renderer?.update(<Feedback source="b" />));
    act(() => jest.advanceTimersByTime(50));
    expect(visible).toBe(false);
    act(() => jest.advanceTimersByTime(150));
    expect(visible).toBe(true);
  } finally {
    act(() => renderer?.unmount());
    jest.useRealTimers();
  }
});
