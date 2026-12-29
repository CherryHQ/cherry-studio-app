import { AnalyticsClient, type TokenUsageData } from '@cherrystudio/analytics-client';
import { loggerService } from '@logger';
import * as Application from 'expo-application';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { application } from '@/backend/core/application';
import {
  type Activatable,
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  LifecycleState,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { agentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import { aiUsageRecordService } from '@/backend/data/services/aiUsageRecord';
import { isDataCollectionConsented } from '@/shared/utils/privacyConsent';

import { localDateKey } from './analyticsActivity';
import { ANALYTICS_ORIGIN, createAnalyticsFetch } from './analyticsFetch';
import { isAnalyticsClientId, resolveClientId } from './analyticsIdentity';
import { EVENT_MAX_AGE_MS, UsageDelivery } from './UsageDelivery';

const logger = loggerService.withContext('AnalyticsService');

const APP_NAME = 'CherryStudioMobile';
/** One channel per store listing; the analytics service splits its reports on it. */
const CHANNEL = Platform.OS === 'ios' ? 'cherry-studio-ios' : 'cherry-studio-android';
/**
 * Shutdown budget, deliberately under the lifecycle manager's own 5s per-service
 * teardown ceiling so a slow drain reports as a dropped batch rather than as an
 * abandoned service stop.
 */
const DESTROY_TIMEOUT_MS = 3_000;

const CONSENT_PREFERENCE_KEYS = {
  dataCollectionEnabled: 'app.privacy.data_collection.enabled',
  policyVersion: 'app.privacy.policy_version',
} as const;

function appVersion(): string {
  // The installed binary version; an OTA manifest's `expo.version` can differ.
  return Application.nativeApplicationVersion?.trim() || '0.0.0';
}

/**
 * Anonymous product analytics: launches, daily activity, first reply, and token usage.
 *
 * Activation follows consent, not the service lifetime — the client only exists
 * while {@link isDataCollectionConsented} holds, and revoking consent destroys it
 * along with anything still queued. Every report is best effort; a failure here
 * never reaches the caller that produced the event.
 */
@Injectable('AnalyticsService')
@DependsOn(['CacheService', 'PreferenceService', 'DbService'])
@ServicePhase(Phase.PostReady)
@AppStatePolicy('continue')
export class AnalyticsService extends BaseService implements Activatable {
  private client: AnalyticsClient | null = null;
  private clientId = '';
  private usage: UsageDelivery | null = null;
  private activationReport: AnalyticsClient | null = null;
  private hasTrackedAppLaunch = false;
  private desiredEnabled = false;
  /**
   * Serializes identity changes against activation. `client_id` is a
   * request-level field, so a pairing that lands mid-activation must not swap it
   * out from under a client that is still being built.
   */
  private tail: Promise<unknown> = Promise.resolve();
  /** In-flight activity ping, so a second `active` cannot ship the day twice. */
  private activityReport: Promise<void> | null = null;

  protected override onInit(): void {
    this.registerDisposable(
      aiUsageRecordService.onInvocationsCommitted((rows) => {
        for (const row of rows) {
          if (!row.providerId || !row.modelId) continue;
          this.trackTokenUsage(
            {
              input_tokens: row.inputTokens ?? 0,
              model: row.modelId,
              output_tokens: row.outputTokens ?? 0,
              provider: row.providerId,
              source: row.sourceType === 'agent' ? 'agent' : 'chat',
            },
            row.createdAt,
          );
        }
      }),
    );
    const preference = application.get('PreferenceService');
    const refresh = () => {
      void this.refreshDesiredEnabled().catch((error) =>
        logger.warn('Could not apply the new data-collection consent', error as Error),
      );
    };
    for (const key of Object.values(CONSENT_PREFERENCE_KEYS)) {
      this.registerDisposable(preference.subscribeChange(key)(refresh));
    }
    this.registerAppStateListener(this.handleAppStateChange);
  }

  protected override async onReady(): Promise<void> {
    await this.refreshDesiredEnabled();
  }

  async onActivate(): Promise<void> {
    const version = appVersion();
    const clientId = await resolveClientId(application.get('PreferenceService'));
    this.initializationSignal?.throwIfAborted();
    await this.prepareActivation();
    this.initializationSignal?.throwIfAborted();
    if (!this.desiredEnabled) return;
    this.clientId = clientId;
    this.client = new AnalyticsClient({
      baseUrl: ANALYTICS_ORIGIN,
      channel: CHANNEL,
      clientId,
      fetch: createAnalyticsFetch(),
      headers: {
        'App-Name': APP_NAME,
        'App-Version': `v${version}`,
        'Client-Id': clientId,
        OS: Platform.OS,
        'User-Agent': `${APP_NAME}/${version} (${Platform.OS})`,
      },
      onError: (error) => logger.warn('Analytics request failed', error),
    });
    this.usage = new UsageDelivery(this.client, clientId, application.get('CacheService'));

    if (!this.hasTrackedAppLaunch) {
      this.client.trackAppLaunch({ os: Platform.OS, version });
      this.hasTrackedAppLaunch = true;
      if (AppState.currentState === 'background') void this.client.flush().catch(() => undefined);
    }
    // Deliberately not awaited: the lifecycle queues teardown and identity
    // changes behind this hook against a 5s ceiling, while the request behind it
    // can retry for the better part of a minute.
    void this.reportPendingActivation();
    void this.usage.flush();
    void this.reportDailyActivity();
  }

  async onDeactivate(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.usage?.stop();
    this.usage = null;
    if (!client) return;
    try {
      // Losing consent must discard the queue rather than ship it; teardown with
      // consent intact still gets a bounded chance to drain.
      await client.destroy({
        flush: this.desiredEnabled && this.state === LifecycleState.Stopping,
        timeoutMs: DESTROY_TIMEOUT_MS,
      });
    } catch (error) {
      logger.warn('Analytics client did not shut down cleanly', error as Error);
    }
  }

  /** Reports one provider invocation. Ignored entirely while collection is off. */
  trackTokenUsage(data: TokenUsageData, occurredAt?: number): void {
    if (!this.desiredEnabled) return;
    this.usage?.enqueue(data, occurredAt);
  }

  /** Upgrades must not count the next reply of an existing user as their first. */
  private async prepareActivation(): Promise<void> {
    const cache = application.get('CacheService');
    if (!this.desiredEnabled || cache.getPersist('analytics.activation') != null) return;
    try {
      const hasReply = await agentSessionMessageService.hasCompletedTextReply();
      if (this.desiredEnabled && !this.initializationSignal?.aborted) {
        cache.setPersist('analytics.activation', hasReply ? 'closed' : 'eligible');
      }
    } catch (error) {
      // A failed history read cannot establish eligibility. Retry on the next activation.
      logger.warn('Could not check prior successful replies', error as Error);
    }
  }

  /** The Host has committed a user-initiated, successful reply with nonempty text. */
  trackReplyCompleted(): void {
    if (!this.desiredEnabled || !this.client) return;
    const cache = application.get('CacheService');
    if (cache.getPersist('analytics.activation') !== 'eligible') return;
    cache.setPersist('analytics.activation', { clientId: this.clientId, occurredAt: Date.now() });
    void this.reportPendingActivation();
  }

  private async reportPendingActivation(): Promise<void> {
    const client = this.client;
    if (!this.desiredEnabled || !client || this.activationReport === client) return;
    try {
      const cache = application.get('CacheService');
      const pending = cache.getPersist('analytics.activation');
      if (!pending || typeof pending !== 'object') return;
      if (
        pending.clientId !== this.clientId ||
        Date.now() - pending.occurredAt > EVENT_MAX_AGE_MS
      ) {
        cache.setPersist('analytics.activation', 'closed');
        return;
      }
      this.activationReport = client;
      // A separate request confirms this reply independently of pending model usage.
      const result = await client.sendImmediate('activated', {}, new Date(pending.occurredAt));
      if (!result.success || result.count !== 1) throw new Error('Activation was not acknowledged');
      if (this.desiredEnabled && cache.getPersist('analytics.activation') === pending) {
        cache.setPersist('analytics.activation', 'closed');
      }
    } catch (error) {
      logger.warn('Could not report the first successful reply', error as Error);
    } finally {
      if (this.activationReport === client) this.activationReport = null;
    }
  }

  /**
   * Takes over the identity of the desktop this device just paired with, so one
   * user's computer and phone report as one client.
   */
  async adoptClientId(candidate: string): Promise<void> {
    if (!isAnalyticsClientId(candidate)) return;
    await this.run(async () => {
      const preference = application.get('PreferenceService');
      if ((preference.getCachedValue('app.user.id') ?? '') === candidate) return;
      // Finish the mobile batch before pairing. The SDK snapshots each event's client ID.
      await this.client?.flush().catch(() => undefined);
      await preference.set('app.user.id', candidate);
      this.client?.setClientId(candidate);
      this.clientId = candidate;
      this.usage?.stop();
      this.usage =
        this.client && this.desiredEnabled
          ? new UsageDelivery(this.client, candidate, application.get('CacheService'))
          : null;
      logger.info('Adopted the paired desktop analytics identity');
    });
  }

  private refreshDesiredEnabled(): Promise<void> {
    const { dataCollectionEnabled, policyVersion } = application
      .get('PreferenceService')
      .getMultipleCached(CONSENT_PREFERENCE_KEYS);
    const enabled = isDataCollectionConsented(dataCollectionEnabled, policyVersion);
    this.desiredEnabled = enabled;
    if (!enabled) {
      this.usage?.stop();
      this.usage = null;
      const cache = application.get('CacheService');
      cache.setPersist('analytics.pending_usage', null);
      const activation = cache.getPersist('analytics.activation');
      if (activation && activation !== 'closed') cache.setPersist('analytics.activation', null);
    }
    return this.run(async () => {
      // A quick opt-in must not cancel a queued revocation or reuse its old client.
      if (!enabled) await this.deactivate();
      else if (this.desiredEnabled) await this.activate();
    });
  }

  private readonly handleAppStateChange = (status: AppStateStatus) => {
    if (!this.desiredEnabled) return;
    if (status === 'background') {
      // Timers stop outside the foreground, so the client's own interval cannot
      // be relied on to ship what is queued.
      void this.client?.flush().catch(() => undefined);
      void this.usage?.flush();
      return;
    }
    if (status === 'active') {
      void this.reportPendingActivation();
      void this.usage?.flush();
      void this.reportDailyActivity();
    }
  };

  /** Serialized: the date is only recorded once the request lands. */
  private reportDailyActivity(): Promise<void> {
    return (this.activityReport ??= this.sendDailyActivity().finally(() => {
      this.activityReport = null;
    }));
  }

  private async sendDailyActivity(): Promise<void> {
    const client = this.client;
    if (!client) return;
    const cache = application.get('CacheService');
    const today = localDateKey(new Date());
    if (cache.getPersist('analytics.last_activity_date') === today) return;
    try {
      await client.trackAppUpdate();
      cache.setPersist('analytics.last_activity_date', today);
    } catch (error) {
      logger.warn('Could not report daily activity', error as Error);
    }
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.tail.then(operation);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
