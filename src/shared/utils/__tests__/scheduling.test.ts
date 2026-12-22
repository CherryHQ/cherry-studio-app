import { createScheduledFlush, getStreamingTextIntervalMs } from '../scheduling';

describe('createScheduledFlush', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('counts idle time towards the next interval instead of adding network and timer delays', () => {
    const run = jest.fn();
    const flush = createScheduledFlush(run);
    flush.schedule(0);
    jest.advanceTimersByTime(40);
    flush.schedule(50);
    jest.advanceTimersByTime(9);
    expect(run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(200);
    flush.schedule(50);
    jest.advanceTimersByTime(0);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('bounds sustained bursts and publishes immediately after a stall even for very long text', () => {
    let received = 600_000;
    const published: number[] = [];
    const flush = createScheduledFlush(() => published.push(received));
    flush.markFlushed();
    const append = () => {
      flush.schedule(getStreamingTextIntervalMs(received));
      received++;
    };
    for (let burst = 0; burst < 8; burst++) {
      for (let i = 0; i < 125; i++) append();
      jest.advanceTimersByTime(12);
    }
    expect(published).toEqual([600_500, 601_000]);
    jest.advanceTimersByTime(250);
    append();
    jest.advanceTimersByTime(0);
    expect(published).toEqual([600_500, 601_000, 601_001]);
    expect(flush.isScheduled()).toBe(false);
  });

  it('never postpones the deadline and supports cancel', () => {
    const run = jest.fn();
    const flush = createScheduledFlush(run);

    expect(flush.isScheduled()).toBe(false);
    flush.schedule(100);
    expect(flush.isScheduled()).toBe(true);

    jest.advanceTimersByTime(60);
    flush.schedule(500);
    jest.advanceTimersByTime(40);
    expect(run).toHaveBeenCalledTimes(1);
    expect(flush.isScheduled()).toBe(false);

    flush.schedule(100);
    flush.cancel();
    expect(flush.isScheduled()).toBe(false);
    jest.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('coalesces opening bursts and lets them preempt a slow pending update', () => {
    const run = jest.fn();
    const flush = createScheduledFlush(run);
    flush.schedule(500);
    jest.advanceTimersByTime(10);
    flush.schedule(0);
    flush.schedule(0);
    expect(run).not.toHaveBeenCalled();
    jest.advanceTimersByTime(0);
    expect(run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
