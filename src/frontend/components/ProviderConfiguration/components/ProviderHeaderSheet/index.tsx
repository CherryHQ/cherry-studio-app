import { BottomSheet, Button, Input, SheetContent, TextField } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type {
  ProviderExtraHeaderNameError,
  ProviderExtraHeaderValueError,
} from '@/shared/utils/providerExtraHeaders';

import type { ProviderHeaderSheetState } from '../../hooks/useProviderHeaderSheet';

const HEADER_NAME_ERROR_KEYS = {
  'duplicate-name': 'settings.provider.config.customHeadersDuplicateName',
  'empty-name': 'settings.provider.config.customHeadersEmptyName',
  'invalid-name': 'settings.provider.config.customHeadersInvalidName',
} as const satisfies Record<ProviderExtraHeaderNameError, string>;

const HEADER_VALUE_ERROR_KEYS = {
  'empty-value': 'settings.provider.config.customHeadersEmptyValue',
  'invalid-value': 'settings.provider.config.customHeadersInvalidValue',
} as const satisfies Record<ProviderExtraHeaderValueError, string>;

/**
 * Adds a custom request header or edits/removes an existing one. The owner keeps the
 * draft so nothing is written until the user confirms.
 */
export function ProviderHeaderSheet({
  disabled,
  hasError,
  isSaving,
  nameError,
  onChange,
  onClose,
  onRemove,
  onSubmit,
  state,
  valueError,
}: {
  disabled: boolean;
  hasError: boolean;
  isSaving: boolean;
  nameError: ProviderExtraHeaderNameError | undefined;
  onChange: (updates: { name?: string; value?: string }) => void;
  onClose: () => void;
  onRemove: () => void;
  onSubmit: () => void;
  state: ProviderHeaderSheetState | null;
  valueError: ProviderExtraHeaderValueError | undefined;
}) {
  const { t } = useI18n();
  if (!state) return null;
  const visibleNameError = state.isNameTouched ? nameError : undefined;
  const visibleValueError = state.isValueTouched ? valueError : undefined;

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={{ accessibilityLabel: t('common.cancel') }}
      dismissible={!disabled}
      footer={
        <ContentStack gap="compact">
          <Button
            disabled={disabled || hasError}
            loading={isSaving}
            onPress={onSubmit}
            testID="provider-header-submit"
          >
            {t(state.isNew ? 'settings.provider.config.customHeadersAdd' : 'common.save')}
          </Button>
          {state.isNew ? null : (
            <Button
              disabled={disabled}
              onPress={onRemove}
              testID="provider-header-remove"
              variant="destructive"
            >
              {t('common.delete')}
            </Button>
          )}
        </ContentStack>
      }
      onClose={onClose}
      open={state.open}
      size="medium"
      testID="provider-header-editor"
      title={t(
        state.isNew
          ? 'settings.provider.config.customHeadersAdd'
          : 'settings.provider.config.customHeadersEditTitle',
      )}
    >
      <SheetContent.Fields layout="grouped">
        <TextField disabled={disabled} invalid={Boolean(visibleNameError)} required>
          <TextField.Label>{t('settings.provider.config.customHeadersName')}</TextField.Label>
          <Input
            accessibilityLabel={t('settings.provider.config.customHeadersName')}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus={state.open && state.isNew}
            disabled={disabled}
            invalid={Boolean(visibleNameError)}
            onChangeText={(name) => onChange({ name })}
            placeholder={t('settings.provider.config.customHeadersNamePlaceholder')}
            returnKeyType="next"
            testID="provider-header-name-input"
            value={state.name}
          />
          <TextField.Error>
            {visibleNameError ? t(HEADER_NAME_ERROR_KEYS[visibleNameError]) : undefined}
          </TextField.Error>
        </TextField>
        <TextField disabled={disabled} invalid={Boolean(visibleValueError)} required>
          <TextField.Label>{t('settings.provider.config.customHeadersValue')}</TextField.Label>
          <Input
            accessibilityLabel={t('settings.provider.config.customHeadersValue')}
            autoCapitalize="none"
            autoCorrect={false}
            disabled={disabled}
            invalid={Boolean(visibleValueError)}
            onChangeText={(value) => onChange({ value })}
            onSubmitEditing={disabled || hasError ? undefined : onSubmit}
            placeholder={t('settings.provider.config.customHeadersValuePlaceholder')}
            returnKeyType="done"
            testID="provider-header-value-input"
            value={state.value}
          />
          <TextField.Error>
            {visibleValueError ? t(HEADER_VALUE_ERROR_KEYS[visibleValueError]) : undefined}
          </TextField.Error>
        </TextField>
      </SheetContent.Fields>
    </BottomSheet>
  );
}
