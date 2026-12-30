import { Button, Section, RecoveryNotice, DisclosurePanel } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { type ReactNode, useState } from 'react';
import { Keyboard, useWindowDimensions } from 'react-native';

import {
  FirstApiKeyField,
  ProviderAccountSection,
  ProviderAddressSection,
  ProviderApiKeysSection,
  ProviderOidcSection,
  ProviderVertexAuthSection,
} from '@/frontend/components/ProviderConfiguration/fields';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { isProviderConfigurationReady } from '../../utils/providerDetailAutoSync';

const HEADER_HEIGHT = 180;
// The list ends with about 130pt of clearance, so a shorter one can scroll to blank.
const MODEL_LIST_MIN_HEIGHT = 280;
const FIELDS_MIN_HEIGHT = 240;

export type ProviderDetailConfigPanelProps = {
  /** Saved models sit below the panel and must stay reachable while it cannot collapse. */
  hasModels: boolean;
  inlineError?: string | null;
  isConfigured: boolean;
  isOpen: boolean;
  isVirtualPreset: boolean;
  onClose: () => void;
  onCredentialsCommitted: () => void;
  onEnsurePresetImported: () => Promise<{ id: string } | null>;
  value: ProviderConfigurationValue | undefined;
};

export function ProviderDetailConfigPanel({
  hasModels,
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
        hasModels={hasModels}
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
  hasModels,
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
  const { t } = useI18n();
  const { height: windowHeight } = useWindowDimensions();
  const { account, actions, address, apiKeys, oidc, vertexAuth } = value;

  const commitSetup = useCommittedCallback((next: ProviderConfigurationValue) => {
    if (!isProviderConfigurationReady(next)) return;
    haptics.success();
    Keyboard.dismiss();
    onCredentialsCommitted();
  });

  // Capture eligibility at the start of the action. Published credentials can
  // reconfigure this editor while the account is still being confirmed.
  const completeSignIn = useCommittedCallback(() => {
    if (account) commitSetup({ ...value, account: { ...account, signedIn: true } });
  });

  async function saveSetup(save: () => Promise<boolean>, next: ProviderConfigurationValue) {
    if (!isConfigured) onSetupPendingChange(true);
    try {
      const saved = await save();
      if (saved && !isConfigured) commitSetup(next);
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
    (Boolean(oidc) ||
      !address.baseUrl.trim() ||
      Boolean(value.provider?.authOptional && isVirtualPreset));
  const showQuickKey = !isConfigured && apiKeys?.length === 0;
  const needsSortable = !showQuickKey && apiKeys !== null;

  // A configured panel can be collapsed to reach the models; before that it is always open.
  const oidcMaxHeight = Math.max(
    FIELDS_MIN_HEIGHT,
    windowHeight - HEADER_HEIGHT - (hasModels && !isConfigured ? MODEL_LIST_MIN_HEIGHT : 0),
  );

  const handleContinue = async () => {
    await saveSetup(async () => Boolean(await onEnsurePresetImported()), value);
  };

  const fields = (accountSection: ReactNode) => (
    <>
      <DisclosurePanel.Fields
        maxHeight={oidc ? oidcMaxHeight : undefined}
        sortable={
          needsSortable
            ? {
                rowCount: apiKeys.length,
                summary: Boolean(account),
                form: Boolean(vertexAuth || oidc),
                footer: Boolean(value.apiKeyUrl),
              }
            : undefined
        }
      >
        {oidc ? null : accountSection}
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
        {oidc ? (
          <>
            <ProviderOidcSection
              disabled={value.isBusy}
              oidc={{
                config: oidc.config,
                save: (config) =>
                  saveSetup(() => oidc.save(config), { ...value, oidc: { ...oidc, config } }),
              }}
              redirectUrl={account?.capabilities.redirectUrl}
              signedIn={account?.signedIn}
            />
            {accountSection}
          </>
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

  // Keep login alive when the first saved key moves the fields into a sortable list.
  if (!account) return fields(null);
  return (
    <ProviderAccountSection
      account={{
        ...account,
        onBusyChange: (busy) => {
          account.onBusyChange(busy);
          if (!isConfigured) onSetupPendingChange(busy);
        },
      }}
      importPreset={isVirtualPreset ? onEnsurePresetImported : undefined}
      onSignedIn={isConfigured ? undefined : completeSignIn}
      providerId={value.providerId}
      providerName={value.name}
    >
      {fields}
    </ProviderAccountSection>
  );
}
