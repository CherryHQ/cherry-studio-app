import { useToast } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

export function useVoiceSettingSave() {
  const { t } = useTranslation();
  const { toast } = useToast();
  return (save: Promise<void>) => {
    void save.catch(() => {
      toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
    });
  };
}
