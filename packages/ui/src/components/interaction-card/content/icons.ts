import ArrowDownIcon from '@cherrystudio/app-icons/icons/arrow-down';
import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import CircleXIcon from '@cherrystudio/app-icons/icons/circle-x';
import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import LightbulbIcon from '@cherrystudio/app-icons/icons/lightbulb';
import LinkIcon from '@cherrystudio/app-icons/icons/link';
import MapPinIcon from '@cherrystudio/app-icons/icons/map-pin';
import PlaneIcon from '@cherrystudio/app-icons/icons/plane';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import UtensilsIcon from '@cherrystudio/app-icons/icons/utensils';
import type { GlyphProps } from '@ui/components/typography/glyph';

export const icons = {
  info: InfoIcon,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
  error: CircleXIcon,
  check: CheckIcon,
  clock: ClockIcon,
  calendar: CalendarIcon,
  location: MapPinIcon,
  'trend-up': ArrowUpIcon,
  'trend-down': ArrowDownIcon,
  idea: LightbulbIcon,
  flight: PlaneIcon,
  food: UtensilsIcon,
  link: LinkIcon,
  file: FileTextIcon,
} satisfies Record<string, GlyphProps['icon']>;

export type IconName = keyof typeof icons;
