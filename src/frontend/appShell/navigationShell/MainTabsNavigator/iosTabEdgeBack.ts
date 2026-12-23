import type { IosTabTransitionMode } from '@cherrystudio/ui/layout';

import { CHAT_ROOT_ROUTE_NAMES } from '../navRouteManifest';
import type { NavigationShellMode } from '../state';

export type { IosTabTransitionMode };

const CHAT_ROOT_ROUTE_SET: ReadonlySet<string> = new Set(CHAT_ROOT_ROUTE_NAMES);

export type IosTabEdgeBackMode =
  | { kind: 'disabled' }
  | { kind: 'local-handler' }
  | { kind: 'tab-back'; revealRouteKey: string | null };

export type EdgeBackRouteLike = {
  key: string;
  name: string;
  state?: unknown;
};

type NestedStackLike = {
  crossTabReturnEntries?: readonly { key: string; ownRoute: boolean }[];
  index?: number;
  routes?: readonly { key?: string; name?: string }[];
  type?: string;
};

export type ResolveIosTabEdgeBackInput = {
  dockStackRoutes: ReadonlySet<string>;
  focusedRoute: EdgeBackRouteLike | undefined;
  hasLocalEdgeBack: boolean;
  history: readonly { key?: string; type: string }[] | undefined;
  isMiniAppsHubPinned?: boolean;
  isShellNavVisible: boolean;
  routes: readonly EdgeBackRouteLike[];
  shellMode: NavigationShellMode;
  visitedKeys: ReadonlySet<string>;
};

function isStackLikeState(nested: unknown): nested is NestedStackLike & {
  routes: readonly { key?: string; name?: string }[];
} {
  if (!nested || typeof nested !== 'object') return false;
  const candidate = nested as NestedStackLike;
  return (
    (candidate.type === undefined || candidate.type === 'stack') &&
    Array.isArray(candidate.routes) &&
    candidate.routes.length > 0
  );
}

/**
 * Distinguishes the Mini Apps Hub (`index`) from pinned mini-app runners (`pinned/[appId]`)
 * when they share the `mini-apps` stack route.
 */
function isRoutePinnedInDock(
  route: EdgeBackRouteLike,
  dockStackRoutes: ReadonlySet<string>,
  isMiniAppsHubPinned: boolean,
): boolean {
  if (route.name !== 'mini-apps') {
    return dockStackRoutes.has(route.name);
  }
  const nested = isStackLikeState(route.state) ? route.state : undefined;
  const topName = nested
    ? nested.routes[nested.index ?? nested.routes.length - 1]?.name
    : undefined;
  if (topName === 'pinned/[appId]') return true;
  return isMiniAppsHubPinned;
}

/**
 * Resolves whether a leading-edge swipe on the active iOS tab should handle a local back layer,
 * pop back in tab history (optionally revealing More underneath), or stay disabled so the drawer
 * or nested native Stack keeps the gesture.
 */
