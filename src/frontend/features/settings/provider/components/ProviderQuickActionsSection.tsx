import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import { Section, Glyph } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

export const ProviderQuickActionsSection = memo(function ProviderQuickActionsSection({
  onOpenDesktopSync,
}: {
  onOpenDesktopSync: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Section testID="provider-quick-actions">
      <Section.Item
        label={t('settings.provider.desktopSync.menuLabel')}
        leading={<Glyph icon={MonitorIcon} />}
        onPress={onOpenDesktopSync}
        showChevron={false}
        testID="provider-quick-desktop-sync"
      />
    </Section>
  );
});
