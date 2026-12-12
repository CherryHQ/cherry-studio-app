import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import {
  Button,
  DisclosureContent,
  ScrollInteractionBoundary,
  Section,
  Sortable,
  useSortableScrollController,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BackendProvider, queryKeys, useBackendModule } from '@/frontend/data';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import {
  type Backend,
  ProviderAccountError,
  type ProviderAccountsModule,
  type ProviderAccountStatus,
} from '@/shared/contracts';

import { FirstApiKeyField } from '../../components/ProviderConfiguration/components/FirstApiKeyField';
import { ProviderAccountSection } from '../../components/ProviderConfiguration/components/ProviderAccountSection';
import { ProviderAddressSection } from '../../components/ProviderConfiguration/components/ProviderAddressSection';
import { ProviderApiKeysSection } from '../../components/ProviderConfiguration/components/ProviderApiKeysSection';
import { ProviderVertexAuthSection } from '../../components/ProviderConfiguration/components/ProviderVertexAuthSection';
import { isProviderConfigurationReady } from '../utils/providerDetailAutoSync';

const MAX_DRAWER_SCROLL_HEIGHT = 420;

export type ProviderDetailConfigPanelProps = {
  inlineError?: string | null;
  isConfigured: boolean;
  isOpen: boolean;
  isVirtualPreset: boolean;
  onClose: () => void;
  onCredentialsCommitted: () => void;
  onEnsurePresetImported: () => Promise<unknown>;
  value: ProviderConfigurationValue | undefined;
};

export function ProviderDetailConfigPanel({
  inlineError,
  isConfigured,
  isOpen,
  isVirtualPreset,
  onClose,
  onCredentialsCommitted,
  onEnsurePresetImported,
  value,
}: ProviderDetailConfigPanelProps) {
  const [virtualValue, setVirtualValue] = useState<ProviderConfigurationValue>();
  const nextVirtualValue = value ? (isVirtualPreset ? value : undefined) : virtualValue;
  if (virtualValue !== nextVirtualValue) {
    setVirtualValue(nextVirtualValue);
  }
  // Import can replace the virtual draft before the saved queries are ready. Keep the
  // editors mounted across that gap, especially an OAuth login already in progress.
  const drawerValue = value ?? (virtualValue && { ...virtualValue, isBusy: true });
  const [isCompletingSetup, setIsCompletingSetup] = useState(false);
  // Mount with the first available draft so initial setup has natural height even after loading.
  if (!drawerValue) return null;
  const expanded = !isConfigured || isOpen || isCompletingSetup;

  return (
    <DisclosureContent animateOnMount={false} testID="provider-detail-config-panel">
      {expanded ? (
        <View className="gap-3 px-4 pt-2 pb-3">
          {inlineError ? <ConfigInlineErrorBanner message={inlineError} /> : null}
          <ConfigDrawer
            isConfigured={isConfigured}
            isOpen={isOpen}
            isVirtualPreset={isVirtualPreset}
            onClose={onClose}
            onCredentialsCommitted={onCredentialsCommitted}
            onEnsurePresetImported={onEnsurePresetImported}
            onSetupPendingChange={setIsCompletingSetup}
            value={isCompletingSetup ? { ...drawerValue, isBusy: true } : drawerValue}
          />
        </View>
      ) : null}
    </DisclosureContent>
  );
}

function ConfigInlineErrorBanner({ message }: { message: string }) {
  return (
    <View
      className="flex-row items-center gap-2 rounded-xl border border-error-border bg-error-subtle px-3 py-2"
      testID="provider-detail-auth-error"
    >
      <CircleAlertIcon className="size-4 shrink-0 text-error-subtle-foreground" />
      <Text className="min-w-0 flex-1 text-sm text-error-subtle-foreground">{message}</Text>
    </View>
  );
}

