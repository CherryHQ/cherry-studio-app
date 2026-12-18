import { RISK_CONTROLLED_SITE_IDS, type ThrottleSiteKey } from './types';

export type SiteThrottlePolicy = {
  /** Minimum delay (ms) after the previous task on the same site completes. */
  minIntervalMs: number;
  /** Upper bound for uniform random jitter (ms) added to minIntervalMs. */
  maxJitterMs: number;
  /** High-sensitivity risk-controlled site marker (Xiaohongshu, Weibo, Douyin). */
  riskControlled: boolean;
};

export const SITE_THROTTLE_POLICIES: Readonly<Record<string, SiteThrottlePolicy>> = {
  xiaohongshu: { minIntervalMs: 1_800, maxJitterMs: 1_600, riskControlled: true },
  weibo: { minIntervalMs: 1_600, maxJitterMs: 1_600, riskControlled: true },
  douyin: { minIntervalMs: 2_000, maxJitterMs: 1_800, riskControlled: true },
  x: { minIntervalMs: 800, maxJitterMs: 800, riskControlled: false },
  bilibili: { minIntervalMs: 500, maxJitterMs: 600, riskControlled: false },
  zhihu: { minIntervalMs: 400, maxJitterMs: 500, riskControlled: false },
  jike: { minIntervalMs: 500, maxJitterMs: 500, riskControlled: false },
  'wechat-mp': { minIntervalMs: 600, maxJitterMs: 600, riskControlled: false },
  reddit: { minIntervalMs: 400, maxJitterMs: 400, riskControlled: false },
  v2ex: { minIntervalMs: 300, maxJitterMs: 300, riskControlled: false },
  douban: { minIntervalMs: 700, maxJitterMs: 700, riskControlled: false },
  youtube: { minIntervalMs: 400, maxJitterMs: 400, riskControlled: false },
};

const DEFAULT_THROTTLE_POLICY: SiteThrottlePolicy = {
  minIntervalMs: 350,
  maxJitterMs: 350,
  riskControlled: false,
};

export function isRiskControlledSite(siteKey: string): boolean {
  const normalized = siteKey.trim().toLowerCase();
  return (RISK_CONTROLLED_SITE_IDS as readonly string[]).includes(normalized);
}

export function getSiteThrottlePolicy(siteKey: ThrottleSiteKey): SiteThrottlePolicy {
  const normalized = siteKey.trim().toLowerCase();
  return SITE_THROTTLE_POLICIES[normalized] ?? DEFAULT_THROTTLE_POLICY;
}

export type SerialQueueOptions = {
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  policies?: Readonly<Record<string, SiteThrottlePolicy>>;
};

export type SiteQueueSnapshot = {
  siteKey: string;
  active: boolean;
  pendingCount: number;
  lastCompletedAt: number | null;
  policy: SiteThrottlePolicy;
};

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

type SiteLane = {
  tail: Promise<void>;
  active: boolean;
  pendingCount: number;
  lastCompletedAt: number | null;
};

/**
 * Enforces single-slot serial execution per site key plus jittered spacing between requests.
 * Independent sites run concurrently; requests for the same site strictly serialize.
 */
export class PerSiteSerialQueue {
  private readonly lanes = new Map<string, SiteLane>();
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly policies: Readonly<Record<string, SiteThrottlePolicy>>;

  constructor(options?: SerialQueueOptions) {
    this.now = options?.now ?? (() => Date.now());
    this.random = options?.random ?? (() => Math.random());
    this.sleep = options?.sleep ?? defaultSleep;
    this.policies = options?.policies ?? SITE_THROTTLE_POLICIES;
  }

  getPolicy(siteKey: ThrottleSiteKey): SiteThrottlePolicy {
    const normalized = siteKey.trim().toLowerCase();
    return this.policies[normalized] ?? getSiteThrottlePolicy(normalized);
  }

  getSnapshot(siteKey: ThrottleSiteKey): SiteQueueSnapshot {
    const normalized = siteKey.trim().toLowerCase();
    const lane = this.lanes.get(normalized);
    return {
      siteKey: normalized,
      active: lane?.active ?? false,
      pendingCount: lane?.pendingCount ?? 0,
      lastCompletedAt: lane?.lastCompletedAt ?? null,
      policy: this.getPolicy(normalized),
    };
  }

  async enqueue<TResult>(
    siteKey: ThrottleSiteKey,
    task: () => Promise<TResult>,
    signal?: AbortSignal,
  ): Promise<TResult> {
    if (signal?.aborted) {
      throw signal.reason ?? new Error('Aborted');
    }

    const normalized = siteKey.trim().toLowerCase();
    const policy = this.getPolicy(normalized);
    const lane = this.getOrCreateLane(normalized);
    lane.pendingCount += 1;

    const previous = lane.tail;
    let releaseLane!: () => void;
    lane.tail = new Promise<void>((resolve) => {
      releaseLane = resolve;
    });

    try {
      await previous;
      if (signal?.aborted) {
        throw signal.reason ?? new Error('Aborted');
      }

      if (lane.lastCompletedAt !== null) {
        const clampedRandom = Math.max(0, Math.min(1, this.random()));
        const targetGapMs = policy.minIntervalMs + Math.floor(clampedRandom * policy.maxJitterMs);
        const elapsedMs = Math.max(0, this.now() - lane.lastCompletedAt);
        const waitMs = targetGapMs - elapsedMs;
        if (waitMs > 0) {
          await this.sleep(waitMs, signal);
        }
      }

      if (signal?.aborted) {
        throw signal.reason ?? new Error('Aborted');
      }

      lane.active = true;
      return await task();
    } finally {
      if (lane.active) {
        lane.lastCompletedAt = this.now();
        lane.active = false;
      }
      lane.pendingCount = Math.max(0, lane.pendingCount - 1);
      releaseLane();
    }
  }

  private getOrCreateLane(normalizedKey: string): SiteLane {
    let lane = this.lanes.get(normalizedKey);
    if (!lane) {
      lane = {
        tail: Promise.resolve(),
        active: false,
        pendingCount: 0,
        lastCompletedAt: null,
      };
      this.lanes.set(normalizedKey, lane);
    }
    return lane;
  }
}
