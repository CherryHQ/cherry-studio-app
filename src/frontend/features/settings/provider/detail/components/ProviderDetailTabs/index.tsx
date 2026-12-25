import { Tabs } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import { type ProviderDetailTabsProps, providerDetailTabs } from './types';

const labelKeys = {
  configuration: 'settings.provider.tabs.configuration',
  models: 'settings.provider.tabs.models',
} as const;

export function ProviderDetailTabs({ onTabChange, tab }: ProviderDetailTabsProps) {
  const { t } = useI18n();

  return (
    <Tabs
      items={providerDetailTabs.map((item) => ({
        label: t(labelKeys[item]),
        testID: `provider-detail-tab-${item}`,
        value: item,
      }))}
      layout="hug"
      onValueChange={onTabChange}
      value={tab}
    />
  );
}
