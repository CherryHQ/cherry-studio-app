import { Section } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { ProviderAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import type { ProviderCatalogEntry } from '@/shared/contracts';

import { ProviderAccountBadge } from './ProviderAccountBadge';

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
    <Section.Item
      accessibilityLabel={[
        entry.name,
        supportsSignIn ? t('settings.provider.account.signInSupported') : undefined,
      ]
        .filter(Boolean)
        .join(', ')}
      label={
        <View className="min-w-0 flex-row items-center gap-2">
          <Text className="min-w-0 shrink text-base text-foreground" numberOfLines={1}>
            {entry.name}
          </Text>
          {supportsSignIn ? <ProviderAccountBadge /> : null}
        </View>
      }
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