export function resolveIosTabEdgeBack({
  dockStackRoutes,
  focusedRoute,
  hasLocalEdgeBack,
  history,
  isMiniAppsHubPinned,
  isShellNavVisible,
  routes,
  shellMode,
  visitedKeys,
}: ResolveIosTabEdgeBackInput): IosTabEdgeBackMode {
  if (!focusedRoute) return { kind: 'disabled' };
  if (hasLocalEdgeBack) return { kind: 'local-handler' };

  const hubPinned = isMiniAppsHubPinned ?? dockStackRoutes.has('mini-apps');
  const isFocusedPinned = isRoutePinnedInDock(focusedRoute, dockStackRoutes, hubPinned);
  const nested = isStackLikeState(focusedRoute.state) ? focusedRoute.state : undefined;
  const nestedIndex = nested ? (nested.index ?? nested.routes.length - 1) : 0;
  const nestedTopRoute = nested?.routes[nestedIndex];
  const topCrossTabEntry = nested?.crossTabReturnEntries?.at(-1);
  const isCrossTabEntry = Boolean(
    topCrossTabEntry && nestedTopRoute?.key && nestedTopRoute.key === topCrossTabEntry.key,
  );
  const isColdNonRootEntry =
    nested != null &&
    nestedIndex === 0 &&
    nestedTopRoute != null &&
    nestedTopRoute.name !== 'index' &&
    !(focusedRoute.name === 'mini-apps' && nestedTopRoute.name === 'pinned/[appId]') &&
    !(focusedRoute.name === '(chat)' && CHAT_ROOT_ROUTE_SET.has(nestedTopRoute.name ?? ''));

  const routeHistory = (history ?? []).filter(
    (item): item is { key: string; type: 'route' } =>
      item.type === 'route' && typeof item.key === 'string',
  );
  const lastHistoryItem = routeHistory.at(-1);
  const previousHistoryKey =
    lastHistoryItem?.key === focusedRoute.key ? routeHistory.at(-2)?.key : lastHistoryItem?.key;
  const previousRoute = previousHistoryKey
    ? routes.find((route) => route.key === previousHistoryKey)
    : undefined;

  const resolveRevealRouteKey = (prev: EdgeBackRouteLike): string | null =>
    prev.name === 'more' &&
    visitedKeys.has(prev.key) &&
    focusedRoute.name !== 'more' &&
    !isFocusedPinned
      ? prev.key
      : null;

  if (isCrossTabEntry || isColdNonRootEntry) {
    return previousRoute
      ? { kind: 'tab-back', revealRouteKey: resolveRevealRouteKey(previousRoute) }
      : { kind: 'disabled' };
  }

  if (
    shellMode !== 'wide-rail' &&
    isShellNavVisible &&
    !isFocusedPinned &&
    nestedIndex === 0 &&
    previousRoute != null
  ) {
    return { kind: 'tab-back', revealRouteKey: resolveRevealRouteKey(previousRoute) };
  }

  return { kind: 'disabled' };
}

export type ResolveIosTabTransitionModeInput = {
  dockStackRoutes: ReadonlySet<string>;
  fromRoute: EdgeBackRouteLike | undefined;
  isMiniAppsHubPinned?: boolean;
  moreStackRoute: string;
  shellMode: NavigationShellMode;
  toRoute: EdgeBackRouteLike | undefined;
  updatedFromState?: unknown;
};

/**
 * Resolves the visual transition when switching between tabs in `IosTabDeck`.
 * Returns `'instant'` whenever the exiting tab's nested stack was synchronously mutated (e.g.
 * `restoreCrossTabEntryStack` / `resetNestedStackToRoot` on `GO_BACK`) so `RNSScreenStack`
 * cannot run a competing native pop animation while exiting. Unpinned modules pushed from or
 * popped back to More use horizontal slides; peer switches and wide-rail mode use cross-fade.
 */
export function resolveIosTabTransitionMode({
  dockStackRoutes,
  fromRoute,
  isMiniAppsHubPinned,
  moreStackRoute,
  shellMode,
  toRoute,
  updatedFromState,
}: ResolveIosTabTransitionModeInput): IosTabTransitionMode {
  if (!fromRoute || !toRoute || fromRoute.key === toRoute.key) {
    return 'fade';
  }
  if (updatedFromState !== undefined && updatedFromState !== fromRoute.state) {
    return 'instant';
  }
  if (shellMode === 'wide-rail') {
    return 'fade';
  }
  const hubPinned = isMiniAppsHubPinned ?? dockStackRoutes.has('mini-apps');
  if (
    fromRoute.name === moreStackRoute &&
    !isRoutePinnedInDock(toRoute, dockStackRoutes, hubPinned)
  ) {
    return 'push';
  }
  if (
    toRoute.name === moreStackRoute &&
    !isRoutePinnedInDock(fromRoute, dockStackRoutes, hubPinned)
  ) {
    return 'pop';
  }
  return 'fade';
}
