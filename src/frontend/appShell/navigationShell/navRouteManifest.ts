import type { TextKey } from '@/frontend/i18n';
import type { DiagnosticFeedbackFeature } from '@/shared/contracts/diagnostics';
import type {
  NavigationDockPinId,
  NavigationPinTabId,
} from '@/shared/data/preference/preferenceSchema';

export type StaticNavTabId = 'chat' | NavigationPinTabId | 'more';
export type StaticNavDestinationId = StaticNavTabId | 'settings';
export type NavTabId = 'chat' | NavigationDockPinId | 'more';
export type NavDestinationId = NavTabId | 'settings';
export type MoreModuleId = Exclude<NavigationPinTabId, 'agents'>;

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
  titleKey: TextKey;
};

/**
 * Declaration order sets the static screen order on both platforms.
 * Settings belongs to the drawer. Individual MiniApp pins reuse the MiniApps screen.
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

const MAIN_TAB_IDS: readonly StaticNavTabId[] = NAV_DESTINATION_IDS.filter(
  (id) => id !== 'settings',
);
export const MAIN_TAB_ROUTES = Object.freeze(
  MAIN_TAB_IDS.map((id) => NAV_ROUTE_MANIFEST[id].stackRoute),
);
export const WIDE_RAIL_DESTINATIONS: readonly ('chat' | NavigationPinTabId)[] = MAIN_TAB_IDS.filter(
  (id) => id !== 'more',
);
export const MORE_MODULE_IDS: readonly MoreModuleId[] = WIDE_RAIL_DESTINATIONS.filter(
  (id) => id !== 'chat' && id !== 'agents',
);
