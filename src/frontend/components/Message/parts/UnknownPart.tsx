import { MessagePart } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

export function UnknownPart() {
  const { t } = useI18n();

  return <MessagePart.Unknown label={t('chat.message.unknownPart')} />;
}
