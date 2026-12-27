import type { TextKey } from '@/frontend/i18n';

import type { BuiltInToolIcon } from './builtInToolIcon/builtInToolIcon.types';
import type { BuiltInToolIconName } from './definitions';

export type BuiltInToolDisplay = BuiltInToolIcon & {
  iconName: BuiltInToolIconName;
  titleKey: TextKey;
};
