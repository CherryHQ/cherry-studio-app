import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

export type NavTabId = 'chat' | NavigationPinTabId | 'more';
export type NavDestinationId = NavTabId | 'settings';
export type MoreModuleId = Exclude<NavigationPinTabId, 'agents'>;

export type SidebarNavDestination =
  | 'agentMarket'
  | 'agents'
  | 'builtinTools'
  | 'devices'
  | 'library'
  | 'mcp'
  | 'miniApps'
  | 'more'
  | 'paintings'
  | 'plugins'
  | 'settings'
  | 'skills'
  | 'ssh';

export type NavRouteSpec = {
  exactRootPathnames: readonly string[];
  href: string;
  pathPrefixes: readonly string[];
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
    href: '/',
    pathPrefixes: ['/', '/remote', '/team', '/scheduled-tasks'],
    stackRoute: '(chat)',
    titleKey: 'navigation.chat',
  },
  agents: {
    exactRootPathnames: ['/agents'],
    href: '/agents',
    pathPrefixes: ['/agents'],
    sidebarDestination: 'agents',
    stackRoute: 'agents',
    titleKey: 'navigation.agents',
  },
  skills: {
    exactRootPathnames: ['/skills'],
    href: '/skills',
    pathPrefixes: ['/skills'],
    sidebarDestination: 'skills',
    stackRoute: 'skills',
    titleKey: 'skills.title',
  },
  miniApps: {
    exactRootPathnames: ['/mini-apps'],
    href: '/mini-apps',
    pathPrefixes: ['/mini-apps'],
    sidebarDestination: 'miniApps',
    stackRoute: 'mini-apps',
    titleKey: 'miniApps.title',
  },
  agentMarket: {
    exactRootPathnames: ['/agent-market'],
    href: '/agent-market',
    pathPrefixes: ['/agent-market'],
    sidebarDestination: 'agentMarket',
    stackRoute: 'agent-market',
    titleKey: 'agentMarket.title',
  },
  drawings: {
    exactRootPathnames: ['/drawings'],
    href: '/drawings',
    pathPrefixes: ['/drawings', '/paintings'],
    sidebarDestination: 'paintings',
    stackRoute: 'drawings',
    titleKey: 'navigation.paintings',
  },
  files: {
    exactRootPathnames: ['/library'],
    href: '/library',
    pathPrefixes: ['/library', '/trash'],
    sidebarDestination: 'library',
    stackRoute: 'library',
    titleKey: 'navigation.library',
  },
  plugins: {
    exactRootPathnames: ['/plugins'],
    href: '/plugins',
    pathPrefixes: ['/plugins'],
    sidebarDestination: 'plugins',
    stackRoute: 'plugins',
    titleKey: 'plugins.catalog.title',
  },
  mcp: {
    exactRootPathnames: ['/mcp'],
    href: '/mcp',
    pathPrefixes: ['/mcp'],
    sidebarDestination: 'mcp',
    stackRoute: 'mcp',
    titleKey: 'plugins.mcp.title',
  },
  builtinTools: {
    exactRootPathnames: ['/tools'],
    href: '/tools',
    pathPrefixes: ['/tools'],
    sidebarDestination: 'builtinTools',
    stackRoute: 'tools',
    titleKey: 'plugins.builtinTools.title',
  },
  devices: {
    exactRootPathnames: ['/devices'],
    href: '/devices',
    pathPrefixes: ['/devices'],
    sidebarDestination: 'devices',
    stackRoute: 'devices',
    titleKey: 'settings.deviceConnections.title',
  },
  ssh: {
    exactRootPathnames: ['/ssh'],
    href: '/ssh',
    pathPrefixes: ['/ssh'],
    sidebarDestination: 'ssh',
    stackRoute: 'ssh',
    titleKey: 'ssh.title',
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
} as const satisfies Record<NavDestinationId, NavRouteSpec>;

export const NAV_DESTINATION_IDS = Object.keys(NAV_ROUTE_MANIFEST) as readonly NavDestinationId[];

export function getNavHref(id: NavDestinationId): string {
  return NAV_ROUTE_MANIFEST[id].href;
}

export function getNavTitleKey(id: NavDestinationId): string {
  return NAV_ROUTE_MANIFEST[id].titleKey;
}

export function getNavStackRoute(id: NavDestinationId): string {
  return NAV_ROUTE_MANIFEST[id].stackRoute;
}
