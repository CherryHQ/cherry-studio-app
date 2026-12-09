import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

const foregroundListeners = new Set<() => void>();
const motionListeners = new Set<() => void>();
let foregroundSubscription: ReturnType<typeof AppState.addEventListener> | undefined;
let motionSubscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;
let motionPreference: boolean | null | undefined;
let motionReadId = 0;

const isForeground = () => AppState?.currentState === 'active';
const getMotionPreference = () => motionPreference;

function subscribeForeground(listener: () => void) {
  foregroundListeners.add(listener);
  if (!foregroundSubscription && AppState?.isAvailable !== false) {
    foregroundSubscription = AppState?.addEventListener?.('change', () => {
      for (const notify of foregroundListeners) notify();
    });
  }
  return () => {
    foregroundListeners.delete(listener);
    if (foregroundListeners.size === 0) {
      foregroundSubscription?.remove();
      foregroundSubscription = undefined;
    }
  };
}

function updateMotionPreference(enabled: boolean | null) {
  if (motionPreference === enabled) return;
  motionPreference = enabled;
  for (const notify of motionListeners) notify();
}

function subscribeMotion(listener: () => void) {
  motionListeners.add(listener);
  if (motionListeners.size === 1) {
    const readId = ++motionReadId;
    motionSubscription = AccessibilityInfo?.addEventListener?.(
      'reduceMotionChanged',
      updateMotionPreference,
    );
    const finishRead = (enabled: boolean | null) => {
      if (motionReadId === readId && motionPreference === undefined)
        updateMotionPreference(enabled);
    };
    const read = AccessibilityInfo?.isReduceMotionEnabled?.();
    if (read) void read.then(finishRead, () => finishRead(null));
    else finishRead(null);
  }
  return () => {
    motionListeners.delete(listener);
    if (motionListeners.size === 0) {
      motionSubscription?.remove();
      motionSubscription = undefined;
      motionPreference = undefined;
      motionReadId += 1;
    }
  };
}

/** Tracks the native setting while mounted, defaulting to reduced motion during the first read. */
export function useLiveReducedMotion(options?: { pendingValue?: boolean }) {
  const { pendingValue = true } = options ?? {};
  const initialReducedMotion = useReducedMotion();
  const preference = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    getMotionPreference,
  );
  // A stale startup snapshot can guide visuals, but must never enable tap confirmation.
  if (!pendingValue) return preference === true;
  const waitingForNativeRead =
    preference === undefined && typeof AccessibilityInfo?.isReduceMotionEnabled === 'function';
  return preference ?? (waitingForNativeRead || Boolean(initialReducedMotion));
}

/** Tracks whether the app is currently in the foreground via a shared AppState listener. */
export function useAppForeground() {
  return useSyncExternalStore(subscribeForeground, isForeground, isForeground);
}

/** Runs ambient motion only while its owner is active and the system allows it. */
export function useAmbientMotion(active: boolean) {
  const foreground = useAppForeground();
  const reducedMotion = useLiveReducedMotion();
  return active && foreground && !reducedMotion;
}
