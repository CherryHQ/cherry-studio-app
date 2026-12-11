import { BottomSheet, ScrollInteractionBoundary, Section } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { ProviderAddressSection } from '../../components/ProviderConfiguration/components/ProviderAddressSection';
import { ProviderConnectionTestSection } from '../../components/ProviderConfiguration/components/ProviderConnectionTestSection';
import { ProviderIdentitySection } from '../../components/ProviderConfiguration/components/ProviderIdentitySection';
import { isVertexAuthConfigured } from '../../components/ProviderConfiguration/utils/providerVertexAuth';
import { DeepseekSafetySetting } from './DeepseekSafetySetting';

export type ProviderDetailMoreSheetProps = {
  isDeleting: boolean;
  isVirtualPreset: boolean;
  onAddModelManually: () => void;
  onClose: () => void;
  onDelete: () => void;
  open: boolean;
  value: ProviderConfigurationValue | undefined;
};

export function hasProviderDetailMoreItems(
  value: ProviderConfigurationValue | undefined,
  isVirtualPreset: boolean,
): boolean {
  if (!value) return false;
  const isCustomProvider = !value.presetProviderId;
  const hasAddress = value.address.kind !== 'none';
  const isDeepseek = (value.presetProviderId ?? value.providerId) === 'deepseek';
  return !isVirtualPreset || isCustomProvider || hasAddress || isDeepseek;
}

/** Additional provider settings and maintenance actions. */
export function ProviderDetailMoreSheet({
  isDeleting,
  isVirtualPreset,
  onAddModelManually,
  onClose,
  onDelete,
  open,
  value,
}: ProviderDetailMoreSheetProps) {
  const { t } = useTranslation();

  if (!value) return null;

  const isCustomProvider = !value.presetProviderId;
  const showConnectionTest =
    !isVirtualPreset &&
    Boolean(value.models && (value.apiKeys || value.account?.signedIn || value.vertexAuth));

  const handleManualAdd = () => {
    onClose();
    onAddModelManually();
  };

  const handleDeletePress = () => {
    onClose();
    onDelete();
  };

  return (
    <BottomSheet
      avoidKeyboard
      bodyInset="none"
      onClose={onClose}
      open={open}
      size="large"
      testID="provider-detail-more-sheet"
      title={value.name || t('common.more')}
    >
      <ScrollInteractionBoundary>
        {(scrollHandlers) => (
          <ScrollView
            {...scrollHandlers}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            <View className="gap-5 px-4 pt-2 pb-10">
              {isCustomProvider ? <ProviderIdentitySection value={value} /> : null}

              {showConnectionTest && value.models ? (
                <ProviderConnectionTestSection
                  credentials={
                    value.vertexAuth
                      ? {
                          kind: 'service-account',
                          ready: isVertexAuthConfigured(value.vertexAuth.config),
                        }
                      : value.account?.signedIn
                        ? { kind: 'account' }
                        : {
                            kind: 'api-key',
                            keys: value.apiKeys ?? [],
                            optional: value.provider?.authOptional ?? false,
                          }
                  }
                  disabled={value.isBusy}
                  key={`${value.providerId}:${value.connectionKey ?? ''}`}
                  models={value.models}
                  providerId={value.providerId}
                />
              ) : null}

              <ProviderAddressSection value={value} />

              {(value.presetProviderId ?? value.providerId) === 'deepseek' ? (
                <DeepseekSafetySetting />
              ) : null}

              {!isVirtualPreset ? (
                <Section>
                  <Section.Item
                    disabled={value.isBusy}
                    label={t('settings.provider.models.addTitle')}
                    onPress={handleManualAdd}
                    showChevron={false}
                    testID="provider-detail-more-add-model"
                  />
                </Section>
              ) : null}

              {!isVirtualPreset ? (
                <Section>
                  <Section.Item
                    destructive
                    disabled={isDeleting || value.isBusy}
                    label={t('settings.provider.deleteProvider')}
                    onPress={handleDeletePress}
                    showChevron={false}
                    testID="provider-detail-more-delete-provider"
                  />
                </Section>
              ) : null}
            </View>
          </ScrollView>
        )}
      </ScrollInteractionBoundary>
    </BottomSheet>
  );
}
