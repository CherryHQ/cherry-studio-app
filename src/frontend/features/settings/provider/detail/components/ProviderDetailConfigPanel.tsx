import { Button, Section, RecoveryNotice, DisclosurePanel } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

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
    <DisclosurePanel expanded={expanded} testID="provider-detail-config-panel">
      {inlineError ? (
        <RecoveryNotice variant="error" message={inlineError} testID="provider-detail-auth-error" />
      ) : null}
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
    </DisclosurePanel>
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

  const handleContinue = async () => {
    await saveSetup(async () => Boolean(await onEnsurePresetImported()), value);
  };

  return (
    <>
      <DisclosurePanel.Fields
        sortable={
          needsSortable
            ? {
                rowCount: apiKeys.length,
                summary: Boolean(account),
                form: Boolean(vertexAuth),
                footer: Boolean(value.apiKeyUrl),
              }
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
      </DisclosurePanel.Fields>
      {isConfigured && isOpen ? (
        <DisclosurePanel.Collapse onPress={onClose} testID="provider-detail-collapse-config">
          {t('settings.provider.detail.collapse')}
        </DisclosurePanel.Collapse>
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
