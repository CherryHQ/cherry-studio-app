import type { NavigationShellMode } from '../state';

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
 * Resolves whether a leading-edge swipe on the active iOS tab should handle a local back layer,
 * pop back in tab history (optionally revealing More underneath), or stay disabled so the drawer
 * or nested native Stack keeps the gesture.
 */
export function resolveIosTabEdgeBack({
  dockStackRoutes,
  focusedRoute,
  hasLocalEdgeBack,
  history,
  isShellNavVisible,
  routes,
  shellMode,
  visitedKeys,
}: ResolveIosTabEdgeBackInput): IosTabEdgeBackMode {
  if (!focusedRoute) return { kind: 'disabled' };
  if (hasLocalEdgeBack) return { kind: 'local-handler' };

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
    !(focusedRoute.name === '(chat)' && nestedTopRoute.name === 'remote');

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
    !dockStackRoutes.has(focusedRoute.name)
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
    !dockStackRoutes.has(focusedRoute.name) &&
    nestedIndex === 0 &&
    previousRoute != null
  ) {
    return { kind: 'tab-back', revealRouteKey: resolveRevealRouteKey(previousRoute) };
  }

  return { kind: 'disabled' };
}

/**
 * Orders visited routes hosted inside the `more` tab's ScreenContainer so `more` is always first
 * (beneath unpinned module screens in UIKit subview order) without reordering mounted children.
 */
export function orderMoreContainerRoutes<TRoute extends { key: string; name: string }>(
  routes: readonly TRoute[],
  moreStackRoute: string,
  dockStackRoutes: ReadonlySet<string>,
  visitedKeys: ReadonlySet<string>,
): TRoute[] {
  const moreRoutes: TRoute[] = [];
  const unpinnedRoutes: TRoute[] = [];
  for (const route of routes) {
    if (!visitedKeys.has(route.key)) continue;
    if (route.name === moreStackRoute) {
      moreRoutes.push(route);
    } else if (!dockStackRoutes.has(route.name)) {
      unpinnedRoutes.push(route);
    }
  }
  return [...moreRoutes, ...unpinnedRoutes];
}
