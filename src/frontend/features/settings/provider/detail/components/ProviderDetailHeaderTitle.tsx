import { DisclosurePanel } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { ProviderAvatar } from '@/frontend/components/Avatar';

export type ProviderDetailHeaderTitleProps = {
  isConfigOpen: boolean;
  isConfigured: boolean;
  isSyncMode: boolean;
  isSyncing: boolean;
  logoKey?: string | null;
  onToggleConfig: () => void;
  presetProviderId?: string;
  providerId: string;
  providerName: string;
};

export function ProviderDetailHeaderTitle({
  isConfigOpen,
  isConfigured,
  isSyncMode,
  isSyncing,
  logoKey,
  onToggleConfig,
  presetProviderId,
  providerId,
  providerName,
}: ProviderDetailHeaderTitleProps) {
  const { t } = useTranslation();
  return (
    <DisclosurePanel.Title
      renderAvatar={(size) => (
        <ProviderAvatar
          logoKey={logoKey}
          presetProviderId={presetProviderId}
          providerId={providerId}
          providerName={providerName}
          size={size}
        />
      )}
      expanded={isConfigOpen}
      label={providerName}
      hint={t('settings.provider.detail.toggleConfigHint')}
      onToggle={isConfigured && !isSyncMode ? onToggleConfig : undefined}
      pending={isSyncing}
      pendingLabel={isSyncMode ? undefined : t('settings.provider.detail.syncing')}
      pendingTestID="provider-detail-sync-subtitle"
      testID="provider-detail-header-title"
    />
  );
}
