import {
  BottomSheet,
  Button,
  OptionPickerBottomSheet,
  Section,
  Typography,
  SheetContent,
} from '@cherrystudio/ui/components';
import { useState } from 'react';
import { Keyboard } from 'react-native';

import { PolicySelectItem } from '@/frontend/components/Policy';
import { ProviderValueSheet } from '@/frontend/components/ProviderConfiguration/fields';
import { useClipboard } from '@/frontend/hooks/useClipboard';
import { useI18n } from '@/frontend/i18n';

import type { ProviderModelAddEndpoint } from '../../utils/providerModelAdd';
import {
  buildModelPricing,
  type ModelPricingDraft,
  modelPriceFields,
} from '../../utils/providerModelPricing';
import { ProviderModelPricingEditor } from '../ProviderModelPricingEditor';
import { ProviderModelTypeField } from '../ProviderModelTypeField';
import type { ProviderModelLimitField, ProviderModelSettingsValue } from './types';

type TextField = 'name' | 'group' | 'notes' | ProviderModelLimitField;
type TextEdit = { error?: string; field: TextField; open: boolean; text: string };
type PricingEdit = { draft: ModelPricingDraft; error?: string; open: boolean };

const LIMIT_FIELDS: readonly ProviderModelLimitField[] = [
  'contextWindow',
  'maxInputTokens',
  'maxOutputTokens',
];

/**
 * A model's settings as rows, shared by model details and adding a model. Switches change in
 * place; names, limits, notes and pricing open a sheet that edits a copy until Save. Inside a
 * locked group the same rows render locked; copying the model ID still works.
 */
