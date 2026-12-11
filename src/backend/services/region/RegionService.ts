import { loggerService } from '@logger';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { z } from 'zod';

import {
  AppStatePolicy,
  BaseService,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';

import {
  configOrigin,
  NetworkRegionSchema,
  requestConfigServiceResolve,
  type NetworkRegion,
} from './configServiceResolve';

const logger = loggerService.withContext('RegionService');
const FAILURE_RETRY_BACKOFF_MS = 30 * 1_000;
const ResolveRegionSchema = z.object({ region: NetworkRegionSchema });

/** Shared cold-start egress detection via Config Service, independent of data-collection consent. */
@Injectable('RegionService')
@ServicePhase(Phase.Gate)
@AppStatePolicy('not-applicable')
export class RegionService extends BaseService {
  private resolvedRegion: NetworkRegion | undefined;
  private inflight: Promise<NetworkRegion | null> | undefined;
  private retryAfter = 0;
  private readonly controller = new AbortController();

  protected override onInit(signal?: AbortSignal): void {
    const abort = () => this.controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    this.registerDisposable(() => signal?.removeEventListener('abort', abort));
    if (signal?.aborted) abort();
  }

  /**
   * Resolves the egress region (`CN` or `GLOBAL`), pinning the first successful cold-start
   * result for the rest of the session while allowing a backed-off retry if detection failed.
   */
  getRegion(): Promise<NetworkRegion | null> {
    this.controller.signal.throwIfAborted();
    if (this.resolvedRegion) return Promise.resolve(this.resolvedRegion);
    if (this.inflight) return this.inflight;
    if (Date.now() < this.retryAfter) return Promise.resolve(null);

    this.inflight = this.detectRegion().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async detectRegion(): Promise<NetworkRegion | null> {
    const origin = configOrigin(Constants.expoConfig?.extra?.configServiceOrigin);
    const platform = Platform.OS;
    if (!origin || (platform !== 'ios' && platform !== 'android')) return null;

    const { signal } = this.controller;
    try {
      const { data, status } = await requestConfigServiceResolve(origin, platform, {
        signal,
        timeoutMs: 5_000,
      });
      if (status !== 200) {
        throw new Error(`Unexpected Config Service status: ${status}`);
      }
      signal.throwIfAborted();
      const { region } = ResolveRegionSchema.parse(data);
      this.resolvedRegion = region;
      this.retryAfter = 0;
      return region;
    } catch (error) {
      signal.throwIfAborted();
      this.retryAfter = Date.now() + FAILURE_RETRY_BACKOFF_MS;
      logger.warn('Config Service region unavailable; keeping the region unknown', { error });
      return null;
    }
  }

  protected override async onStop(): Promise<void> {
    this.controller.abort();
    await this.inflight?.catch(() => {});
    this.inflight = undefined;
    this.resolvedRegion = undefined;
    this.retryAfter = 0;
  }
}
