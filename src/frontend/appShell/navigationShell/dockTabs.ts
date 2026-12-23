import {
  isMiniAppDockTabId,
  MAX_NAVIGATION_PINNED_TABS,
  normalizeNavigationPinnedTabs as normalizePinnedTabs,
  parseMiniAppDockTabId,
  toMiniAppDockTabId,
  type NavigationDockPinId,
  type NavigationPinTabId,
} from '@/shared/data/preference';

import {
  CHAT_ROOT_ROUTE_NAMES,
  type MoreModuleId,
  MORE_MODULE_IDS,
  WIDE_RAIL_DESTINATIONS,
  NAV_DESTINATION_IDS,
  NAV_ROUTE_MANIFEST,
  type NavDestinationId,
  type NavRouteSpec,
  type NavTabId,
  type StaticNavDestinationId,
} from './navRouteManifest';

export {
  CHAT_ROOT_ROUTE_NAMES,
  MORE_MODULE_IDS,
  WIDE_RAIL_DESTINATIONS,
  NAV_DESTINATION_IDS,
  NAV_ROUTE_MANIFEST,
  type MoreModuleId,
  type NavDestinationId,
  type NavRouteSpec,
  type NavTabId,
  type StaticNavDestinationId,
};

export type DockDragPreviewInput = {
  draggingOut: boolean;
  id: NavigationDockPinId;
  insertIndex: number;
  overDock: boolean;
  source: 'dock' | 'more';
};

export type DockDragPreviewState = {
  canDrop: boolean;
  isFull: boolean;
  previewTabId: NavigationDockPinId | null;
  tabs: NavTabId[];
};

export const DEFAULT_PINNED_TABS: readonly NavigationPinTabId[] = ['agents'];
export const MAX_MIDDLE_TABS = MAX_NAVIGATION_PINNED_TABS;
export const MAX_DOCK_TABS = MAX_MIDDLE_TABS + 2;
export { normalizePinnedTabs };

const MINI_APP_PINNED_PATH_PREFIX = '/mini-apps/pinned/';

export function parsePinnedMiniAppPathname(pathname: string): string | null {
  if (!pathname.startsWith(MINI_APP_PINNED_PATH_PREFIX)) return null;
  const segment = pathname.slice(MINI_APP_PINNED_PATH_PREFIX.length);
  if (!segment || segment.includes('/')) return null;
  try {
    const decoded = decodeURIComponent(segment);
    return parseMiniAppDockTabId(toMiniAppDockTabId(decoded));
  } catch {
    return null;
  }
}

export function getNavHref(id: NavDestinationId): string {
  const appId = parseMiniAppDockTabId(id);
  if (appId) return `${MINI_APP_PINNED_PATH_PREFIX}${encodeURIComponent(appId)}`;
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].href;
}

export function getNavTitleKey(id: NavDestinationId): string {
  if (parseMiniAppDockTabId(id)) return NAV_ROUTE_MANIFEST.miniApps.titleKey;
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].titleKey;
}

export function getNavStackRoute(id: NavDestinationId): string {
  if (parseMiniAppDockTabId(id)) return NAV_ROUTE_MANIFEST.miniApps.stackRoute;
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].stackRoute;
}

const REQUIRED_MIDDLE_TABS = new Set<NavigationDockPinId>(['agents']);

const ROOT_PATHNAME_TO_DEST: readonly [string, StaticNavDestinationId][] =
  NAV_DESTINATION_IDS.flatMap((id) =>
    NAV_ROUTE_MANIFEST[id].pathPrefixes.map((prefix): [string, StaticNavDestinationId] => [
      prefix,
      id,
    ]),
  );

const EXACT_ROOT_PATHNAMES = new Set<string>(
  NAV_DESTINATION_IDS.flatMap((id) => NAV_ROUTE_MANIFEST[id].exactRootPathnames),
);

export function canPinTab(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
): boolean {
  const normalized = normalizePinnedTabs(pinnedTabs);
  return !normalized.includes(id) && normalized.length < MAX_MIDDLE_TABS;
}

export function canUnpinTab(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
): boolean {
  const normalized = normalizePinnedTabs(pinnedTabs);
  return !REQUIRED_MIDDLE_TABS.has(id) && normalized.includes(id);
}

export type DockPopoverActions = {
  canMoveLeft: boolean;
  canMoveRight: boolean;
  canUnpin: boolean;
  currentIndex: number;
};

export function resolveDockPopoverActions(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
): DockPopoverActions {
  const normalized = normalizePinnedTabs(pinnedTabs);
  const currentIndex = normalized.indexOf(id);
  return {
    canMoveLeft: currentIndex > 0,
    canMoveRight: currentIndex >= 0 && currentIndex < normalized.length - 1,
    canUnpin: !REQUIRED_MIDDLE_TABS.has(id) && currentIndex >= 0,
    currentIndex,
  };
}

export function hasDockPopoverActions(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
): boolean {
  const { canMoveLeft, canMoveRight, canUnpin } = resolveDockPopoverActions(pinnedTabs, id);
  return canMoveLeft || canMoveRight || canUnpin;
}

export function pinTab(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
  insertIndex?: number,
): NavigationDockPinId[] {
  const normalized = normalizePinnedTabs(pinnedTabs);
  if (normalized.includes(id) || normalized.length >= MAX_MIDDLE_TABS) return normalized;
  const boundedIndex =
    insertIndex === undefined
      ? normalized.length
      : Math.max(0, Math.min(normalized.length, insertIndex));
  const next = [...normalized];
  next.splice(boundedIndex, 0, id);
  return next;
}

