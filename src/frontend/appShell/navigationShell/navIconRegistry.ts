import type { LucideIconComponent } from '@cherrystudio/app-icons';
import BoxIcon from '@cherrystudio/app-icons/icons/box';
import BoxesIcon from '@cherrystudio/app-icons/icons/boxes';
import NavAgentsIcon from '@cherrystudio/app-icons/icons/nav-agents';
import NavAgentsFilledIcon from '@cherrystudio/app-icons/icons/nav-agents-filled';
import NavChatIcon from '@cherrystudio/app-icons/icons/nav-chat';
import NavChatFilledIcon from '@cherrystudio/app-icons/icons/nav-chat-filled';
import NavDevicesIcon from '@cherrystudio/app-icons/icons/nav-devices';
import NavDevicesFilledIcon from '@cherrystudio/app-icons/icons/nav-devices-filled';
import NavDrawingsIcon from '@cherrystudio/app-icons/icons/nav-drawings';
import NavDrawingsFilledIcon from '@cherrystudio/app-icons/icons/nav-drawings-filled';
import NavFilesIcon from '@cherrystudio/app-icons/icons/nav-files';
import NavFilesFilledIcon from '@cherrystudio/app-icons/icons/nav-files-filled';
import NavMarketplaceIcon from '@cherrystudio/app-icons/icons/nav-marketplace';
import NavMarketplaceFilledIcon from '@cherrystudio/app-icons/icons/nav-marketplace-filled';
import NavMiniAppsIcon from '@cherrystudio/app-icons/icons/nav-mini-apps';
import NavMiniAppsFilledIcon from '@cherrystudio/app-icons/icons/nav-mini-apps-filled';
import NavMoreIcon from '@cherrystudio/app-icons/icons/nav-more';
import NavMoreFilledIcon from '@cherrystudio/app-icons/icons/nav-more-filled';
import NavPluginsIcon from '@cherrystudio/app-icons/icons/nav-plugins';
import NavPluginsFilledIcon from '@cherrystudio/app-icons/icons/nav-plugins-filled';
import NavToolsIcon from '@cherrystudio/app-icons/icons/nav-tools';
import NavToolsFilledIcon from '@cherrystudio/app-icons/icons/nav-tools-filled';
import type { IconSource } from '@cherrystudio/ui/icons';
import { LAUNCHPAD_ICONS, type LaunchpadIconKey } from '@cherrystudio/ui/icons/launchpad';

import type { MoreModuleId, StaticNavTabId } from './manifest';

/**
 * Distinct visual motif owned by each static navigation destination so its
 * monochrome dock/rail glyphs and colored More-card artwork stay unified.
 */
export const NavIconMotif = {
  ChatBubble: 'chat-bubble',
  AgentPointer: 'agent-pointer',
  MoreGrid: 'more-grid',
  Storefront: 'storefront',
  MiniAppTiles: 'mini-app-tiles',
  Paintings: 'paintings',
  Folder: 'folder',
  Unplug: 'unplug',
  Sliders: 'sliders',
  DesktopPhone: 'desktop-phone',
} as const;
export type NavIconMotif = (typeof NavIconMotif)[keyof typeof NavIconMotif];

export type MonochromeNavIconPair = {
  readonly filled: LucideIconComponent;
  readonly outline: LucideIconComponent;
};

export type NavIconSpec = {
  readonly launchpadKey?: LaunchpadIconKey;
  readonly monochrome: MonochromeNavIconPair;
  readonly motif: NavIconMotif;
};

export type MoreModuleIconSpec = NavIconSpec & {
  readonly launchpadKey: LaunchpadIconKey;
};

/**
 * Single source of truth pairing every navigation tab's monochrome dock/rail
 * glyphs with its colored launchpad artwork under one unique visual motif.
 */
export const NAV_ICON_ENUM = {
  chat: {
    monochrome: { filled: NavChatFilledIcon, outline: NavChatIcon },
    motif: NavIconMotif.ChatBubble,
  },
  agents: {
    monochrome: { filled: NavAgentsFilledIcon, outline: NavAgentsIcon },
    motif: NavIconMotif.AgentPointer,
  },
  more: {
    monochrome: { filled: NavMoreFilledIcon, outline: NavMoreIcon },
    motif: NavIconMotif.MoreGrid,
  },
  marketplace: {
    launchpadKey: 'marketplace',
    monochrome: { filled: NavMarketplaceFilledIcon, outline: NavMarketplaceIcon },
    motif: NavIconMotif.Storefront,
  },
  miniApps: {
    launchpadKey: 'mini-apps',
    monochrome: { filled: NavMiniAppsFilledIcon, outline: NavMiniAppsIcon },
    motif: NavIconMotif.MiniAppTiles,
  },
  drawings: {
    launchpadKey: 'drawings',
    monochrome: { filled: NavDrawingsFilledIcon, outline: NavDrawingsIcon },
    motif: NavIconMotif.Paintings,
  },
  files: {
    launchpadKey: 'files',
    monochrome: { filled: NavFilesFilledIcon, outline: NavFilesIcon },
    motif: NavIconMotif.Folder,
  },
  plugins: {
    launchpadKey: 'plugins',
    monochrome: { filled: NavPluginsFilledIcon, outline: NavPluginsIcon },
    motif: NavIconMotif.Unplug,
  },
  builtinTools: {
    launchpadKey: 'builtin-tools',
    monochrome: { filled: NavToolsFilledIcon, outline: NavToolsIcon },
    motif: NavIconMotif.Sliders,
  },
  devices: {
    launchpadKey: 'devices',
    monochrome: { filled: NavDevicesFilledIcon, outline: NavDevicesIcon },
    motif: NavIconMotif.DesktopPhone,
  },
} as const satisfies Record<StaticNavTabId, NavIconSpec> & Record<MoreModuleId, MoreModuleIconSpec>;

/** Fallback monochrome pair for an individual pinned MiniApp without a custom logo. */
export const MINI_APP_FALLBACK_ICON: MonochromeNavIconPair = {
  filled: BoxesIcon,
  outline: BoxIcon,
};

export function getNavMonochromeIcons(id: StaticNavTabId): MonochromeNavIconPair {
  return NAV_ICON_ENUM[id].monochrome;
}

export function getNavLaunchpadArtwork(id: MoreModuleId): IconSource {
  return LAUNCHPAD_ICONS[NAV_ICON_ENUM[id].launchpadKey];
}
