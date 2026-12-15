import { Chip, Section, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { getProviderBaseUrlIssue } from '@cherrystudio/universal/utils/url';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  ProviderAddress,
  ProviderConfigurationValue,
} from '@/frontend/types/providerConfiguration';
import type { EndpointType } from '@/shared/data/types/model';
import { CHAT_ENDPOINT_TYPES } from '@/shared/utils/providerEndpoints';

import {
  type CustomProviderTextEndpoint,
  getCustomProviderEndpointRequestPreview,
  isCustomProviderTextEndpointType,
} from '../../../apiService/utils/providerApiServiceEndpointRules';
import { getProviderModelEndpointLabelKey } from '../../../models/utils/providerModelAdd';
import { ProviderRequestUrl } from '../../ProviderRequestUrl';
import { ProviderValueSheet } from '../../ProviderValueSheet';
import { useProviderSheetSave } from '../hooks/useProviderSheetSave';

const CUSTOM_ENDPOINT_LABEL_KEYS = {
  'anthropic-messages': 'settings.provider.apiService.endpointAnthropic',
  'google-generate-content': 'settings.provider.apiService.endpointGemini',
  'openai-chat-completions': 'settings.provider.apiService.endpointOpenAiChat',
  'openai-responses': 'settings.provider.apiService.endpointOpenAiResponses',
} as const satisfies Record<CustomProviderTextEndpoint, string>;

type AddressEdit = { endpoint: EndpointType; open: boolean; text: string; title: string };

/** Shows an address by its host, the part a person recognizes. */
function displayHost(url: string): string {
  const trimmed = url.trim();
  return trimmed.replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '');
}

/**
 * Where requests go. A preset keeps this under "Advanced": its address is already right
 * for almost everyone. A custom provider lists an address per protocol and its default.
 */
export function ProviderAddressSection({ value }: { value: ProviderConfigurationValue }) {
  const { t } = useTranslation();
  const [edit, setEdit] = useState<AddressEdit | null>(null);
  const closeEdit = () => setEdit((current) => current && { ...current, open: false });
  const save = useProviderSheetSave(closeEdit);
  const { address, actions } = value;
  if (address.kind === 'none') return null;

  const issue = edit?.text.trim() ? getProviderBaseUrlIssue(edit.text) : null;
  const submitEdit = () => {
    if (!edit?.open || issue || value.isBusy) return;
    const url = edit.text.trim();
    save.submit(() =>
      address.kind === 'primary'
        ? actions.setBaseUrl(url)
        : actions.setEndpointUrl(edit.endpoint, url),
    );
  };
  const requestPreview =
    value.provider?.authType !== 'iam-gcp' &&
    edit &&
    !issue &&
    edit.text.trim() &&
    isCustomProviderTextEndpointType(edit.endpoint)
      ? getCustomProviderEndpointRequestPreview(edit.endpoint, edit.text.trim(), value.provider)
      : null;
  const sheet = edit ? (
    <ProviderValueSheet
      description={t('settings.provider.apiService.baseUrlHelp')}
      error={
        issue
          ? t(
              issue.code === 'endpoint-path'
                ? 'settings.provider.apiService.fullEndpointUrl'
                : 'settings.provider.apiService.invalidBaseUrlMessage',
            )
          : undefined
      }
      isSaving={value.isBusy || save.isSaving}
      keyboardType="url"
      label={t('settings.provider.config.apiAddress')}
      onChangeText={(text) => setEdit((current) => current && { ...current, text })}
      onClose={closeEdit}
      onSubmit={submitEdit}
      open={edit.open}
      placeholder={t('settings.provider.apiService.baseUrlPlaceholder')}
      secondaryAction={
        issue?.code === 'endpoint-path'
          ? {
              label: t('settings.provider.apiService.useBaseUrl'),
              onPress: () =>
                setEdit((current) => current && { ...current, text: issue.suggestedBaseUrl }),
            }
          : address.kind === 'custom' &&
              edit.endpoint !== address.defaultChatEndpoint &&
              !issue &&
              edit.text.trim()
            ? {
                label: t('settings.provider.apiService.setDefaultEndpoint'),
                // The address in the field is the one made default, even if it was just edited.
                onPress: () =>
                  save.submit(() => actions.setDefaultEndpoint(edit.endpoint, edit.text.trim())),
              }
            : undefined
      }
      submitDisabled={Boolean(issue)}
      testID="provider-address-sheet"
      title={edit.title}
      value={edit.text}
    >
      {requestPreview ? (
        <ProviderRequestUrl url={requestPreview.replace('{model}', '<model>')} />
      ) : null}
    </ProviderValueSheet>
  ) : null;

  if (address.kind === 'primary') {
    const protocol = t(getProviderModelEndpointLabelKey(address.endpoint));
    return (
      <>
        <Section title={t('settings.provider.config.advanced')}>
          <Section.Item
            label={t('settings.provider.config.apiAddress')}
            onPress={() =>
              setEdit({
                endpoint: address.endpoint,
                open: true,
                text: address.baseUrl,
                title: t('settings.provider.config.apiAddress'),
              })
            }
            testID="provider-base-url"
            trailing={
              <AddressValue
                text={
                  value.provider?.authType === 'iam-gcp' && !address.baseUrl.trim()
                    ? t('settings.provider.vertex.defaultAddress')
                    : displayHost(address.baseUrl)
                }
              />
            }
            showChevron
          />
          <Section.Item
            label={t('onboarding.connection.protocol')}
            trailing={<AddressValue text={protocol} />}
          />
        </Section>
        {sheet}
      </>
    );
  }

  return (
    <>
      <CustomAddressRows
        address={address}
        onEdit={(endpoint, title) =>
          setEdit({ endpoint, open: true, text: address.endpointUrls[endpoint] ?? '', title })
        }
      />
      {sheet}
    </>
  );
}

/** Every chat protocol is listed; there are few enough that none needs to be hidden. */
function CustomAddressRows({
  address,
  onEdit,
}: {
  address: Extract<ProviderAddress, { kind: 'custom' }>;
  onEdit: (endpoint: EndpointType, title: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <Section title={t('settings.provider.config.apiAddress')}>
      {CHAT_ENDPOINT_TYPES.map((endpoint) => {
        const label = t(CUSTOM_ENDPOINT_LABEL_KEYS[endpoint as CustomProviderTextEndpoint]);
        const url = address.endpointUrls[endpoint]?.trim() ?? '';
        return (
          <Section.Item
            accessibilityLabel={label}
            key={endpoint}
            label={
              <Inline gap="compact">
                <Typography.Body fit="shrink">{label}</Typography.Body>
                {url && endpoint === address.defaultChatEndpoint ? (
                  <Chip.Note>{t('settings.provider.apiService.defaultEndpoint')}</Chip.Note>
                ) : null}
              </Inline>
            }
            // The address sits under its protocol so neither has to be cut short.
            description={url ? displayHost(url) : t('settings.provider.config.notSet')}
            onPress={() => onEdit(endpoint, label)}
            testID={`provider-endpoint-${endpoint}`}
          />
        );
      })}
    </Section>
  );
}

function AddressValue({ text }: { text: string }) {
  return (
    <Typography.Body align="right" fit="compress" tone="muted" numberOfLines={1}>
      {text}
    </Typography.Body>
  );
}