function ConfigDrawer({
  isConfigured,
  isOpen,
  isVirtualPreset,
  onClose,
  onCredentialsCommitted,
  onEnsurePresetImported,
  onSetupPendingChange,
  value,
}: Omit<ProviderDetailConfigPanelProps, 'inlineError' | 'value'> & {
  onSetupPendingChange: (pending: boolean) => void;
  value: ProviderConfigurationValue;
}) {
  const { t } = useTranslation();
  const scroll = useSortableScrollController<ScrollViewInstance>();
  const { account, actions, address, apiKeys, vertexAuth } = value;

  const commitSetup = useCommittedCallback(() => {
    haptics.success();
    Keyboard.dismiss();
    onCredentialsCommitted();
  });

  async function saveSetup(save: () => Promise<boolean>, next: ProviderConfigurationValue) {
    if (!isConfigured) onSetupPendingChange(true);
    try {
      const saved = await save();
      if (saved && !isConfigured && isProviderConfigurationReady(next)) commitSetup();
      return saved;
    } finally {
      if (!isConfigured) onSetupPendingChange(false);
    }
  }

  // Virtual key, address, and Vertex actions already import and patch in sequence.
  const drawerValue: ProviderConfigurationValue = {
    ...value,
    actions: {
      ...actions,
      addApiKey: (entry) =>
        saveSetup(() => actions.addApiKey(entry), {
          ...value,
          apiKeys: [...(apiKeys ?? []), entry],
        }),
      updateApiKey: (id, updates) =>
        saveSetup(() => actions.updateApiKey(id, updates), {
          ...value,
          apiKeys:
            apiKeys?.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry)) ?? null,
        }),
      setBaseUrl: (baseUrl) =>
        saveSetup(() => actions.setBaseUrl(baseUrl), {
          ...value,
          address: address.kind === 'primary' ? { ...address, baseUrl } : address,
        }),
      setDefaultEndpoint: (defaultChatEndpoint, baseUrl) =>
        saveSetup(() => actions.setDefaultEndpoint(defaultChatEndpoint, baseUrl), {
          ...value,
          address:
            address.kind === 'custom'
              ? {
                  ...address,
                  defaultChatEndpoint,
                  endpointUrls: { ...address.endpointUrls, [defaultChatEndpoint]: baseUrl },
                }
              : address,
        }),
      setEndpointUrl: (endpoint, baseUrl) =>
        saveSetup(() => actions.setEndpointUrl(endpoint, baseUrl), {
          ...value,
          address:
            address.kind === 'custom'
              ? { ...address, endpointUrls: { ...address.endpointUrls, [endpoint]: baseUrl } }
              : address,
        }),
    },
  };

  const needsCustomAddress =
    address.kind === 'custom' && !address.endpointUrls[address.defaultChatEndpoint]?.trim();
  const needsPrimaryAddress =
    address.kind === 'primary' &&
    value.provider?.authType !== 'iam-gcp' &&
    (!address.baseUrl.trim() || Boolean(value.provider?.authOptional && isVirtualPreset));
  const showQuickKey = !isConfigured && apiKeys?.length === 0;
  const needsSortable = !showQuickKey && apiKeys !== null;
  const [scrollContentHeight, setScrollContentHeight] = useState<number | null>(null);
  const updateScrollContentHeight = useCallback((height: number) => {
    const next = Math.ceil(height);
    if (next <= 0) return;
    setScrollContentHeight((previous) =>
      previous !== null && Math.abs(previous - next) <= 1 ? previous : next,
    );
  }, []);

  const estimatedHeight = Math.min(
    MAX_DRAWER_SCROLL_HEIGHT,
    (account ? 112 : 0) +
      (vertexAuth ? 180 : 0) +
      124 +
      (apiKeys?.length ?? 0) * 68 +
      (value.apiKeyUrl ? 48 : 0),
  );
  const resolvedContentHeight = scrollContentHeight ?? estimatedHeight;
  const boundedScrollHeight = Math.min(resolvedContentHeight, MAX_DRAWER_SCROLL_HEIGHT);

  const handleContinue = async () => {
    await saveSetup(async () => Boolean(await onEnsurePresetImported()), value);
  };

  const sections = (
    <View
      className="gap-3"
      onLayout={
        needsSortable
          ? (event) => updateScrollContentHeight(event.nativeEvent.layout.height)
          : undefined
      }
    >
      {account ? (
        <ConfigAccountSection
          isConfigured={isConfigured}
          isVirtualPreset={isVirtualPreset}
          onEnsurePresetImported={onEnsurePresetImported}
          onSetupCommitted={commitSetup}
          onSetupPendingChange={onSetupPendingChange}
          value={value}
          account={account}
        />
      ) : null}
      {vertexAuth ? (
        <ProviderVertexAuthSection
          auth={{
            config: vertexAuth.config,
            save: (config) =>
              saveSetup(() => vertexAuth.save(config), {
                ...value,
                vertexAuth: { ...vertexAuth, config },
              }),
          }}
          disabled={value.isBusy}
        />
      ) : null}
      {!isConfigured && (needsCustomAddress || needsPrimaryAddress) ? (
        <ProviderAddressSection value={drawerValue} />
      ) : null}
      {value.provider?.authOptional && isVirtualPreset ? (
        <Button
          disabled={value.isBusy}
          loading={value.isBusy}
          onPress={() => void handleContinue()}
          testID="provider-detail-auth-optional-continue"
        >
          {t('settings.provider.config.continue')}
        </Button>
      ) : null}
      {showQuickKey ? (
        <Section title={t('settings.provider.apiService.keys.title')}>
          <Section.Item>
            <FirstApiKeyField
              clipboardSuggestion={{ testID: 'provider-detail-paste-api-key' }}
              disabled={value.isBusy}
              onAdd={drawerValue.actions.addApiKey}
              submitOn="submitEditing"
              testID="provider-detail-first-api-key"
            />
          </Section.Item>
          {value.apiKeyUrl ? (
            <Section.Item
              accessibilityRole="link"
              label={t('onboarding.connection.getKey')}
              onPress={() => void openExternalUrl(value.apiKeyUrl ?? '')}
              testID="provider-detail-get-api-key"
            />
          ) : null}
        </Section>
      ) : apiKeys !== null ? (
        <ProviderApiKeysSection apiKeys={apiKeys} value={drawerValue} />
      ) : null}
    </View>
  );

  return (
    <>
      {needsSortable ? (
        <View style={{ height: boundedScrollHeight }}>
          <Sortable.Root scrollController={scroll.controller}>
            {({ isDragging }) => (
              <ScrollInteractionBoundary>
                {(scrollHandlers) => (
                  <ScrollView
                    {...scrollHandlers}
                    keyboardDismissMode="on-drag"
                    keyboardShouldPersistTaps="handled"
                    nestedScrollEnabled
                    onContentSizeChange={(_width, height) => updateScrollContentHeight(height)}
                    onScroll={scroll.onScroll}
                    ref={scroll.setRef}
                    scrollEnabled={!isDragging && resolvedContentHeight > MAX_DRAWER_SCROLL_HEIGHT}
                    style={styles.drawerScroll}
                  >
                    {sections}
                  </ScrollView>
                )}
              </ScrollInteractionBoundary>
            )}
          </Sortable.Root>
        </View>
      ) : (
        sections
      )}
      {isConfigured && isOpen ? (
        <View className="items-center">
          <Button
            icon={<ChevronUpIcon />}
            onPress={onClose}
            size="xs"
            testID="provider-detail-collapse-config"
            variant="ghost"
          >
            {t('settings.provider.detail.collapse')}
          </Button>
        </View>
      ) : null}
    </>
  );
}

