import { Section, Badge } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { ProviderAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import type { ProviderCatalogEntry } from '@/shared/contracts';

export const ProviderCatalogListRow = memo(function ProviderCatalogListRow({
  entry,
  onOpen,
}: {
  entry: ProviderCatalogEntry;
  onOpen: (entry: ProviderCatalogEntry) => void;
}) {
  const { t } = useTranslation();
  const accounts = useBackendModule('providers').accounts;
  const supportsSignIn = accounts.getCapabilities(entry).signIn;

  return (
    <Section.IdentityItem
      accessibilityLabel={[
        entry.name,
        supportsSignIn ? t('settings.provider.account.signInSupported') : undefined,
      ]
        .filter(Boolean)
        .join(', ')}
      label={entry.name}
      labelAccessory={supportsSignIn ? <Badge label="OAuth" /> : undefined}
      leading={
        <ProviderAvatar
          presetProviderId={entry.presetProviderId ?? entry.id}
          providerId={entry.id}
          providerName={entry.name}
        />
      }
      onPress={() => onOpen(entry)}
      showChevron={false}
      testID={`provider-row-${entry.id}`}
    />
  );
});
