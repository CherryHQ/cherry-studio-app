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
const getConfirmedReducedMotion = () => motionPreference === true;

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

/**
 * Tracks the native Reduce Motion setting while mounted.
 * - `pendingValue: true` (default): treats the initial async read as reduced motion.
 * - `pendingValue: false`: stays false until native explicitly confirms reduced motion.
 * - `pendingValue: 'native'`: uses Reanimated's synchronous native snapshot until the async read
 *   completes, avoiding a redundant cold-start re-render when the confirmed value matches.
 */
export function useLiveReducedMotion(options?: { pendingValue?: boolean | 'native' }) {
  const { pendingValue = true } = options ?? {};
  const initialReducedMotion = Boolean(useReducedMotion());
  const getSnapshot =
    pendingValue === false
      ? getConfirmedReducedMotion
      : pendingValue === 'native'
        ? () => (motionPreference == null ? initialReducedMotion : motionPreference)
        : getMotionPreference;
  const preference = useSyncExternalStore(subscribeMotion, getSnapshot, getSnapshot);
  // A stale startup snapshot can guide visuals, but must never enable tap confirmation.
  if (pendingValue === false || pendingValue === 'native') return Boolean(preference);
  const waitingForNativeRead =
    preference === undefined && typeof AccessibilityInfo?.isReduceMotionEnabled === 'function';
  return preference ?? (waitingForNativeRead || initialReducedMotion);
}

/** Runs ambient motion only while its owner is active and the system allows it. */
export function useAmbientMotion(active: boolean) {
  const foreground = useSyncExternalStore(subscribeForeground, isForeground, isForeground);
  const reducedMotion = useLiveReducedMotion();
  return active && foreground && !reducedMotion;
}