export function ProviderModelSettings({ value }: { value: ProviderModelSettingsValue }) {
  const { t } = useI18n();
  const copyToClipboard = useClipboard();
  const { actions, capabilities, disabled } = value;
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);
  const [pricingEdit, setPricingEdit] = useState<PricingEdit | null>(null);
  const [isEndpointOpen, setIsEndpointOpen] = useState(false);

  const copyModelId = async (modelId: string) => {
    await copyToClipboard(modelId, {
      success: t('settings.provider.models.detail.copied'),
      failure: t('settings.provider.models.detail.copyFailed'),
    });
  };
  const textSetting = (field: TextField) =>
    field === 'name'
      ? value.name
      : field === 'group'
        ? value.group
        : field === 'notes'
          ? value.notes
          : value.limits?.[field];
  const fieldLabel = (field: TextField) =>
    t(
      field === 'name'
        ? 'settings.provider.models.detail.name'
        : `settings.provider.models.detail.${field}`,
    );
  const openText = (field: TextField) => {
    Keyboard.dismiss();
    setTextEdit({ field, open: true, text: textSetting(field)?.value ?? '' });
  };
  const closeText = () => setTextEdit((current) => current && { ...current, open: false });
  const submitText = async () => {
    if (!textEdit) return;
    const { field, text } = textEdit;
    const error =
      field === 'name'
        ? await actions.rename(text)
        : field === 'group'
          ? await actions.setGroup(text)
          : field === 'notes'
            ? await actions.setNotes?.(text)
            : await actions.setLimit(field, text);
    if (error) setTextEdit((current) => current && { ...current, error });
    else closeText();
  };
  const submitPricing = async () => {
    if (!pricingEdit) return;
    const error = await actions.setPricing(pricingEdit.draft);
    if (error) setPricingEdit((current) => current && { ...current, error });
    else setPricingEdit((current) => current && { ...current, open: false });
  };

  const textRow = (field: TextField) => {
    const setting = textSetting(field);
    if (!setting) return null;
    const shown = setting.value.trim() || setting.placeholder;
    const error =
      field in (value.limits ?? {})
        ? value.limits?.[field as ProviderModelLimitField].error
        : undefined;
    return (
      <Section.Item
        description={
          error ? <Typography.Compact tone="error">{error}</Typography.Compact> : undefined
        }
        disabled={disabled}
        key={field}
        label={fieldLabel(field)}
        onPress={() => openText(field)}
        showChevron
        testID={`model-setting-${field}`}
        trailing={
          shown ? (
            <Typography.Body align="right" fit="compress" tone="muted" numberOfLines={1}>
              {shown}
            </Typography.Body>
          ) : undefined
        }
      />
    );
  };

  const pricing = value.pricing;
  const hasPrices = pricing.tiers.some((tier) =>
    modelPriceFields.some((field) => tier[field].trim()),
  );
  const pricingSummary =
    hasPrices || pricing.tiers.length > 1
      ? pricing.tiers.length > 1
        ? t('settings.provider.models.pricing.summary', {
            currency: pricing.currency,
            value: pricing.tiers.length - 1,
          })
        : pricing.currency
      : t('settings.provider.config.notSet');
  const pricingErrors = pricingEdit ? buildModelPricing(pricingEdit.draft).errors : [];
  const hasPricingErrors = pricingErrors.some((tier) => Object.keys(tier).length > 0);

  return (
    <>
      <Section>
        {value.modelId ? (
          <Section.Item
            accessibilityHint={t('settings.provider.models.detail.copyId')}
            label={t('settings.provider.models.detail.modelId')}
            locked={false}
            onPress={() => void copyModelId(value.modelId ?? '')}
            showChevron={false}
            testID="model-setting-modelId"
            trailing={
              <Typography.Body align="right" fit="compress" tone="muted" numberOfLines={1}>
                {value.modelId}
              </Typography.Body>
            }
          />
        ) : null}
        {textRow('name')}
        <ProviderModelTypeField
          disabled={disabled}
          onChange={actions.setPrimaryType}
          value={value.primaryType}
        />
        {value.primaryType !== 'videoGeneration' ? (
          <PolicySelectItem
            accessibilityLabel={`${t('settings.provider.models.addEndpointTypeLabel')}, ${value.endpoint.label}`}
            description={
              value.endpoint.error ? (
                <Typography.Compact tone="error">{value.endpoint.error}</Typography.Compact>
              ) : undefined
            }
            disabled={disabled || value.endpoint.disabled}
            field="model"
            label={t('settings.provider.models.addEndpointTypeLabel')}
            onPress={() => {
              Keyboard.dismiss();
              setIsEndpointOpen(true);
            }}
            value={value.endpoint.label}
          />
        ) : null}
      </Section>

      {value.primaryType !== 'videoGeneration' ? (
        <Section title={t('settings.provider.models.classification.capabilities')}>
          {(['reasoning', 'functionCall'] as const).map((capability) => (
            <Section.SwitchItem
              disabled={disabled}
              key={capability}
              label={t(`settings.provider.models.classification.${capability}`)}
              onValueChange={(selected) => actions.setCapability(capability, selected)}
              value={capabilities[capability]}
            />
          ))}
          <Section.SwitchItem
            disabled={disabled}
            label={t('settings.provider.models.supportsStreaming')}
            onValueChange={actions.setSupportsStreaming}
            value={value.supportsStreaming}
          />
        </Section>
      ) : null}

      <Section title={t('settings.provider.models.classification.inputModalities')}>
        {(['vision', 'audio', 'video'] as const).map((capability) => {
          const isFixed = capability === 'vision' && value.requiresImageInput;
          return (
            <Section.SwitchItem
              disabled={disabled || isFixed}
              key={capability}
              label={t(
                isFixed
                  ? 'settings.provider.models.classification.imageInputRequired'
                  : `settings.provider.models.classification.${capability}`,
              )}
              onValueChange={(selected) => actions.setCapability(capability, selected)}
              value={capabilities[capability] || isFixed}
            />
          );
        })}
      </Section>

      {value.limits ? (
        <Section title={t('settings.provider.models.form.limits')}>
          {LIMIT_FIELDS.map((field) => textRow(field))}
        </Section>
      ) : null}

      <Section>
        <Section.Item
          disabled={disabled}
          label={t('settings.provider.models.pricing.title')}
          onPress={() => {
            Keyboard.dismiss();
            setPricingEdit({ draft: pricing, open: true });
          }}
          showChevron
          testID="model-setting-pricing"
          trailing={
            <Typography.Body align="right" fit="compress" tone="muted" numberOfLines={1}>
              {pricingSummary}
            </Typography.Body>
          }
        />
      </Section>

      <Section title={t('settings.provider.models.form.organization')}>
        {textRow('group')}
        {textRow('notes')}
      </Section>

      {textEdit ? (
        <ProviderValueSheet
          autoCapitalize={textEdit.field === 'notes' ? 'sentences' : 'none'}
          error={textEdit.error}
          keyboardType={
            LIMIT_FIELDS.includes(textEdit.field as ProviderModelLimitField)
              ? 'number-pad'
              : undefined
          }
          label={fieldLabel(textEdit.field)}
          multiline={textEdit.field === 'notes'}
          onChangeText={(text) =>
            setTextEdit((current) => current && { ...current, error: undefined, text })
          }
          onClose={closeText}
          onSubmit={() => void submitText()}
          open={textEdit.open}
          placeholder={
            textSetting(textEdit.field)?.placeholder ?? t('settings.provider.models.form.optional')
          }
          submitDisabled={textEdit.field === 'name' && value.name.required && !textEdit.text.trim()}
          testID="model-setting-sheet"
          title={fieldLabel(textEdit.field)}
          value={textEdit.text}
        />
      ) : null}

      {pricingEdit ? (
        <BottomSheet
          closeAction={{ accessibilityLabel: t('common.cancel') }}
          footer={
            <Button
              disabled={disabled || hasPricingErrors}
              onPress={() => void submitPricing()}
              testID="model-pricing-submit"
            >
              {t('common.save')}
            </Button>
          }
          onClose={() => setPricingEdit((current) => current && { ...current, open: false })}
          open={pricingEdit.open}
          size="large"
          testID="model-pricing-sheet"
          title={t('settings.provider.models.pricing.title')}
        >
          <SheetContent layout="form">
            <ProviderModelPricingEditor
              disabled={disabled}
              draft={pricingEdit.draft}
              errors={pricingErrors}
              onChange={(draft) =>
                setPricingEdit((current) => current && { ...current, draft, error: undefined })
              }
            />
            {pricingEdit.error ? (
              <SheetContent.Error>{pricingEdit.error}</SheetContent.Error>
            ) : null}
          </SheetContent>
        </BottomSheet>
      ) : null}

      {isEndpointOpen ? (
        <OptionPickerBottomSheet<ProviderModelAddEndpoint>
          onClose={() => setIsEndpointOpen(false)}
          onValueChange={actions.setEndpoint}
          open
          options={value.endpoint.options}
          selectedValue={value.endpoint.value}
          size="compact"
          title={t('settings.provider.models.addEndpointTypeLabel')}
        />
      ) : null}
    </>
  );
}

export type { ProviderModelSettingsValue } from './types';
export { useNewModelSettings } from './useNewModelSettings';
export { useSavedModelSettings } from './useSavedModelSettings';
