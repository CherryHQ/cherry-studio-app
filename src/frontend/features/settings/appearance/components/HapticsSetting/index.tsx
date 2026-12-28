import type { SectionItemPressProps } from '@cherrystudio/ui/components';

import { PreferenceSwitchItem } from '../../../components/PreferenceSwitchItem';

export function HapticsSetting(props: SectionItemPressProps) {
  return (
    <PreferenceSwitchItem
      {...props}
      preferenceKey="ui.haptics.enabled"
      labelKey="settings.haptics.title"
      failedKey="settings.haptics.saveFailed"
      testID="settings-haptics"
    />
  );
}
HapticsSetting.sectionItem = true as const;
