import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import { Section, Glyph } from '@cherrystudio/ui/components';
import { memo } from 'react';

import { useI18n } from '@/frontend/i18n';

export const ProviderQuickActionsSection = memo(function ProviderQuickActionsSection({
  onOpenDesktopSync,
}: {
  onOpenDesktopSync: () => void;
}) {
  const { t } = useI18n();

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
