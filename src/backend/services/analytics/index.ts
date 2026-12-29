import { AnalyticsClient } from '@cherrystudio/analytics-client';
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
import { aiUsageRecordService } from '@/backend/data/services/aiUsageRecord';
import { openAnalyticsTx, revokeAnalyticsTx } from '@/backend/data/services/analyticsOutbox';
import { isDataCollectionConsented } from '@/shared/utils/privacyConsent';

import { localDateKey } from './analyticsActivity';
import { AnalyticsDelivery } from './AnalyticsDelivery';
import { ANALYTICS_ORIGIN, createAnalyticsFetch } from './analyticsFetch';
import { isAnalyticsClientId, resolveClientId } from './analyticsIdentity';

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
  private delivery: AnalyticsDelivery | null = null;

  get currentConsentId(): string | undefined {
    return this.desiredEnabled ? this.delivery?.consentId : undefined;
  }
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
      aiUsageRecordService.onInvocationsCommitted(() => {
        void this.delivery?.usage();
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
    const consentId = await this.openOutbox(clientId);
    this.initializationSignal?.throwIfAborted();
    if (!this.desiredEnabled) return;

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
    this.delivery = consentId
      ? new AnalyticsDelivery(this.client, consentId, application.get('DbService'))
      : null;

    if (!this.hasTrackedAppLaunch) {
      this.client.trackAppLaunch({ os: Platform.OS, version });
      this.hasTrackedAppLaunch = true;
      if (AppState.currentState === 'background') void this.client.flush().catch(() => undefined);
    }
    // Deliberately not awaited: the lifecycle queues teardown and identity
    // changes behind this hook against a 5s ceiling, while the request behind it
    // can retry for the better part of a minute.
    void this.delivery?.activation();
    void this.delivery?.usage();
    void this.reportDailyActivity();
  }

  async onDeactivate(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.delivery?.stop();
    this.delivery = null;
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

  private async openOutbox(clientId: string) {
    try {
      return await application.get('DbService').withWriteTx((tx) => openAnalyticsTx(tx, clientId));
    } catch (error) {
      logger.warn('Could not initialize pending analytics', error as Error);
      return undefined;
    }
  }

  /** The successful reply and any pending activation are already committed together. */
  trackReplyCompleted(): void {
    void this.delivery?.activation();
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
      this.delivery?.stop();
      this.delivery = null;
      this.client?.setClientId(candidate);
      if (this.client && this.desiredEnabled) {
        const consentId = await this.openOutbox(candidate);
        if (consentId && this.desiredEnabled)
          this.delivery = new AnalyticsDelivery(
            this.client,
            consentId,
            application.get('DbService'),
          );
      }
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
      this.delivery?.stop();
      this.delivery = null;
    }
    return this.run(async () => {
      // A quick opt-in must not cancel a queued revocation or reuse its old client.
      if (!enabled) {
        await this.deactivate();
        await application.get('DbService').withWriteTx(revokeAnalyticsTx);
      } else if (this.desiredEnabled) await this.activate();
    });
  }

  private readonly handleAppStateChange = (status: AppStateStatus) => {
    if (!this.desiredEnabled) return;
    if (status === 'background') {
      // Timers stop outside the foreground, so the client's own interval cannot
      // be relied on to ship what is queued.
      void this.client?.flush().catch(() => undefined);
      void this.delivery?.usage();
      return;
    }
    if (status === 'active') {
      void this.delivery?.activation();
      void this.delivery?.usage();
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
