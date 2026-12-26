import { loggerService } from '@logger';

import { installAppFailureReporter } from '@/shared/core/logger/appFailureReporting';

import { getCrashReporting, type CrashReportingStatus } from '../../../../modules/crash-reporting';
import policy from '../../../../modules/crash-reporting/reportingPolicy.json';
import { getReportingPolicy } from './reportingPolicy';
import {
  isExpectedSentryError,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sentryEventKey,
  sentryIdentifier,
} from './sentryEvent';

// Bump when the displayed collection scope changes. Previous grants then stop authorizing reports.
export const SENTRY_CONSENT_VERSION = policy.consentVersion;

type SentryConsentStatus = CrashReportingStatus & { available: boolean };
type SentryRuntime = { dsn: string | undefined; environment: string; isProduction: boolean };

const logger = loggerService.withContext('Sentry');
let status: SentryConsentStatus = { enabled: false, active: false, available: false };
const listeners = new Set<() => void>();
let nativeReporting: ReturnType<typeof getCrashReporting> = null;
let runtime: SentryRuntime = { dsn: undefined, environment: '', isProduction: false };
let removeErrorReporter: (() => void) | undefined;
let javaScriptReportingInitialized = false;
let javaScriptReportingAttempted = false;
let configureGeneration = 0;
// A JS runtime sends each error once: the quota counts every event, and repeats from loops,
// list rows, or retries add no signal.
const reportedEvents = new Set<string>();

function getSentry(): typeof import('@sentry/react-native') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- evaluate the SDK only after crash reporting is authorized
  return require('@sentry/react-native');
}

export function recordSentryBreadcrumb(code: string): void {
  if (!status.active || !policy.breadcrumbCodes.includes(code)) return;
  try {
    // RN SDK 7.11 synchronizes isolation-scope breadcrumbs to native during init.
    getSentry().addBreadcrumb({ category: 'app.diagnostic', message: code, level: 'info' });
  } catch {
    // Diagnostics must not interrupt startup or navigation.
  }
}

export function getSentryConsentStatus(): SentryConsentStatus {
  return status;
}

export function subscribeSentryConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publishStatus(next: SentryConsentStatus) {
  // Native may report an active SDK in any build; JavaScript only treats production as active.
  const active = runtime.isProduction && next.active;
  if (
    next.enabled === status.enabled &&
    active === status.active &&
    next.available === status.available
  )
    return;
  status = { enabled: next.enabled, active, available: next.available };
  listeners.forEach((listener) => listener());
}

function pauseJavaScriptReporting() {
  removeErrorReporter?.();
  removeErrorReporter = undefined;
  if (!javaScriptReportingInitialized && !javaScriptReportingAttempted) return;
  const Sentry = getSentry();
  const client = Sentry.getClient();
  if (client) client.getOptions().enabled = false;
  Sentry.getCurrentScope().clearBreadcrumbs();
  Sentry.getIsolationScope().clearBreadcrumbs();
}

export async function setSentryConsent(enabled: boolean): Promise<void> {
  if (!nativeReporting) throw new Error('Native crash reporting is unavailable');
  const previousEnabled = status.enabled;
  if (!enabled) {
    // Close the JS gate synchronously, before crossing the native bridge or touching disk.
    pauseJavaScriptReporting();
    publishStatus({ ...status, enabled: false, active: false });
  }
  try {
    const next = await nativeReporting.setConsent(enabled);
    publishStatus({ ...next, available: true });
    if (status.active) resumeJavaScriptReporting();
  } catch (error) {
    // A failed bridge call must not reopen the JS gate after a disable request.
    if (enabled) publishStatus({ ...nativeReporting.getStatus(), available: true });
    else publishStatus({ ...status, enabled: previousEnabled, active: false });
    throw error;
  }
}

/**
 * Install JS capture synchronously when native startup has already established a current grant.
 * Older clients fall back to asynchronous native configuration and remain closed until it answers.
 */
