import {
  BottomSheet,
  ScrollInteractionBoundary,
  Section,
  Sortable,
  useSortableScrollController,
} from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { ProviderAccountSection } from '../../components/ProviderConfiguration/components/ProviderAccountSection';
import { ProviderAddressSection } from '../../components/ProviderConfiguration/components/ProviderAddressSection';
import { ProviderApiKeysSection } from '../../components/ProviderConfiguration/components/ProviderApiKeysSection';
import { ProviderConnectionTestSection } from '../../components/ProviderConfiguration/components/ProviderConnectionTestSection';
import { ProviderIdentitySection } from '../../components/ProviderConfiguration/components/ProviderIdentitySection';
import { ProviderVertexAuthSection } from '../../components/ProviderConfiguration/components/ProviderVertexAuthSection';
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

/**
 * Low-frequency power tools bottom sheet opened via top-right `...`:
 * connection test, API address & protocol, full multi-key management & rotation, OAuth account,
 * Vertex auth, DeepSeek safety check, manual model addition, and destructive provider deletion.
 */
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
  const scroll = useSortableScrollController<ScrollViewInstance>();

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
      <Sortable.Root scrollController={scroll.controller}>
        {({ isDragging }) => (
          <ScrollInteractionBoundary>
            {(scrollHandlers) => (
              <ScrollView
                {...scrollHandlers}
                contentContainerStyle={styles.content}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                onScroll={scroll.onScroll}
                ref={scroll.setRef}
                scrollEnabled={!isDragging}
                showsVerticalScrollIndicator={false}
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

                  {value.apiKeys !== null ? (
                    <ProviderApiKeysSection apiKeys={value.apiKeys} value={value} />
                  ) : null}

                  {value.account && !isVirtualPreset ? (
                    <ProviderAccountSection
                      account={value.account}
                      providerId={value.providerId}
                      providerName={value.name}
                    />
                  ) : null}

                  {value.vertexAuth ? (
                    <ProviderVertexAuthSection auth={value.vertexAuth} disabled={value.isBusy} />
                  ) : null}

                  {value.provider?.id === 'deepseek' ? <DeepseekSafetySetting /> : null}

                  {!isVirtualPreset ? (
                    <Section>
                      <Section.Item
                        disabled={value.isBusy}
                        label={t('settings.provider.models.addTitle')}
                        onPress={handleManualAdd}
                        showChevron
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
        )}
      </Sortable.Root>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
});
