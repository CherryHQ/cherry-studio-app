import { AppState } from 'react-native';

// Leaf import: the module root would evaluate the bundle service and its database schemas here,
// at the app's first import.
import { createDiagnosticLogWriter } from '@/backend/services/diagnostics/diagnosticRecording';
import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';
import {
  flushLogWriter,
  installLogWriter,
  loggerService,
} from '@/shared/core/logger/LoggerService';
import {
  markStartupInterrupted,
  recordStartupEvent,
} from '@/shared/core/logger/startupDiagnostics';

import { captureDiagnosticContext, onDiagnosticProfileSelected } from './diagnosticContext';

type RejectionOptions = {
  allRejections: boolean;
  onUnhandled(id: number, error: unknown): void;
  onHandled(id: number): void;
};
type ErrorHandler = (error: Error, isFatal?: boolean) => void;
type RuntimeGlobals = {
  ErrorUtils?: { getGlobalHandler(): ErrorHandler; setGlobalHandler(handler: ErrorHandler): void };
  HermesInternal?: { enablePromiseRejectionTracker?(options: RejectionOptions): void };
};

// Installed once from the app entry, ahead of router imports and database boot.
// A process-level log sink must also survive a failed/replaced ApplicationHost.
const logger = loggerService.withContext('CrashTelemetry');
try {
  if (AppState.currentState === 'background') markStartupInterrupted();
  AppState.addEventListener('change', (state) => {
    if (state === 'background') markStartupInterrupted();
    if (state !== 'active') flushLogWriter();
  });
} catch (error) {
  // Without lifecycle history this launch cannot supply a foreground-only sample.
  markStartupInterrupted();
  logger.warn('Startup lifecycle observation unavailable', { error });
}

try {
  installDiagnosticContextReader(captureDiagnosticContext);
  const writer = createDiagnosticLogWriter({ deferUntilProfile: true });
  installLogWriter(writer);
  onDiagnosticProfileSelected(() => writer.commitDeferredProfile?.());
} catch (error) {
  // Unavailable file storage must not turn diagnostic setup into a boot failure.
  logger.warn('Diagnostic file logging unavailable', { error });
}

try {
  // React Native's optional native milestones use performance.timeOrigin, not wall time.
  const timing = (
    performance as typeof performance & {
      rnStartupTiming?: {
        startTime?: number | null;
        initializeRuntimeStart?: number | null;
        executeJavaScriptBundleEntryPointStart?: number | null;
      };
    }
  ).rnStartupTiming;
  if (timing) {
    recordStartupEvent('startup.react_native.milestones', 'completed', {
      rnStartupStartMs: timing.startTime,
      rnRuntimeStartMs: timing.initializeRuntimeStart,
      rnBundleEntryStartMs: timing.executeJavaScriptBundleEntryPointStart,
    });
  }
} catch {
  // Native timing support must not become a startup dependency.
}

const runtime = globalThis as typeof globalThis & RuntimeGlobals;
const previousHandler = runtime.ErrorUtils?.getGlobalHandler();
if (previousHandler) {
  runtime.ErrorUtils?.setGlobalHandler((error, isFatal) => {
    logger.error('Uncaught JavaScript exception', error, { isFatal });
    previousHandler(error, isFatal);
  });
}

// Preserve RN's development reporting and handled-rejection behavior. Release
// Hermes has no tracker by default; recording owns the single Hermes hook and
// forwards unexpected errors to the installed crash reporter.
if (runtime.HermesInternal?.enablePromiseRejectionTracker) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- RN exposes these runtime callbacks only from this internal module.
  const defaults = require('react-native/Libraries/promiseRejectionTrackingOptions')
    .default as RejectionOptions;
  runtime.HermesInternal.enablePromiseRejectionTracker({
    allRejections: true,
    onUnhandled: (id, error) => {
      logger.error('Unhandled promise rejection', { rejectionId: id, error });
      reportAppFailure(error, {
        module: 'CrashTelemetry',
        operation: 'unhandled.rejection',
      });
      if (__DEV__) defaults.onUnhandled(id, error);
    },
    onHandled: (id) => {
      logger.warn('Promise rejection handled', { rejectionId: id });
      if (__DEV__) defaults.onHandled(id);
    },
  });
}
