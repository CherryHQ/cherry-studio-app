import type { DiagnosticFeedbackFeature } from '@/shared/contracts/diagnostics';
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
  | 'more'
  | 'paintings'
  | 'plugins'
  | 'settings'
  | 'skills'
  | 'ssh';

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
  skills: {
    exactRootPathnames: ['/skills'],
    feedbackFeature: 'agents',
    href: '/skills',
    pathPrefixes: ['/skills'],
    sidebarDestination: 'skills',
    stackRoute: 'skills',
    titleKey: 'skills.title',
  },
  agentMarket: {
    exactRootPathnames: ['/agent-market'],
    feedbackFeature: 'agents',
    href: '/agent-market',
    pathPrefixes: ['/agent-market'],
    sidebarDestination: 'agentMarket',
    stackRoute: 'agent-market',
    titleKey: 'agentMarket.title',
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
    titleKey: 'plugins.catalog.title',
  },
  mcp: {
    exactRootPathnames: ['/mcp'],
    feedbackFeature: 'plugins',
    href: '/mcp',
    pathPrefixes: ['/mcp'],
    sensitiveCapture: true,
    sidebarDestination: 'mcp',
    stackRoute: 'mcp',
    titleKey: 'plugins.mcp.title',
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
  ssh: {
    exactRootPathnames: ['/ssh'],
    feedbackFeature: 'plugins',
    href: '/ssh',
    pathPrefixes: ['/ssh'],
    sensitiveCapture: true,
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
