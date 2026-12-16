import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

const transparencyListeners = new Set<() => void>();
let transparencySubscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;
let transparencyPreference: boolean | null | undefined;
let transparencyReadId = 0;

const getTransparencyPreference = () => transparencyPreference;

function updateTransparencyPreference(enabled: boolean | null) {
  if (transparencyPreference === enabled) return;
  transparencyPreference = enabled;
  for (const notify of transparencyListeners) notify();
}

function subscribeTransparency(listener: () => void) {
  transparencyListeners.add(listener);
  if (transparencyListeners.size === 1) {
    if (Platform.OS !== 'ios') {
      updateTransparencyPreference(false);
    } else {
      const readId = ++transparencyReadId;
      const addListener = AccessibilityInfo?.addEventListener as
        | ((
            eventName: string,
            handler: (enabled: boolean) => void,
          ) => ReturnType<typeof AccessibilityInfo.addEventListener>)
        | undefined;
      transparencySubscription = addListener?.(
        'reduceTransparencyChanged',
        updateTransparencyPreference,
      );
      const finishRead = (enabled: boolean | null) => {
        if (transparencyReadId === readId && transparencyPreference === undefined) {
          updateTransparencyPreference(enabled);
        }
      };
      const readFn = (
        AccessibilityInfo as typeof AccessibilityInfo & {
          isReduceTransparencyEnabled?: () => Promise<boolean>;
        }
      )?.isReduceTransparencyEnabled;
      const read = readFn?.();
      if (read) void read.then(finishRead, () => finishRead(false));
      else finishRead(false);
    }
  }
  return () => {
    transparencyListeners.delete(listener);
    if (transparencyListeners.size === 0) {
      transparencySubscription?.remove();
      transparencySubscription = undefined;
      transparencyPreference = undefined;
      transparencyReadId += 1;
    }
  };
}

/**
 * Tracks the iOS Reduce Transparency accessibility preference while mounted.
 * Returns `false` on platforms without a native Reduce Transparency OS query/event.
 */
export function useLiveReducedTransparency(): boolean {
  const preference = useSyncExternalStore(
    subscribeTransparency,
    getTransparencyPreference,
    getTransparencyPreference,
  );
  return Boolean(preference);
}
