import type { SectionItemPressProps } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { PreferenceSwitchItem } from '../../components/PreferenceSwitchItem';

export function NshTranscriptSetting(props: SectionItemPressProps) {
  const { t } = useTranslation();
  return (
    <PreferenceSwitchItem
      {...props}
      preferenceKey="ui.chat.nsh_transcript_enabled"
      labelKey="settings.nshTranscript.title"
      badge={t('settings.nshTranscript.badge')}
      failedKey="settings.nshTranscript.saveFailed"
      options={{ optimistic: false }}
      testID="settings-nsh-transcript"
    />
  );
}
NshTranscriptSetting.sectionItem = true as const;