const SIGNED_OUT_ACCOUNT: ProviderAccountStatus = {
  balance: null,
  displayName: null,
  email: null,
  signedIn: false,
  updatedAt: null,
};

function ConfigAccountSection({
  account,
  isConfigured,
  isVirtualPreset,
  onEnsurePresetImported,
  onSetupCommitted,
  onSetupPendingChange,
  value,
}: {
  account: NonNullable<ProviderConfigurationValue['account']>;
  isConfigured: boolean;
  isVirtualPreset: boolean;
  onEnsurePresetImported: () => Promise<unknown>;
  onSetupCommitted: () => void;
  onSetupPendingChange: (pending: boolean) => void;
  value: ProviderConfigurationValue;
}) {
  const providers = useBackendModule('providers');
  const queryClient = useQueryClient();
  const refreshKeys = useCommittedCallback(account.onKeysChanged);
  const { providerId } = value;
  const [startedFromVirtualPreset] = useState(isVirtualPreset);
  const imported = useRef(false);
  const shouldReadAccount = useCommittedCallback(() => !isVirtualPreset || imported.current);
  const ensureImported = useCommittedCallback(async () => {
    if (!isVirtualPreset || imported.current) return;
    if (!(await onEnsurePresetImported())) throw new ProviderAccountError('cancelled');
    imported.current = true;
  });
  const accountBackend = useMemo(() => {
    if (!startedFromVirtualPreset) return null;
    const accounts = providers.accounts;
    const scopedAccounts: ProviderAccountsModule = {
      begin: async (id) => {
        await ensureImported();
        return accounts.begin(id);
      },
      signIn: async (id, interaction) => {
        await ensureImported();
        interaction.signal.throwIfAborted();
        return accounts.signIn(id, interaction);
      },
      getStatus: (id) =>
        shouldReadAccount() ? accounts.getStatus(id) : Promise.resolve(SIGNED_OUT_ACCOUNT),
      refresh: (id) =>
        shouldReadAccount() ? accounts.refresh(id) : Promise.resolve(SIGNED_OUT_ACCOUNT),
      cancel: (id) => accounts.cancel(id),
      getCapabilities: (provider) => accounts.getCapabilities(provider),
      logout: (id) => accounts.logout(id),
      receiveRedirect: (url) => accounts.receiveRedirect(url),
    };
    // Scope the preflight to the shared account section, whose only backend dependency is
    // providers.accounts. Keep the boundary mounted when the preset becomes a saved provider.
    return { providers: { ...providers, accounts: scopedAccounts } } as Backend;
  }, [ensureImported, providers, shouldReadAccount, startedFromVirtualPreset]);

  const section = (
    <ProviderAccountSection
      account={{
        ...account,
        onBusyChange: (busy) => {
          account.onBusyChange(busy);
          if (!isConfigured) onSetupPendingChange(busy);
        },
        onKeysChanged: async () => {
          await refreshKeys();
          const status = queryClient.getQueryData<ProviderAccountStatus>(
            queryKeys.providers.account(providerId),
          );
          if (
            !isConfigured &&
            status?.signedIn &&
            isProviderConfigurationReady({ ...value, account: { ...account, signedIn: true } })
          ) {
            onSetupCommitted();
          }
        },
      }}
      providerId={providerId}
      providerName={value.name}
    />
  );
  return accountBackend ? (
    <BackendProvider backend={accountBackend}>{section}</BackendProvider>
  ) : (
    section
  );
}

const styles = StyleSheet.create({
  drawerScroll: {
    flex: 1,
  },
});
