import { Button, FormPage } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';

export function TextNodeEditor({
  text,
  onEdit,
  onDone,
}: {
  text: string;
  onEdit(text: string, group: symbol): void;
  onDone(): void;
}) {
  const { t } = useI18n();
  const [group] = useState(() => Symbol());
  return (
    <FormPage>
      <FormPage.TextArea
        accessibilityLabel={t('videoStudio.text')}
        value={text}
        onChangeText={(value) => onEdit(value, group)}
        placeholder={t('videoStudio.prompt')}
      />
      <Button onPress={onDone}>
        <Button.Label>{t('common.done')}</Button.Label>
      </Button>
    </FormPage>
  );
}