export function configureSentry(): Promise<void> {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  const reporting = getReportingPolicy('sentry');
  if (reporting.enabled && !dsn) {
    logger.warn('Sentry configuration is unavailable', { code: 'sentry.missing_dsn' });
  }
  runtime = {
    dsn,
    environment: reporting.environment,
    isProduction: reporting.enabled && Boolean(dsn),
  };
  const generation = ++configureGeneration;

  pauseJavaScriptReporting();
  nativeReporting = null;
  publishStatus({ enabled: false, active: false, available: false });

  let native: ReturnType<typeof getCrashReporting>;
  try {
    native = getCrashReporting();
    if (!native) {
      if (runtime.isProduction) {
        logger.warn('Sentry configuration is unavailable', { code: 'sentry.native_unavailable' });
      }
      return Promise.resolve();
    }
    const current = native.getStatus();
    if (current.initialization === 'failed') {
      logger.warn('Sentry initialization failed', { code: 'sentry.native_startup_failed' });
    }
    if (current.consentVersion === SENTRY_CONSENT_VERSION && current.initialization === 'ready') {
      nativeReporting = native;
      publishStatus({ ...current, available: true });
      if (status.active) resumeJavaScriptReporting();
    }
  } catch {
    logger.warn('Sentry configuration is unavailable', { code: 'sentry.native_status_failed' });
    return Promise.resolve();
  }

  return Promise.resolve()
    .then(() => {
      return native
        .configure(dsn ?? '', runtime.isProduction, SENTRY_CONSENT_VERSION)
        .then((next) => {
          // A JS reload may have started a newer configuration while this one was pending.
          if (generation !== configureGeneration) return;
          nativeReporting = native;
          publishStatus({ ...next, available: true });
          if (next.initialization === 'failed') {
            logger.warn('Sentry initialization failed', { code: 'sentry.native_init_failed' });
          }
          if (status.active) resumeJavaScriptReporting();
        });
    })
    .catch(() => {
      if (generation !== configureGeneration) return;
      pauseJavaScriptReporting();
      publishStatus({ enabled: false, active: false, available: false });
      nativeReporting = null;
      logger.warn('Sentry configuration failed', { code: 'sentry.native_configure_failed' });
    });
}

function resumeJavaScriptReporting() {
  try {
    initializeJavaScriptReporting();
  } catch {
    // The native SDK may still be running, but JS capture did not become ready.
    logger.warn('Sentry initialization failed', {
      code: 'sentry.javascript_init_failed',
      reasonCode: status.active ? 'native_active' : 'native_inactive',
    });
    pauseJavaScriptReporting();
    publishStatus({ ...status, active: false });
  }
}

function initializeJavaScriptReporting() {
  const Sentry = getSentry();
  if (javaScriptReportingInitialized) {
    const client = Sentry.getClient();
    if (!client) throw new Error('Sentry client unavailable');
    client.getOptions().enabled = true;
  } else {
    javaScriptReportingAttempted = true;
    Sentry.init({
      dsn: runtime.dsn,
      enabled: true,
      enableNative: true,
      enableNativeCrashHandling: true,
      // CrashReporting initialized both native SDKs with their own consent and filtering callbacks.
      autoInitializeNativeSdk: false,
      environment: runtime.environment,
      sendDefaultPii: false,
      sendClientReports: false,
      enableAutoSessionTracking: false,
      enableAutoPerformanceTracing: false,
      enableAppStartTracking: false,
      enableNativeFramesTracking: false,
      enableStallTracking: false,
      enableLogs: false,
      tracePropagationTargets: [],
      maxBreadcrumbs: policy.maxBreadcrumbs,
      beforeBreadcrumb: sanitizeSentryBreadcrumb,
      defaultIntegrations: false,
      integrations: [
        // diagnosticRecording owns Hermes promise rejection tracking so local logs and Sentry share one hook.
        Sentry.reactNativeErrorHandlersIntegration({ onunhandledrejection: false }),
        Sentry.nativeLinkedErrorsIntegration(),
        Sentry.inboundFiltersIntegration(),
        Sentry.functionToStringIntegration(),
        Sentry.nativeReleaseIntegration(),
        Sentry.deviceContextIntegration(),
        // Attributes events to the running OTA group; also copied to the native scope.
        Sentry.expoContextIntegration(),
        Sentry.sdkInfoIntegration(),
        Sentry.createReactNativeRewriteFrames(),
        // Must follow the rewrite so the canonical bundle filename is in place.
        Sentry.debugMetaIntegration(),
      ],
      beforeSend: (event, hint) => {
        if (!status.active || isExpectedSentryError(hint.originalException, event)) return null;
        const clean = sanitizeSentryEvent(event, hint.originalException);
        if (!clean) return null;
        const key = sentryEventKey(clean);
        if (reportedEvents.has(key)) return null;
        reportedEvents.add(key);
        return clean;
      },
    });

    const client = Sentry.getClient();
    if (!client) throw new Error('Sentry client unavailable');
    // Envelopes can carry attachments independently of beforeSend's event payload.
    client.on('beforeEnvelope', (envelope) => {
      envelope[1] = envelope[1].filter(
        ([header]) => status.active && header.type === 'event',
      ) as (typeof envelope)[1];
    });
    javaScriptReportingInitialized = true;
    recordSentryBreadcrumb('startup.javascript');
  }

  removeErrorReporter?.();
  removeErrorReporter = installAppFailureReporter((error, context) => {
    if (!status.active || isExpectedSentryError(error)) return;
    Sentry.captureException(error, {
      tags: {
        module: sentryIdentifier(context.module),
        operation: sentryIdentifier(context.operation),
      },
    });
  });
}
