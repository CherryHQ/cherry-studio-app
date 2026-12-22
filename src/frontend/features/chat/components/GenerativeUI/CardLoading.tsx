import { InteractionCard } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

export function CardLoading() {
  const { t } = useTranslation();
  return <InteractionCard.Inline loadingLabel={t('chat.interactive.loading')} />;
}
