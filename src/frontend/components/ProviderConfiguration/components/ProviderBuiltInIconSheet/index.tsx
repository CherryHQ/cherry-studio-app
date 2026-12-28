import { Button, IconPickerBottomSheet } from '@cherrystudio/ui/components';
import { PROVIDER_ICONS, type ProviderIconKey } from '@cherrystudio/ui/icons/providers';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { ProviderCatalogEntry } from '@/shared/contracts/providers';
import { formatProviderLogoKey, parseProviderLogoKey } from '@/shared/utils/providerLogo';

import { buildProviderBuiltInIconSections } from '../../utils/providerBuiltInIcons';

const EMPTY_CATALOG_ENTRIES: readonly ProviderCatalogEntry[] = [];

type ProviderBuiltInIconSheetProps = {
  hasUploadedAvatar: boolean;
  logoKey: string | null;
  onClose: () => void;
  onResetDefault: () => Promise<unknown> | void;
  onSelectLogoKey: (logoKey: string) => Promise<unknown> | void;
  open: boolean;
};

export function ProviderBuiltInIconSheet({
  hasUploadedAvatar,
  logoKey,
  onClose,
  onResetDefault,
  onSelectLogoKey,
  open,
}: ProviderBuiltInIconSheetProps) {
  const { t } = useI18n();
  const providers = useBackendModule('providers');
  const { data: catalogEntries = EMPTY_CATALOG_ENTRIES } = useQuery({
    enabled: open,
    queryFn: providers.listCatalog,
    queryKey: queryKeys.providers.catalog(),
  });

  const sections = useMemo(
    () =>
      buildProviderBuiltInIconSections({
        allTitle: t('settings.provider.avatar.allIcons'),
        catalogEntries,
        recommendedTitle: t('settings.provider.avatar.recommended'),
      }),
    [catalogEntries, t],
  );

  const parsedLogoId = parseProviderLogoKey(logoKey);
  const selectedValue: ProviderIconKey | null =
    !hasUploadedAvatar && parsedLogoId && parsedLogoId in PROVIDER_ICONS
      ? (parsedLogoId as ProviderIconKey)
      : null;
  const canResetDefault = hasUploadedAvatar || Boolean(logoKey);

  return (
    <IconPickerBottomSheet
      headerAction={
        canResetDefault ? (
          <Button
            onPress={() => {
              onClose();
              void onResetDefault();
            }}
            size="xs"
            testID="provider-built-in-icon-reset"
            variant="link"
          >
            {t('settings.provider.avatar.resetDefault')}
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onSelect={(iconId) => void onSelectLogoKey(formatProviderLogoKey(iconId))}
      open={open}
      search={{
        accessibilityLabel: t('settings.provider.avatar.searchPlaceholder'),
        clearAccessibilityLabel: t('common.clear'),
        emptyDescription: t('settings.provider.avatar.searchEmptyDescription'),
        emptyTitle: t('settings.provider.avatar.searchEmptyTitle'),
        placeholder: t('settings.provider.avatar.searchPlaceholder'),
      }}
      sections={sections}
      selectedValue={selectedValue}
      testID="provider-built-in-icon-sheet"
      title={t('settings.provider.avatar.chooseBuiltIn')}
    />
  );
}
