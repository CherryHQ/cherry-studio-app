import { Section, useToast } from '@cherrystudio/ui/components';

import { usePreference } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

export function DeepseekSafetySetting() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [enabled, setEnabled] = usePreference('chat.deepseek.safety_check');
  return (
    <Section>
      <Section.SwitchItem
        description={t('deepseek.safetyCheckDescription')}
        label={t('deepseek.safetyCheck')}
        onValueChange={(value) => {
          void setEnabled(value).catch(() =>
            toast.show({ label: t('settings.provider.apiService.saveFailed'), variant: 'danger' }),
          );
        }}
        value={enabled}
      />
    </Section>
  );
}
