import { Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';

import { PluginIcon } from '@/frontend/components/PluginIcon';
import { useI18n } from '@/frontend/i18n';
import type { PluginCatalogEntry } from '@/shared/data/types/plugin';

export function PluginIdentity({
  entry,
  description,
}: {
  entry: PluginCatalogEntry;
  description?: string;
}) {
  const { t } = useI18n();
  return (
    <Inline gap="group">
      <PluginIcon icon={entry.icon} size="large" />
      <ContentStack gap="tight" size="remaining">
        <Typography.SectionTitle accessibilityRole="header">
          {t(`plugins.catalog.${entry.id}.name`)}
        </Typography.SectionTitle>
        <Typography.Description>
          {description ?? t(`plugins.catalog.${entry.id}.summary`)}
        </Typography.Description>
      </ContentStack>
    </Inline>
  );
}
