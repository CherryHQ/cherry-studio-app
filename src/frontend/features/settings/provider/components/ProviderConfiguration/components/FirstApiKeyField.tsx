import { Button, Input, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { readClipboard } from '@/frontend/hooks/useClipboard';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import {
  API_KEY_ERROR_LABELS,
  createApiKeyEntry,
  detectClipboardApiKeyCandidate,
  getApiKeyValidationError,
} from '../../../apiService/utils/providerApiServiceApiKeys';

export function FirstApiKeyField({
  clipboardSuggestion,
  disabled,
  onAdd,
  submitOn,
  testID,
}: {
  clipboardSuggestion?: { testID: string };
  disabled: boolean;
  onAdd: (entry: ApiKeyEntry) => Promise<boolean>;
  submitOn: 'endEditing' | 'submitEditing';
  testID: string;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState('');
  const [clipboardCandidate, setClipboardCandidate] = useState<string | null>(null);
  const addingRef = useRef(false);

  const trimmedKey = key.trim();
  const candidateEntry = { id: 'first-key', isEnabled: true, key: trimmedKey };
  const error = trimmedKey ? getApiKeyValidationError(candidateEntry, [candidateEntry]) : undefined;

  const submitKey = useCallback(
    (rawKey: string) => {
      const normalized = rawKey.trim();
      if (disabled || !normalized || addingRef.current) return;
      const entryCandidate = { id: 'first-key', isEnabled: true, key: normalized };
      if (getApiKeyValidationError(entryCandidate, [entryCandidate])) return;
      addingRef.current = true;
      void onAdd({ ...createApiKeyEntry(), key: normalized })
        .then((added) => {
          if (added) {
            setKey('');
            setClipboardCandidate(null);
          }
        })
        .finally(() => {
          addingRef.current = false;
        });
    },
    [disabled, onAdd],
  );

  const handleFocus = useCallback(() => {
    if (trimmedKey) return;
    void readClipboard()
      .then((text) => {
        setClipboardCandidate(detectClipboardApiKeyCandidate(text));
      })
      .catch(() => undefined);
  }, [trimmedKey]);

  const handlePasteCandidate = useCallback(() => {
    if (!clipboardCandidate) return;
    setKey(clipboardCandidate);
    setClipboardCandidate(null);
    submitKey(clipboardCandidate);
  }, [clipboardCandidate, submitKey]);

  return (
    <ContentStack gap="compact">
      <Inline gap="compact">
        <ContentStack size="remaining">
          <Input
            accessibilityLabel={t('settings.provider.apiService.apiKey')}
            disabled={disabled}
            invalid={Boolean(error)}
            onChangeText={(next) => {
              setKey(next);
              if (next.trim()) setClipboardCandidate(null);
            }}
            onEndEditing={submitOn === 'endEditing' ? () => submitKey(key) : undefined}
            onFocus={clipboardSuggestion ? handleFocus : undefined}
            onSubmitEditing={submitOn === 'submitEditing' ? () => submitKey(key) : undefined}
            placeholder={t('settings.provider.apiService.apiKeysPlaceholder')}
            returnKeyType="done"
            testID={`${testID}-input`}
            type="password"
            value={key}
            visibilityAccessibilityLabels={{
              hide: t('settings.provider.apiService.hideApiKeys'),
              show: t('settings.provider.apiService.showApiKeys'),
            }}
          />
        </ContentStack>
        <Button
          disabled={disabled || !trimmedKey || Boolean(error)}
          onPress={() => submitKey(key)}
          size="sm"
          testID={`${testID}-add`}
        >
          {t('common.add')}
        </Button>
      </Inline>
      {clipboardSuggestion && clipboardCandidate && !trimmedKey ? (
        <Inline>
          <Button
            disabled={disabled}
            onPress={handlePasteCandidate}
            size="xs"
            testID={clipboardSuggestion.testID}
            variant="secondary"
          >
            {t('settings.provider.detail.pasteFromClipboard')}
          </Button>
        </Inline>
      ) : null}
      {error ? (
        <Typography.Compact tone="destructive">{t(API_KEY_ERROR_LABELS[error])}</Typography.Compact>
      ) : null}
    </ContentStack>
  );
}
