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
import NavMcpIcon from '@cherrystudio/app-icons/icons/nav-mcp';
import NavMcpFilledIcon from '@cherrystudio/app-icons/icons/nav-mcp-filled';
import NavMoreIcon from '@cherrystudio/app-icons/icons/nav-more';
import NavMoreFilledIcon from '@cherrystudio/app-icons/icons/nav-more-filled';
import NavPluginsIcon from '@cherrystudio/app-icons/icons/nav-plugins';
import NavPluginsFilledIcon from '@cherrystudio/app-icons/icons/nav-plugins-filled';
import NavSkillsIcon from '@cherrystudio/app-icons/icons/nav-skills';
import NavSkillsFilledIcon from '@cherrystudio/app-icons/icons/nav-skills-filled';
import NavSshIcon from '@cherrystudio/app-icons/icons/nav-ssh';
import NavSshFilledIcon from '@cherrystudio/app-icons/icons/nav-ssh-filled';
import NavToolsIcon from '@cherrystudio/app-icons/icons/nav-tools';
import NavToolsFilledIcon from '@cherrystudio/app-icons/icons/nav-tools-filled';
import { NavigationDock, type DockIconProps } from '@cherrystudio/ui/components';
import type { ReactElement } from 'react';

import { isMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';

import type { NavTabId, StaticNavTabId } from './navRouteManifest';

type DualStateIconEntry = {
  filled: LucideIconComponent;
  outline: LucideIconComponent;
};

const NAV_ICON_BY_TAB = {
  chat: { filled: NavChatFilledIcon, outline: NavChatIcon },
  agents: { filled: NavAgentsFilledIcon, outline: NavAgentsIcon },
  more: { filled: NavMoreFilledIcon, outline: NavMoreIcon },
  skills: { filled: NavSkillsFilledIcon, outline: NavSkillsIcon },
  miniApps: { filled: BoxesIcon, outline: BoxIcon },
  agentMarket: { filled: NavMarketplaceFilledIcon, outline: NavMarketplaceIcon },
  drawings: { filled: NavDrawingsFilledIcon, outline: NavDrawingsIcon },
  files: { filled: NavFilesFilledIcon, outline: NavFilesIcon },
  plugins: { filled: NavPluginsFilledIcon, outline: NavPluginsIcon },
  mcp: { filled: NavMcpFilledIcon, outline: NavMcpIcon },
  builtinTools: { filled: NavToolsFilledIcon, outline: NavToolsIcon },
  devices: { filled: NavDevicesFilledIcon, outline: NavDevicesIcon },
  ssh: { filled: NavSshFilledIcon, outline: NavSshIcon },
} as const satisfies Record<StaticNavTabId, DualStateIconEntry>;

/** Route identity selects the artwork. The dock supplies all rendering parameters. */
export function NavIcon({
  id,
  filled,
  miniAppIconUri,
  ...props
}: DockIconProps & { id: NavTabId; miniAppIconUri?: string | null }): ReactElement {
  if (isMiniAppDockTabId(id)) {
    if (miniAppIconUri) {
      return <NavigationDock.ImageIcon size={props.size} uri={miniAppIconUri} />;
    }
    const FallbackIcon = filled ? BoxesIcon : BoxIcon;
    return <FallbackIcon {...props} />;
  }
  const entry = NAV_ICON_BY_TAB[id];
  const Icon = filled ? entry.filled : entry.outline;
  return <Icon {...props} />;
}
