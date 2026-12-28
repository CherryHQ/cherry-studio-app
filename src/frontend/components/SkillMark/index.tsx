import type { LucideIconComponent } from '@cherrystudio/app-icons';
import BookOpenIcon from '@cherrystudio/app-icons/icons/book-open';
import BotIcon from '@cherrystudio/app-icons/icons/bot';
import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import CodeIcon from '@cherrystudio/app-icons/icons/code';
import CpuIcon from '@cherrystudio/app-icons/icons/cpu';
import DatabaseIcon from '@cherrystudio/app-icons/icons/database';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import PaletteIcon from '@cherrystudio/app-icons/icons/palette';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import WorkflowIcon from '@cherrystudio/app-icons/icons/workflow';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { Catalog, type CatalogMarkSize } from '@cherrystudio/ui/components';

import { getSkillSourceAvatarUrl } from './skillSourceAvatar';

const SKILL_ICONS: Record<string, LucideIconComponent> = {
  'book-open': BookOpenIcon,
  bot: BotIcon,
  brain: BrainIcon,
  code: CodeIcon,
  cpu: CpuIcon,
  database: DatabaseIcon,
  'file-text': FileTextIcon,
  palette: PaletteIcon,
  sparkles: SparklesIcon,
  terminal: TerminalIcon,
  workflow: WorkflowIcon,
  wrench: WrenchIcon,
};

const DOMAIN_FALLBACK_ICONS: Record<string, LucideIconComponent> = {
  'AI & Agents': BotIcon,
  Automation: WorkflowIcon,
  'Data & Analytics': DatabaseIcon,
  Design: PaletteIcon,
  'Developer Tools': CodeIcon,
  Documentation: BookOpenIcon,
  Productivity: SparklesIcon,
  'Web Development': CodeIcon,
};

export type SkillMarkProps = {
  domain?: string | null;
  githubRepoUrl?: string | null;
  icon?: string | null;
  size?: CatalogMarkSize;
  sourceUrl?: string | null;
};

/**
 * Resolves a Skill's visual mark, aligned with Desktop `MarketplaceSkillIcon`:
 * explicit Lucide icon name first, then GitHub owner avatar with fallback icon,
 * then domain-derived or shared tool-case glyph.
 */
export function SkillMark({ domain, githubRepoUrl, icon, size, sourceUrl }: SkillMarkProps) {
  const explicitIcon = icon?.trim();
  const mappedIcon =
    explicitIcon && Object.hasOwn(SKILL_ICONS, explicitIcon)
      ? SKILL_ICONS[explicitIcon]!
      : undefined;
  const domainIcon =
    domain && Object.hasOwn(DOMAIN_FALLBACK_ICONS, domain)
      ? DOMAIN_FALLBACK_ICONS[domain]!
      : undefined;
  const fallbackIcon = mappedIcon ?? domainIcon ?? ToolCaseIcon;
  const avatarUrl = mappedIcon
    ? null
    : (getSkillSourceAvatarUrl(githubRepoUrl) ?? getSkillSourceAvatarUrl(sourceUrl));

  return <Catalog.Mark icon={fallbackIcon} imageUri={avatarUrl ?? undefined} size={size} />;
}

export { getSkillSourceAvatarUrl, getSkillSourceOwner } from './skillSourceAvatar';
