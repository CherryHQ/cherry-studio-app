import type { LucideIconComponent } from '@cherrystudio/app-icons';
import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CodeIcon from '@cherrystudio/app-icons/icons/code';
import DatabaseIcon from '@cherrystudio/app-icons/icons/database';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import GaugeIcon from '@cherrystudio/app-icons/icons/gauge';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import HeartPulseIcon from '@cherrystudio/app-icons/icons/heart-pulse';
import ListChecksIcon from '@cherrystudio/app-icons/icons/list-checks';
import PackageIcon from '@cherrystudio/app-icons/icons/package';
import PaletteIcon from '@cherrystudio/app-icons/icons/palette';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import type { MiniAppBadgeTone, MiniAppIconId } from '@cherrystudio/mini-apps';

export const MINI_APP_ICON_COMPONENTS: Readonly<Record<MiniAppIconId, LucideIconComponent>> = {
  sparkles: SparklesIcon,
  code: CodeIcon,
  database: DatabaseIcon,
  calendar: CalendarIcon,
  'list-checks': ListChecksIcon,
  gauge: GaugeIcon,
  palette: PaletteIcon,
  'file-text': FileTextIcon,
  globe: GlobeIcon,
  'heart-pulse': HeartPulseIcon,
  package: PackageIcon,
  wrench: WrenchIcon,
};

export const MINI_APP_ICON_LABEL_KEYS: Readonly<Record<MiniAppIconId, string>> = {
  sparkles: 'miniApps.icon.sparkles',
  code: 'miniApps.icon.code',
  database: 'miniApps.icon.database',
  calendar: 'miniApps.icon.calendar',
  'list-checks': 'miniApps.icon.listChecks',
  gauge: 'miniApps.icon.gauge',
  palette: 'miniApps.icon.palette',
  'file-text': 'miniApps.icon.fileText',
  globe: 'miniApps.icon.globe',
  'heart-pulse': 'miniApps.icon.heartPulse',
  package: 'miniApps.icon.package',
  wrench: 'miniApps.icon.wrench',
};

export const MINI_APP_TONE_LABEL_KEYS: Readonly<Record<MiniAppBadgeTone, string>> = {
  indigo: 'miniApps.tone.indigo',
  green: 'miniApps.tone.green',
  teal: 'miniApps.tone.teal',
  blue: 'miniApps.tone.blue',
  violet: 'miniApps.tone.violet',
  amber: 'miniApps.tone.amber',
  red: 'miniApps.tone.red',
  slate: 'miniApps.tone.slate',
};

export function getMiniAppIconComponent(icon: MiniAppIconId): LucideIconComponent {
  return MINI_APP_ICON_COMPONENTS[icon] ?? SparklesIcon;
}
