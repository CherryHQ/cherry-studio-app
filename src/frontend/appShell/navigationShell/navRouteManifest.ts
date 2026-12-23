import type { DiagnosticFeedbackFeature } from '@/shared/contracts/diagnostics';
import {
  parseMiniAppDockTabId,
  toMiniAppDockTabId,
  type NavigationDockPinId,
  type NavigationPinTabId,
} from '@/shared/data/preference/preferenceSchema';

export type StaticNavTabId = 'chat' | NavigationPinTabId | 'more';
export type StaticNavDestinationId = StaticNavTabId | 'settings';
export type NavTabId = 'chat' | NavigationDockPinId | 'more';
export type NavDestinationId = NavTabId | 'settings';
export type MoreModuleId = Exclude<NavigationPinTabId, 'agents'>;

export const MINI_APP_PINNED_PATH_PREFIX = '/mini-apps/pinned/';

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

export type SidebarNavDestination =
  | 'agents'
  | 'builtinTools'
  | 'devices'
  | 'library'
  | 'miniApps'
  | 'more'
  | 'paintings'
  | 'plugins'
  | 'settings'
  | 'skills';

export type NavRouteSpec = {
  exactRootPathnames: readonly string[];
  feedbackFeature?: DiagnosticFeedbackFeature;
  href: string;
  pathPrefixes: readonly string[];
  sensitiveCapture?: true;
  sidebarDestination?: SidebarNavDestination;
  stackRoute: string;
  titleKey: string;
};

/**
 * Single source of truth for top-level destinations in the drawer shell:
 * route names, hrefs, path prefixes, dock root detection, sidebar highlight mapping, and titles.
 */
export const NAV_ROUTE_MANIFEST = {
  chat: {
    exactRootPathnames: ['/', '/remote', '/team'],
    feedbackFeature: 'chat',
    href: '/',
    pathPrefixes: ['/', '/remote', '/team', '/scheduled-tasks'],
    stackRoute: '(chat)',
    titleKey: 'navigation.chat',
  },
  agents: {
    exactRootPathnames: ['/agents'],
    feedbackFeature: 'agents',
    href: '/agents',
    pathPrefixes: ['/agents'],
    sidebarDestination: 'agents',
    stackRoute: 'agents',
    titleKey: 'navigation.agents',
  },
  marketplace: {
    exactRootPathnames: ['/skills'],
    feedbackFeature: 'agents',
    href: '/skills',
    pathPrefixes: ['/skills'],
    sidebarDestination: 'skills',
    stackRoute: 'skills',
    titleKey: 'marketplace.title',
  },
  miniApps: {
    exactRootPathnames: ['/mini-apps'],
    href: '/mini-apps',
    pathPrefixes: ['/mini-apps'],
    sidebarDestination: 'miniApps',
    stackRoute: 'mini-apps',
    titleKey: 'miniApps.title',
  },
  drawings: {
    exactRootPathnames: ['/drawings'],
    feedbackFeature: 'paintings',
    href: '/drawings',
    pathPrefixes: ['/drawings', '/paintings'],
    sidebarDestination: 'paintings',
    stackRoute: 'drawings',
    titleKey: 'navigation.paintings',
  },
  files: {
    exactRootPathnames: ['/library'],
    feedbackFeature: 'files',
    href: '/library',
    pathPrefixes: ['/library', '/trash'],
    sidebarDestination: 'library',
    stackRoute: 'library',
    titleKey: 'navigation.library',
  },
  plugins: {
    exactRootPathnames: ['/plugins'],
    feedbackFeature: 'plugins',
    href: '/plugins',
    pathPrefixes: ['/plugins'],
    sensitiveCapture: true,
    sidebarDestination: 'plugins',
    stackRoute: 'plugins',
    titleKey: 'plugins.title',
  },
  builtinTools: {
    exactRootPathnames: ['/tools'],
    feedbackFeature: 'plugins',
    href: '/tools',
    pathPrefixes: ['/tools'],
    sensitiveCapture: true,
    sidebarDestination: 'builtinTools',
    stackRoute: 'tools',
    titleKey: 'plugins.builtinTools.title',
  },
  devices: {
    exactRootPathnames: ['/devices'],
    feedbackFeature: 'desktop',
    href: '/devices',
    pathPrefixes: ['/devices'],
    sensitiveCapture: true,
    sidebarDestination: 'devices',
    stackRoute: 'devices',
    titleKey: 'settings.deviceConnections.title',
  },
  more: {
    exactRootPathnames: ['/more'],
    href: '/more',
    pathPrefixes: ['/more'],
    sidebarDestination: 'more',
    stackRoute: 'more',
    titleKey: 'common.more',
  },
  settings: {
    exactRootPathnames: [],
    href: '/settings',
    pathPrefixes: ['/settings'],
    sidebarDestination: 'settings',
    stackRoute: 'settings',
    titleKey: 'navigation.settings',
  },
} as const satisfies Record<StaticNavDestinationId, NavRouteSpec>;

export const CHAT_ROOT_ROUTE_NAMES = ['index', 'remote', 'team'] as const;

export const NAV_DESTINATION_IDS = Object.keys(
  NAV_ROUTE_MANIFEST,
) as readonly StaticNavDestinationId[];

export function getNavHref(id: NavDestinationId): string {
  const appId = parseMiniAppDockTabId(id);
  if (appId) return `${MINI_APP_PINNED_PATH_PREFIX}${encodeURIComponent(appId)}`;
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].href;
}

export function getNavTitleKey(id: NavDestinationId): string {
  if (parseMiniAppDockTabId(id)) return 'miniApps.title';
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].titleKey;
}

export function getNavStackRoute(id: NavDestinationId): string {
  if (parseMiniAppDockTabId(id)) return 'mini-apps';
  return NAV_ROUTE_MANIFEST[id as StaticNavDestinationId].stackRoute;
}
