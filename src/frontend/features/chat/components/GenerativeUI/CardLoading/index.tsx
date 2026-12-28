import { InteractionCard } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

export function CardLoading() {
  const { t } = useI18n();
  return <InteractionCard.Inline loadingLabel={t('chat.interactive.loading')} />;
}
