import { Button, Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { useI18n } from '@/frontend/i18n';
import type { WebSearchProviderPreset } from '@/shared/data/presets/webSearchProviders';
import type {
  WebSearchCapability,
  WebSearchProviderId,
  WebSearchProviderOverride,
  WebSearchProviderOverrides,
} from '@/shared/data/types/webSearch';

import { WebSearchApiServiceFieldGroup } from '../../apiService/components/WebSearchApiServiceFieldGroup';
import { useWebSearchProviderCheck } from '../../apiService/hooks/useWebSearchProviderCheck';
import {
  WebSearchApiManagementContext,
  type WebSearchApiManagementContextValue,
} from '../../context/WebSearchApiManagementContext';
import {
  getWebSearchProviderCapability,
  getWebSearchProviderCheckPlacement,
  getWebSearchProviderDetailSections,
  isSelfHostedWebSearchProvider,
  mergeWebSearchProviderOverride,
} from '../../utils/providerSettings';

type WebSearchApiManagementSectionProps = {
  capability: WebSearchCapability;
  children: React.ReactNode;
  onProviderOverrideChange: (
    providerId: WebSearchProviderId,
    patch: WebSearchProviderOverride,
  ) => void;
  provider: WebSearchProviderPreset;
  providerOverrides: WebSearchProviderOverrides;
};

export function WebSearchApiManagementSection({
  capability,
  children,
  onProviderOverrideChange,
  provider,
  providerOverrides,
}: WebSearchApiManagementSectionProps) {
  const { t } = useI18n();
  const router = useRouter();
  const providerOverride = providerOverrides[provider.id];
  const providerCapability = getWebSearchProviderCapability(provider, capability);
  const { isChecking, startCheck } = useWebSearchProviderCheck(provider.id, capability);
  const linkedDeepseek = provider.id === 'deepseek';

  const openZhipuApiKeySettings = useCallback(() => {
    router.push(
      destinations.provider.detail({
        providerId: 'zhipu',
        providerName: 'ZhiPu',
      }),
    );
  }, [router]);

  if (!providerCapability) {
    // A stored selection the provider no longer serves; the picker is all there is to show.
    return <Section>{children}</Section>;
  }

  const check = (patch: WebSearchProviderOverride) => {
    const override = mergeWebSearchProviderOverride(
      { [provider.id]: providerOverride },
      provider.id,
      patch,
    )[provider.id];
    // Several keys rotate; a check answers for the first one.
    void startCheck({ ...override, apiKeys: override?.apiKeys?.slice(0, 1) });
  };

  const contextValue: WebSearchApiManagementContextValue = {
    actions: {
      check,
      onProviderOverrideChange,
      openZhipuApiKeySettings,
    },
    meta: {
      t,
    },
    state: {
      capability,
      checkPlacement: getWebSearchProviderCheckPlacement(provider, capability),
      isChecking,
      provider,
      providerCapability,
      providerOverride,
    },
  };

  return (
    <WebSearchApiManagementContext value={contextValue}>
      <Section
        footer={
          provider.id === 'fetch'
            ? t('settings.websearch.provider.localExtractionDescription')
            : isSelfHostedWebSearchProvider(provider, capability)
              ? t('settings.websearch.provider.selfHostedDescription')
              : undefined
        }
      >
        {children}
        {linkedDeepseek
          ? [
              <ProviderCredentialsLink
                key="deepseek-keys"
                providerId="deepseek"
                providerName="DeepSeek"
              />,
              <Section.Item key="deepseek-check">
                <Button
                  loading={isChecking}
                  onPress={() => {
                    void startCheck({});
                  }}
                  variant="secondary"
                >
                  {t('settings.websearch.provider.check')}
                </Button>
              </Section.Item>,
            ]
          : getWebSearchProviderDetailSections(provider, capability).map((section) => (
              <WebSearchApiServiceFieldGroup key={section.type} section={section} />
            ))}
      </Section>
    </WebSearchApiManagementContext>
  );
}
