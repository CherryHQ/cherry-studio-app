import { RecordingControl } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

/** Takes the leading slot while dictating: discards the dictation and restores the draft. */
export function DictationCancelAction({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <RecordingControl.Cancel
      label={t('voice.dictation.cancel')}
      onCancel={onCancel}
      testID="chat-composer-dictation-cancel"
    />
  );
}
