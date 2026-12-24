import {
  ROUTE_TRANSITION_DURATION_MS,
  ROUTE_TRANSITION_SETTLE_DELAY_MS,
} from './route-transitions';

const authLocked = Object.freeze({ gestureEnabled: false } as const);
const authUnlocked = Object.freeze({ gestureEnabled: true } as const);

const mediaViewerDefault = Object.freeze({ gestureEnabled: true, headerShown: true } as const);
const mediaViewerZoomed = Object.freeze({ gestureEnabled: false, headerShown: true } as const);
const mediaViewerEditing = Object.freeze({ gestureEnabled: false, headerShown: false } as const);

const headerVisible = Object.freeze({ headerShown: true } as const);
const headerHidden = Object.freeze({ headerShown: false } as const);

export type MediaViewerRouteMode = 'default' | 'zoomed' | 'editing';

/**
 * Static native-stack helpers and semantic chrome states without route names, navigation actions,
 * or router dependencies. Transition presets (`instant`, `lockedInstant`, `hostOverlay`, `drill`,
 * `peer`, `onboarding`, `search`, `panel`) live exclusively on `useStackAppearance()`.
 */
export const routeOptions = {
  header: { headerBackVisible: false, headerShadowVisible: false },
  opaqueHeader: { headerTransparent: false },
  hidden: { headerShown: false },
  authLock: (locked: boolean) => (locked ? authLocked : authUnlocked),
  mediaViewerMode: (mode: MediaViewerRouteMode) =>
    mode === 'editing'
      ? mediaViewerEditing
      : mode === 'zoomed'
        ? mediaViewerZoomed
        : mediaViewerDefault,
  headerVisibility: (visible: boolean) => (visible ? headerVisible : headerHidden),
  transitionDuration: ROUTE_TRANSITION_DURATION_MS,
  /** Fallback settle delay when native `transitionEnd` does not fire (iOS & Android exit: 250ms). */
  searchExitFallbackDelay: ROUTE_TRANSITION_SETTLE_DELAY_MS,
} as const;
