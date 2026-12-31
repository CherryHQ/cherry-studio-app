/**
 * Auto-generated launchpad icon registry
 * Do not edit manually.
 *
 * Total icons: 7
 */

import type { IconSource } from '../types';

const ICON_LOADERS = {
  'builtin-tools': (): IconSource => ({
    light: require('./light/builtin-tools.webp'),
    dark: require('./dark/builtin-tools.webp'),
  }),
  devices: (): IconSource => ({
    light: require('./light/devices.webp'),
    dark: require('./dark/devices.webp'),
  }),
  drawings: (): IconSource => ({
    light: require('./light/drawings.webp'),
    dark: require('./dark/drawings.webp'),
  }),
  files: (): IconSource => ({
    light: require('./light/files.webp'),
    dark: require('./dark/files.webp'),
  }),
  marketplace: (): IconSource => ({
    light: require('./light/marketplace.webp'),
    dark: require('./dark/marketplace.webp'),
  }),
  'mini-apps': (): IconSource => ({
    light: require('./light/mini-apps.webp'),
    dark: require('./dark/mini-apps.webp'),
  }),
  plugins: (): IconSource => ({
    light: require('./light/plugins.webp'),
    dark: require('./dark/plugins.webp'),
  }),
} as const satisfies Record<string, () => IconSource>;

export type LaunchpadIconKey = keyof typeof ICON_LOADERS;

const iconCache = new Map<LaunchpadIconKey, IconSource>();

function getCachedIcon(key: LaunchpadIconKey): IconSource {
  let source = iconCache.get(key);
  if (!source) {
    source = ICON_LOADERS[key]();
    iconCache.set(key, source);
  }
  return source;
}

function loadIcon(key: string): IconSource | undefined {
  return Object.prototype.hasOwnProperty.call(ICON_LOADERS, key)
    ? getCachedIcon(key as LaunchpadIconKey)
    : undefined;
}

export const LAUNCHPAD_ICONS = {} as { readonly [K in LaunchpadIconKey]: IconSource };

for (const key of Object.keys(ICON_LOADERS) as LaunchpadIconKey[]) {
  Object.defineProperty(LAUNCHPAD_ICONS, key, {
    enumerable: true,
    get: () => getCachedIcon(key),
  });
}

function toCamelCase(iconId: string) {
  const parts = iconId.split('-');

  return (
    parts[0] +
    parts
      .slice(1)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')
  );
}

function toKebabCase(iconId: string) {
  return iconId
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

export function resolveLaunchpadIcon(iconId: string): IconSource | undefined {
  if (!iconId) return undefined;

  return loadIcon(iconId) ?? loadIcon(toKebabCase(iconId)) ?? loadIcon(toCamelCase(iconId));
}
