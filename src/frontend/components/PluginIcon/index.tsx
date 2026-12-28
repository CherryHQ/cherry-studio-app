import type { LucideIconComponent } from '@cherrystudio/app-icons';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import { type ImageSource, BrandAvatar, type BrandTileProps } from '@cherrystudio/ui/components';

import opticalScales from '@/assets/plugins/optical-scales.json';
import type { PluginIconId } from '@/frontend/utils/pluginIcons';

const ICONS = {
  amap: { source: require('@/assets/plugins/amap.webp'), tint: false },
  dingtalk: { source: require('@/assets/plugins/dingtalk.webp'), tint: false },
  feishu: { source: require('@/assets/plugins/feishu.webp'), tint: false },
  github: { source: require('@/assets/plugins/github.webp'), tint: true },
  notion: { source: require('@/assets/plugins/notion.webp'), tint: true },
  wecom: { source: require('@/assets/plugins/wecom.webp'), tint: false },
} satisfies Record<PluginIconId, { source: number; tint: boolean }>;

export function PluginIcon({
  glyph = FileTextIcon,
  icon,
  size,
  source,
}: {
  /** Interface glyph drawn when there is no artwork, such as a built-in tool's symbol. */
  glyph?: LucideIconComponent;
  icon?: string;
  size?: BrandTileProps['size'];
  /** Untinted artwork from outside the plugin catalog, such as an MCP or web search provider mark. */
  source?: ImageSource | number;
}) {
  const iconId = icon && Object.hasOwn(ICONS, icon) ? (icon as PluginIconId) : undefined;
  const artwork = iconId ? ICONS[iconId] : source ? { source, tint: false } : undefined;
  return (
    <BrandAvatar.Tile
      artwork={artwork}
      glyph={glyph}
      scale={iconId ? opticalScales[iconId] : undefined}
      size={size}
    />
  );
}
