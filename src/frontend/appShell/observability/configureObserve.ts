import { requireOptionalNativeModule } from 'expo';

import { recordStartupEvent } from '@/shared/core/logger/startupDiagnostics';

import { getReportingPolicy } from './reportingPolicy';

// A non-production binary has no Observe module. Never evaluate the SDK entry in that case.
export const observe = requireOptionalNativeModule('ExpoObserve')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native dependency
    (require('expo-observe') as typeof import('expo-observe'))
  : null;

// Configure before screens mount: useObserve requires a stable Router integration flag.
export function configureObserve() {
  if (!observe) return;
  const policy = getReportingPolicy('observe');
  observe.Observe.configure({
    environment: policy.environment,
    dispatchingEnabled: policy.enabled,
    dispatchInDebug: false,
    integrations: {
      'expo-router': {
        // Router records focus before callback screens can remove their query parameters.
        filteredParams: [
          'anonymous_device_id',
          'code',
          'error',
          'hash',
          'iss',
          'nonce',
          'request_id',
          'state',
        ],
      },
    },
  });
}

export function recordStartupChatInputReady(readyAt: number) {
  const elapsedMs = recordStartupEvent('startup.chat_input.ready', 'completed', {}, readyAt);
  if (!observe || !getReportingPolicy('observe').enabled) return;
  try {
    observe.Observe.logEvent('startup.chat_input.ready', { attributes: { elapsedMs } });
  } catch {
    // Telemetry is best effort, including when the native module is unavailable.
  }
}
