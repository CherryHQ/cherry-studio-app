import { Input, TextField } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { PluginCredentialField } from '@/shared/data/types/plugin';

/** Renders a plugin's credential inputs; copy comes from `plugins.catalog.<id>.fields.<field>`. */
export function CredentialFields({
  pluginId,
  accessory,
  fields,
  values,
  invalidFields,
  disabled,
  onChange,
  onSubmit,
}: {
  pluginId: string;
  accessory?: ReactNode;
  fields: readonly PluginCredentialField[];
  values: Record<string, string>;
  invalidFields: ReadonlySet<string>;
  disabled: boolean;
  onChange(fieldId: string, value: string): void;
  onSubmit(): void;
}) {
  const { t } = useI18n();
  return (
    <>
      {fields.map((field, index) => {
        const invalid = invalidFields.has(field.id);
        const label = t(`plugins.catalog.${pluginId}.fields.${field.id}.label`);
        return (
          <TextField key={field.id} invalid={invalid} disabled={disabled}>
            {index === 0 && accessory ? (
              <Inline gap="compact" justify="between" wrap>
                <TextField.Label>{label}</TextField.Label>
                {accessory}
              </Inline>
            ) : (
              <TextField.Label>{label}</TextField.Label>
            )}
            <Input
              accessibilityLabel={label}
              {...(field.secret
                ? {
                    type: 'password' as const,
                    visibilityAccessibilityLabels: {
                      hide: t('plugins.hideCredential'),
                      show: t('plugins.showCredential'),
                    },
                  }
                : {
                    type: 'text' as const,
                    autoCapitalize: 'none' as const,
                    autoCorrect: false,
                  })}
              value={values[field.id] ?? ''}
              onChangeText={(value) => onChange(field.id, value)}
              disabled={disabled}
              invalid={invalid}
              maxLength={field.maxLength}
              onSubmitEditing={onSubmit}
              returnKeyType="done"
              testID={`plugin-field-${field.id}`}
            />
            {invalid ? (
              <TextField.Error>
                {t(`plugins.catalog.${pluginId}.fields.${field.id}.error`)}
              </TextField.Error>
            ) : null}
          </TextField>
        );
      })}
    </>
  );
}

export function hasEveryField(
  fields: readonly PluginCredentialField[],
  values: Record<string, string>,
) {
  return fields.every((field) => values[field.id]?.trim());
}
