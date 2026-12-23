import { duration } from '../motion/tokens';

/**
 * Package-internal closed vocabulary for route transitions.
 * Layouts and screens consume `useStackAppearance()` and `routeOptions` instead of calling this
 * resolver directly, so platform capability, gesture priority, and Reduce Motion stay unified.
 *
 * Note on durations: `react-native-screens` honors `animationDuration` on iOS only. Android
 * ignores `setTransitionDuration` and uses its built-in XML resources (`rns_fade_in`: 150ms,
 * `rns_fade_from_bottom`: 350ms enter / `rns_fade_to_bottom`: 250ms exit,
 * `rns_slide_in_from_right`: system `config_mediumAnimTime`).
 */
export type RouteTransitionRole =
  | 'drill'
  | 'peer'
  | 'step'
  | 'search'
  | 'hostOverlay'
  | 'instant'
  | 'adaptivePanel';

export type RouteTransitionContext = {
  /** Platform OS string (`'ios'`, `'android'`, `'web'`, etc.). */
  os: string;
  /** Whether the user has Reduce Motion enabled. */
  reducedMotion: boolean;
  /** Wide-rail posture for adaptive panels (`settings`, `scheduled-tasks`). */
  wide?: boolean;
  /** Disables interactive dismissal gestures (e.g., expired auth gate). */
  locked?: boolean;
};

export const ROUTE_TRANSITION_DURATION_MS = duration.base;
export const ROUTE_TRANSITION_FAST_DURATION_MS = duration.fast;
export const ROUTE_TRANSITION_PEER_DURATION_MS = duration.selectionExit;
export const ROUTE_TRANSITION_SETTLE_DELAY_MS = duration.base + 16;

export type DrillRouteTransition = {
  readonly animation: 'default' | 'fade' | 'slide_from_right';
  readonly animationDuration?: number;
  readonly animationTypeForReplace: 'push';
};

export type PeerRouteTransition = {
  readonly animation: 'fade' | 'none';
  readonly animationDuration?: number;
  readonly animationTypeForReplace: 'push';
  readonly gestureEnabled: false;
};

export type StepRouteTransition = {
  readonly animation: 'none' | 'fade';
  readonly animationDuration?: number;
  readonly animationTypeForReplace: 'push';
  readonly gestureEnabled: false;
};

export type SearchRouteTransition = {
  readonly animation: 'fade' | 'fade_from_bottom';
  readonly animationDuration?: number;
  readonly gestureEnabled: true;
  readonly presentation: 'card' | 'transparentModal';
};

export type HostOverlayRouteTransition = {
  readonly animation: 'none';
  readonly contentStyle: { readonly backgroundColor: 'transparent' };
  readonly gestureEnabled: false;
  readonly headerShown: false;
  readonly presentation: 'transparentModal';
};

export type InstantRouteTransition = {
  readonly animation: 'none';
  readonly gestureEnabled?: false;
  readonly headerShown: false;
};

export type AdaptivePanelRouteTransition = {
  readonly animation: 'default' | 'fade' | 'none' | 'slide_from_right';
  readonly animationDuration?: number;
  readonly animationTypeForReplace: 'push';
  readonly gestureEnabled: boolean;
  readonly headerShown: false;
};

export type ResolvedRouteTransition =
  | DrillRouteTransition
  | PeerRouteTransition
  | StepRouteTransition
  | SearchRouteTransition
  | HostOverlayRouteTransition
  | InstantRouteTransition
  | AdaptivePanelRouteTransition;

export function resolveRouteTransition(
  role: 'drill',
  context: RouteTransitionContext,
): DrillRouteTransition;
export function resolveRouteTransition(
  role: 'peer',
  context: RouteTransitionContext,
): PeerRouteTransition;
export function resolveRouteTransition(
  role: 'step',
  context: RouteTransitionContext,
): StepRouteTransition;
export function resolveRouteTransition(
  role: 'search',
  context: RouteTransitionContext,
): SearchRouteTransition;
export function resolveRouteTransition(
  role: 'hostOverlay',
  context: RouteTransitionContext,
): HostOverlayRouteTransition;
export function resolveRouteTransition(
  role: 'instant',
  context: RouteTransitionContext,
): InstantRouteTransition;
export function resolveRouteTransition(
  role: 'adaptivePanel',
  context: RouteTransitionContext,
): AdaptivePanelRouteTransition;
export function resolveRouteTransition(
  role: RouteTransitionRole,
  context: RouteTransitionContext,
): ResolvedRouteTransition;

/**
 * Resolves a semantic transition role into native-stack/tab options while preserving each role's
 * exact literal animation type (e.g. `peer` narrows to `'fade' | 'none'` for Expo Router `Tabs`).
 * `drill` intentionally omits `gestureEnabled` so stack-level locks such as
 * `withCrossTabStackOptions` or screen-level guards are never overwritten by child presets.
 */
export function resolveRouteTransition(
  role: RouteTransitionRole,
  context: RouteTransitionContext,
): ResolvedRouteTransition {
  const { locked = false, os, reducedMotion, wide = false } = context;
  const iosPeerDuration =
    os === 'ios' ? { animationDuration: ROUTE_TRANSITION_PEER_DURATION_MS } : undefined;
  const iosFastDuration =
    os === 'ios' ? { animationDuration: ROUTE_TRANSITION_FAST_DURATION_MS } : undefined;
  const iosBaseDuration =
    os === 'ios' ? { animationDuration: ROUTE_TRANSITION_DURATION_MS } : undefined;

  switch (role) {
    case 'drill':
      if (reducedMotion) {
        return {
          animation: 'fade',
          ...iosFastDuration,
          animationTypeForReplace: 'push',
        };
      }
      return {
        animation: os === 'ios' ? 'default' : 'slide_from_right',
        animationTypeForReplace: 'push',
      };

    case 'peer':
      if (reducedMotion) {
        return {
          animation: 'none',
          animationTypeForReplace: 'push',
          gestureEnabled: false,
        };
      }
      return {
        animation: 'fade',
        ...iosPeerDuration,
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      };

    case 'step':
      if (reducedMotion) {
        return {
          animation: 'none',
          animationTypeForReplace: 'push',
          gestureEnabled: false,
        };
      }
      return {
        animation: 'fade',
        ...iosFastDuration,
        animationTypeForReplace: 'push',
        gestureEnabled: false,
      };

    case 'search': {
      // Keep the Android source fragment attached during the search round trip.
      const presentation = os === 'android' ? 'transparentModal' : 'card';
      if (reducedMotion) {
        return {
          animation: 'fade',
          ...iosFastDuration,
          gestureEnabled: true,
          presentation,
        };
      }
      return {
        animation: 'fade_from_bottom',
        ...iosBaseDuration,
        gestureEnabled: true,
        presentation,
      };
    }

    case 'hostOverlay':
      return {
        animation: 'none',
        contentStyle: { backgroundColor: 'transparent' },
        gestureEnabled: false,
        headerShown: false,
        presentation: 'transparentModal',
      };

    case 'instant':
      return locked
        ? { animation: 'none', gestureEnabled: false, headerShown: false }
        : { animation: 'none', headerShown: false };

    case 'adaptivePanel':
      return wide
        ? {
            ...resolveRouteTransition('peer', context),
            headerShown: false,
          }
        : {
            ...resolveRouteTransition('drill', context),
            // Explicit here because the same screen switches dynamically between wide and compact.
            gestureEnabled: true,
            headerShown: false,
          };
  }
}
