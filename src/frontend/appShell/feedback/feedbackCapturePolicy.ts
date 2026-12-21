import { NAV_ROUTE_MANIFEST, type NavRouteSpec } from '@/frontend/appShell/navigationShell/state';

/** Non-tab sensitive route families grouped by security domain. */
const NON_TAB_SENSITIVE_ROUTE_FAMILIES = {
  auth: ['/login', '/auth', '/oauth'],
  credentialsAndCloudBackup: [
    '/settings/provider',
    '/settings/device-connections',
    '/settings/data/s3',
    '/settings/data/webdav',
  ],
  remoteCallbacks: ['/uu-remote'],
} as const;

const MANIFEST_SENSITIVE_ROUTE_PREFIXES: readonly string[] = (
  Object.values(NAV_ROUTE_MANIFEST) as readonly NavRouteSpec[]
).flatMap((spec) => (spec.sensitiveCapture ? spec.pathPrefixes : []));

/** Credential configuration and pairing flows stay text-only, including their sheets.
 * Keep whole route families protected even when secret fields are currently masked.
 */
const SENSITIVE_ROUTE_PREFIXES: readonly string[] = [
  ...MANIFEST_SENSITIVE_ROUTE_PREFIXES,
  ...NON_TAB_SENSITIVE_ROUTE_FAMILIES.auth,
  ...NON_TAB_SENSITIVE_ROUTE_FAMILIES.credentialsAndCloudBackup,
  ...NON_TAB_SENSITIVE_ROUTE_FAMILIES.remoteCallbacks,
];

export function canCaptureFeedbackRoute(pathname: string): boolean {
  return !SENSITIVE_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