export function unpinTab(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
): NavigationDockPinId[] {
  const normalized = normalizePinnedTabs(pinnedTabs);
  if (!canUnpinTab(normalized, id)) return normalized;
  return normalized.filter((item) => item !== id);
}

export function reorderPinnedTab(
  pinnedTabs: readonly NavigationDockPinId[],
  id: NavigationDockPinId,
  targetIndex: number,
): NavigationDockPinId[] {
  const normalized = normalizePinnedTabs(pinnedTabs);
  const from = normalized.indexOf(id);
  if (from < 0) return normalized;
  const to = Math.max(0, Math.min(normalized.length - 1, targetIndex));
  if (from === to) return normalized;
  const next = [...normalized];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Resolves the 3–5 bottom/vertical dock tabs with locked `chat` and `more` bookends. */
export function resolveDockTabs(pinnedTabs: readonly NavigationDockPinId[]): NavTabId[] {
  return ['chat', ...normalizePinnedTabs(pinnedTabs), 'more'];
}

/** Computes the live post-drop dock layout shown while dragging a module or dock tab. */
export function resolveDockDragPreview(
  pinnedTabs: readonly NavigationDockPinId[],
  drag: DockDragPreviewInput | null,
): DockDragPreviewState {
  const normalized = normalizePinnedTabs(pinnedTabs);
  if (!drag) {
    return {
      canDrop: false,
      isFull: false,
      previewTabId: null,
      tabs: resolveDockTabs(normalized),
    };
  }

  if (drag.source === 'more') {
    const canPin = canPinTab(normalized, drag.id);
    if (!drag.overDock || !canPin) {
      return {
        canDrop: false,
        isFull: !canPin,
        previewTabId: null,
        tabs: resolveDockTabs(normalized),
      };
    }

    return {
      canDrop: true,
      isFull: false,
      previewTabId: drag.id,
      tabs: resolveDockTabs(pinTab(normalized, drag.id, drag.insertIndex)),
    };
  }

  if (drag.draggingOut) {
    if (canUnpinTab(normalized, drag.id)) {
      return {
        canDrop: true,
        isFull: false,
        previewTabId: null,
        tabs: resolveDockTabs(unpinTab(normalized, drag.id)),
      };
    }

    return {
      canDrop: false,
      isFull: false,
      previewTabId: drag.id,
      tabs: resolveDockTabs(normalized),
    };
  }

  const nextPinned = drag.overDock
    ? reorderPinnedTab(normalized, drag.id, drag.insertIndex)
    : normalized;

  return {
    canDrop: drag.overDock,
    isFull: false,
    previewTabId: drag.id,
    tabs: resolveDockTabs(nextPinned),
  };
}

/** Modules shown inside 「更多」 remain mutually exclusive with pinned dock tabs. */
export function resolveMoreModules(pinnedTabs: readonly NavigationDockPinId[]): MoreModuleId[] {
  const pinned = new Set<string>(normalizePinnedTabs(pinnedTabs));
  return MORE_MODULE_IDS.filter((id) => !pinned.has(id));
}

/** Maps a drawer-shell pathname to its top-level navigation destination, if any. */
export function resolveNavDestination(pathname: string): NavDestinationId | undefined {
  const pinnedMiniAppId = parsePinnedMiniAppPathname(pathname);
  if (pinnedMiniAppId) return toMiniAppDockTabId(pinnedMiniAppId);
  return ROOT_PATHNAME_TO_DEST.find(
    ([root]) => pathname === root || (root !== '/' && pathname.startsWith(`${root}/`)),
  )?.[1];
}

/** True only when at a first-level destination root where compact floating dock stays visible. */
export function isRootNavPathname(pathname: string): boolean {
  return EXACT_ROOT_PATHNAMES.has(pathname) || parsePinnedMiniAppPathname(pathname) !== null;
}

/** Compact dock highlights the matching pinned tab, or falls back to `more` for unpinned modules. */
export function resolveActiveDockTab(
  destination: NavDestinationId | undefined,
  pinnedTabs: readonly NavigationDockPinId[],
): NavTabId | undefined {
  if (!destination || destination === 'settings') return undefined;
  const tabs = new Set<NavTabId>(resolveDockTabs(pinnedTabs));
  if (tabs.has(destination)) return destination;
  if (isMiniAppDockTabId(destination)) return tabs.has('miniApps') ? 'miniApps' : 'more';
  return 'more';
}

export function isUnpinnedModuleRoot(
  pathname: string,
  pinnedTabs: readonly NavigationDockPinId[],
): boolean {
  if (!isRootNavPathname(pathname)) return false;
  const dest = resolveNavDestination(pathname);
  if (!dest || dest === 'chat' || dest === 'more' || dest === 'settings') return false;
  return !normalizePinnedTabs(pinnedTabs).includes(dest);
}

/**
 * Leading action on compact screens:
 * - Chat, More, and pinned top-level roots open the left drawer (`drawer`)
 * - Unpinned module roots opened from 「更多」 lead with `back` to return to 「更多」
 */
export function resolveCompactLeadingAction(
  pathname: string,
  pinnedTabs: readonly NavigationDockPinId[],
): 'drawer' | 'back' {
  if (!isRootNavPathname(pathname)) return 'back';
  return isUnpinnedModuleRoot(pathname, pinnedTabs) ? 'back' : 'drawer';
}
