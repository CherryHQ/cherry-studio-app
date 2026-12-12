import { Typography } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { PluginIcon } from '@/frontend/components/PluginIcon';
import type { PluginCatalogEntry } from '@/shared/data/types/plugin';

export function PluginIdentity({ entry }: { entry: PluginCatalogEntry }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-4">
      <PluginIcon icon={entry.icon} size="large" />
      <View className="min-w-0 flex-1 gap-1">
        <Typography.SectionTitle accessibilityRole="header">
          {t(`plugins.catalog.${entry.id}.name`)}
        </Typography.SectionTitle>
        <Typography.Description>{t(`plugins.catalog.${entry.id}.summary`)}</Typography.Description>
      </View>
    </View>
  );
}
