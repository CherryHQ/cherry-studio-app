import { OptionPickerBottomSheet, Section, Spinner, Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';

import {
  filterModelsForPurpose,
  ModelPickerDrawer,
  type ModelPickerModelItem,
} from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type { Model } from '@/shared/data/types/model';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import {
  getProviderApiKeyLabel,
  maskProviderApiKey,
} from '../../../apiService/utils/providerApiServiceApiKeys';
import { useProviderModelCheck } from '../../../models/hooks/useProviderModelCheck';

const NO_API_KEYS: readonly ApiKeyEntry[] = [];
type ProviderCheckCredentials =
  | { kind: 'api-key'; keys: readonly ApiKeyEntry[]; optional: boolean }
  | { kind: 'account' }
  | { kind: 'service-account'; ready: boolean };

/**
 * One tap checks that the provider answers. It uses the first text model unless the user
 * picks another, and shows the outcome in the row instead of a separate block.
 */
export function ProviderConnectionTestSection({
  credentials,
  disabled,
  models,
  providerId,
}: {
  credentials: ProviderCheckCredentials;
  disabled: boolean;
  models: readonly Model[];
  providerId: string;
}) {
  const { t } = useI18n();
  const apiKeys = credentials.kind === 'api-key' ? credentials.keys : NO_API_KEYS;
  const [selectedModelId, setSelectedModelId] = useState<string>();
  const [selectedApiKeyId, setSelectedApiKeyId] = useState<string>();
  const [isKeyPickerOpen, setIsKeyPickerOpen] = useState(false);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const textModels = useMemo(() => filterModelsForPurpose(models, 'connectionTest'), [models]);
  const { isChecking, modelStatus, selectedApiKey, selectedModel, startCheck } =
    useProviderModelCheck({
      apiKeys,
      models: textModels,
      providerId,
      selectedApiKeyId,
      selectedModelId,
    });
  const handleModelSelect = useCallback((item: ModelPickerModelItem) => {
    setSelectedModelId(item.modelId);
    setIsModelPickerOpen(false);
  }, []);
  const enabledKeys = apiKeys.filter((entry) => entry.isEnabled);
  const unnamedLabel = t('settings.provider.apiService.keys.rowTitle');
  // A single enabled key leaves nothing to choose, so the section keeps its original two rows.
  const selectableApiKey = enabledKeys.length > 1 ? selectedApiKey : undefined;
  const selectedKeyName = selectableApiKey
    ? getProviderApiKeyLabel(selectableApiKey, unnamedLabel)
    : unnamedLabel;

  const hasCredentials =
    credentials.kind === 'account' ||
    (credentials.kind === 'service-account'
      ? credentials.ready
      : credentials.optional || apiKeys.some((entry) => entry.isEnabled));
  if (!selectedModel || !hasCredentials) {
    return null;
  }

  const result =
    isChecking || modelStatus?.status === 'checking' ? (
      <Inline gap="compact">
        <Spinner accessibilityLabel={t('settings.provider.models.checkChecking')} size="sm" />
        <Typography.Body tone="muted">
          {t('settings.provider.models.checkChecking')}
        </Typography.Body>
      </Inline>
    ) : modelStatus?.status === 'success' ? (
      <Typography.Body tone="success">
        {modelStatus.latency !== undefined
          ? t('settings.provider.config.testPassedLatency', { latency: modelStatus.latency })
          : t('settings.provider.models.checkSuccess')}
      </Typography.Body>
    ) : modelStatus?.status === 'failed' ? (
      <Typography.Body tone="destructive">
        {t('settings.provider.models.checkFailedStatus')}
      </Typography.Body>
    ) : undefined;

  return (
    <>
      <Section footer={selectableApiKey ? t('settings.provider.config.testKeyHelp') : undefined}>
        <Section.SelectItem
          disabled={disabled || isChecking}
          label={t('settings.provider.config.testModel')}
          onPress={() => setIsModelPickerOpen(true)}
          value={selectedModel.name}
        />
        {selectableApiKey ? (
          <Section.SelectItem
            accessibilityLabel={t('settings.provider.apiService.keys.accessibleLabel', {
              name: selectedKeyName,
              key: maskProviderApiKey(selectableApiKey.key),
            })}
            disabled={disabled || isChecking}
            label={t('settings.provider.config.testKey')}
            onPress={() => setIsKeyPickerOpen(true)}
            testID="provider-connection-test-key"
            value={
              <ContentStack align="end" gap="tight" size="compress">
                <Typography.Body numberOfLines={1}>{selectedKeyName}</Typography.Body>
                <Typography.Description format="code">
                  {maskProviderApiKey(selectableApiKey.key)}
                </Typography.Description>
              </ContentStack>
            }
          />
        ) : null}
        <Section.Item
          disabled={disabled || isChecking}
          label={t('settings.provider.config.testConnection')}
          onPress={() => void startCheck()}
          showChevron={false}
          testID="provider-connection-test"
          trailing={result}
        />
      </Section>
      {selectableApiKey ? (
        <OptionPickerBottomSheet
          onClose={() => setIsKeyPickerOpen(false)}
          onValueChange={setSelectedApiKeyId}
          open={isKeyPickerOpen}
          options={enabledKeys.map((entry) => {
            const name = getProviderApiKeyLabel(entry, unnamedLabel);
            return {
              accessibilityLabel: t('settings.provider.apiService.keys.accessibleLabel', {
                name,
                key: maskProviderApiKey(entry.key),
              }),
              description: (
                <Typography.Description format="code">
                  {maskProviderApiKey(entry.key)}
                </Typography.Description>
              ),
              label: name,
              value: entry.id,
            };
          })}
          selectedValue={selectableApiKey.id}
          size="medium"
          testID="provider-connection-test-key-picker"
          title={t('settings.provider.config.testKey')}
        />
      ) : null}
      <ModelPickerDrawer
        purpose="connectionTest"
        onClose={() => setIsModelPickerOpen(false)}
        onSelect={handleModelSelect}
        open={isModelPickerOpen}
        providerId={providerId}
        selectedModelId={selectedModel.id}
      />
    </>
  );
}
