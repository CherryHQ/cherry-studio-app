import type { TextKey } from '@/frontend/i18n';

import type { BuiltInToolIcon } from './builtInToolIcon/builtInToolIcon.types';

export type BuiltInToolDisplay = BuiltInToolIcon & {
  titleKey: TextKey;
};
