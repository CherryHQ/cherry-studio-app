import { getSiteThrottlePolicy, isRiskControlledSite, PerSiteSerialQueue } from '../serialQueue';

describe('PerSiteSerialQueue', () => {
  it('marks xiaohongshu, weibo, and douyin as risk-controlled with elevated jittered intervals', () => {
    for (const site of ['xiaohongshu', 'weibo', 'douyin'] as const) {
      expect(isRiskControlledSite(site)).toBe(true);
      const policy = getSiteThrottlePolicy(site);
      expect(policy.riskControlled).toBe(true);
      expect(policy.minIntervalMs).toBeGreaterThanOrEqual(1_600);
      expect(policy.maxJitterMs).toBeGreaterThanOrEqual(1_600);
    }
    expect(isRiskControlledSite('v2ex')).toBe(false);
  });

  it('serializes same-site tasks strictly (single-slot) and applies base + jitter delay', async () => {
    let clock = 10_000;
    const sleeps: number[] = [];
    const queue = new PerSiteSerialQueue({
      now: () => clock,
      random: () => 0.5,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    const events: string[] = [];
    const first = queue.enqueue('xiaohongshu', async () => {
      events.push('start-1');
      clock += 100;
      events.push('end-1');
      return 1;
    });
    const second = queue.enqueue('xiaohongshu', async () => {
      events.push('start-2');
      clock += 50;
      events.push('end-2');
      return 2;
    });

    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    // xiaohongshu: 1800ms base + floor(0.5 * 1600) = 2600ms
    expect(sleeps).toEqual([2_600]);
  });

  it('allows independent sites to run concurrently without blocking each other', async () => {
    const queue = new PerSiteSerialQueue({
      sleep: async () => {},
    });

    let releaseXhs!: () => void;
    const xhsHold = new Promise<void>((resolve) => {
      releaseXhs = resolve;
    });

    const order: string[] = [];
    const xhsPromise = queue.enqueue('xiaohongshu', async () => {
      order.push('xhs-start');
      await xhsHold;
      order.push('xhs-end');
    });
    const zhihuPromise = queue.enqueue('zhihu', async () => {
      order.push('zhihu-done');
    });

    await zhihuPromise;
    expect(order).toEqual(['xhs-start', 'zhihu-done']);

    releaseXhs();
    await xhsPromise;
    expect(order).toEqual(['xhs-start', 'zhihu-done', 'xhs-end']);
  });

  it('cancels a waiting task on AbortSignal without wedging later tasks in the same lane', async () => {
    let clock = 0;
    const queue = new PerSiteSerialQueue({
      now: () => clock,
      random: () => 0,
      sleep: async (ms, signal) => {
        if (signal?.aborted) throw signal.reason ?? new Error('Aborted');
        clock += ms;
      },
    });

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = queue.enqueue('weibo', async () => {
      await firstGate;
      return 'first';
    });

    const abortController = new AbortController();
    const second = queue.enqueue('weibo', async () => 'second', abortController.signal);
    const third = queue.enqueue('weibo', async () => 'third');

    abortController.abort(new Error('user cancelled'));
    releaseFirst();

    await expect(first).resolves.toBe('first');
    await expect(second).rejects.toThrow('user cancelled');
    await expect(third).resolves.toBe('third');
    expect(queue.getSnapshot('weibo').pendingCount).toBe(0);
  });
});
