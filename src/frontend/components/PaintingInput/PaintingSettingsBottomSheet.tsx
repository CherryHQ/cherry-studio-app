import type { CanonicalParamKey } from '@cherrystudio/provider-registry';
import {
  Button,
  Input,
  ParameterSheet,
  RatioPicker,
  Section,
  Switch,
  Tabs,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import type { TFunction } from 'i18next';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  getGifParamConstraints,
  getImageParamFields,
  isImageParamDraftValid,
  parseImageRatio,
  reconcileImageParamDraft,
  type ImageParamDraft,
  type ImageParamField,
  type ResolvedImageGenerationMode,
} from '@/shared/utils/imageGenerationParams';

import {
  imageParamLabel,
  imageParamOptionLabel,
  optionRatioLabel,
  pixelSizeLabel,
} from './imageGenerationLabels';
import {
  formatCustomSizeValue,
  isShortInlineTextKey,
  isVisualDimensionField,
  partitionPaintingSettingsFields,
} from './paintingSettingsLayout';

type PaintingSettingsModelRow = {
  icon?: ReactNode;
  label: string;
  onPress: () => void;
  providerName?: string;
};

type PaintingSettingsBottomSheetProps = {
  /** Shown first when the caller has no model control of its own. */
  model?: PaintingSettingsModelRow;
  modeSwitch?: {
    onChange: (mode: 'default' | 'upscale') => void;
    value: 'default' | 'upscale';
  };
  onDismiss: () => void;
  onReset?: () => void;
  onValueChange: (key: string, value: unknown) => void;
  resolvedMode: ResolvedImageGenerationMode | undefined;
  values: ImageParamDraft;
};

type Subpage =
  | { kind: 'enum'; key: CanonicalParamKey }
  | { kind: 'customSize'; key: CanonicalParamKey; pairedKey: string }
  | { kind: 'text'; key: CanonicalParamKey };

type FieldOfType<T extends ImageParamField['spec']['type']> = ImageParamField & {
  spec: Extract<ImageParamField['spec'], { type: T }>;
};

type FieldActions = Pick<PaintingSettingsBottomSheetProps, 'onValueChange' | 'values'>;
type RootFieldActions = FieldActions & { onPush: (page: Subpage) => void };

export function PaintingSettingsBottomSheet({
  model,
  modeSwitch,
  onDismiss,
  onReset,
  onValueChange,
  resolvedMode,
  values,
}: PaintingSettingsBottomSheetProps) {
  const { t } = useTranslation();

  const fields = getImageParamFields(resolvedMode, values);
  const gif = getGifParamConstraints(resolvedMode, values);
  return (
    <ParameterSheet<Subpage>
      backLabel={t('common.back')}
      title={t('painting.settings.title')}
      testID="painting-settings"
      onDismiss={onDismiss}
      renderRoot={(push) => (
        <PaintingSettingsRootPage
          fields={fields}
          gif={gif}
          model={model}
          modeSwitch={modeSwitch}
          onPush={push}
          onReset={onReset}
          onValueChange={onValueChange}
          resolvedMode={resolvedMode}
          values={values}
        />
      )}
      renderPage={(page, { push, pop, entryId }) => {
        const field = fields.find((candidate) => candidate.key === page.key);
        if (!field) return;
        const title = imageParamLabel(t, page.key);
        if (page.kind === 'enum' && field.spec.type === 'enum') {
          return {
            title,
            editing: false,
            content: (
              <EnumSelectionPage
                customSize={pairedCustomSize(field.key, fields, gif)}
                field={{ key: field.key, spec: field.spec }}
                onDone={pop}
                onPush={push}
                onValueChange={onValueChange}
                values={values}
              />
            ),
          };
        }
        if (page.kind === 'customSize' && field.spec.type === 'size') {
          return {
            title,
            editing: true,
            content: (
              <CustomSizeSubpage
                field={{ key: field.key, spec: field.spec }}
                key={entryId}
                onDone={pop}
                onValueChange={onValueChange}
                pairedKey={page.pairedKey}
                values={values}
              />
            ),
          };
        }
        if (page.kind === 'text' && field.spec.type === 'text') {
          return {
            title,
            editing: true,
            content: (
              <TextEditSubpage
                field={{ key: field.key, spec: field.spec }}
                onDone={pop}
                onValueChange={onValueChange}
                resolvedMode={resolvedMode}
                values={values}
              />
            ),
          };
        }
      }}
    />
  );
}

function PaintingSettingsRootPage({
  fields,
  gif,
  model,
  modeSwitch,
  onPush,
  onReset,
  onValueChange,
  resolvedMode,
  values,
}: RootFieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'model' | 'modeSwitch' | 'onReset' | 'resolvedMode'> & {
    fields: readonly ImageParamField[];
    gif: ReturnType<typeof getGifParamConstraints>;
  }) {
  const { t } = useTranslation();
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const { primaryFields, advancedFields, visibleTopFields } = partitionPaintingSettingsFields(
    fields,
    resolvedMode?.mode,
  );
  const defaultValues = reconcileImageParamDraft({}, resolvedMode);
  const hasModifiedValues = fields.some((field) => isFieldModified(field, values, defaultValues));
  const hasInvalidDraft = !isImageParamDraftValid(values, resolvedMode);
  const modifiedAdvancedCount = advancedFields.filter((field) =>
    isFieldModified(field, values, defaultValues),
  ).length;
  const hasInvalidAdvanced = hasInvalidFields(advancedFields, values);
  const showAdvanced = isAdvancedOpen || hasInvalidAdvanced;
  const renderField = (field: ImageParamField) => {
    const spec = field.spec;
    if (
      spec.type === 'size' &&
      fields.some(
        ({ key, spec: candidate }) =>
          key === (spec.pairedEnumKey ?? 'size') && candidate.type === 'enum',
      )
    ) {
      // The paired enum places this row immediately below its own control.
      return null;
    }
    return (
      <PaintingSettingField
        customSize={pairedCustomSize(field.key, fields, gif)}
        field={field}
        gifHint={
          field.key === 'size' && gif.size
            ? 'size'
            : field.key === 'background' && gif.background
              ? 'background'
              : undefined
        }
        isVisualDimension={isVisualDimensionField(field)}
        key={field.key}
        onPush={onPush}
        onValueChange={onValueChange}
        resolvedMode={resolvedMode}
        values={values}
      />
    );
  };

  return (
    <ParameterSheet.Form>
      {model ? (
        <ParameterSheet.NavigationRow
          label={t('painting.settings.model')}
          leading={model.icon}
          onPress={model.onPress}
          testID="painting-setting-model"
          value={model.label}
        />
      ) : null}
      {modeSwitch ? (
        <ParameterSheet.Mode>
          <Tabs
            items={[
              {
                label: t('painting.mode.default'),
                testID: 'painting-settings-mode-default',
                value: 'default',
              },
              {
                label: t('painting.mode.upscale'),
                testID: 'painting-settings-mode-upscale',
                value: 'upscale',
              },
            ]}
            onValueChange={modeSwitch.onChange}
            testID="painting-settings-mode-tabs"
            value={modeSwitch.value}
          />
        </ParameterSheet.Mode>
      ) : null}
      {visibleTopFields.map(renderField)}
      {primaryFields.length > 0 && advancedFields.length > 0 ? (
        <ParameterSheet.Advanced
          expanded={showAdvanced}
          label={t('painting.settings.advanced')}
          error={hasInvalidAdvanced ? t('painting.settings.needsFix') : undefined}
          detail={
            modifiedAdvancedCount > 0
              ? t('painting.settings.modifiedCount', { count: modifiedAdvancedCount })
              : undefined
          }
          onPress={() => setIsAdvancedOpen(!showAdvanced)}
          testID="painting-settings-advanced-toggle"
        >
          {advancedFields.map(renderField)}
        </ParameterSheet.Advanced>
      ) : null}
      {onReset && (hasModifiedValues || hasInvalidDraft) ? (
        <ParameterSheet.Reset
          label={t('painting.settings.reset')}
          onPress={onReset}
          testID="painting-settings-reset"
        />
      ) : null}
    </ParameterSheet.Form>
  );
}

function PaintingSettingField({
  customSize,
  field,
  gifHint,
  isVisualDimension,
  onPush,
  onValueChange,
  resolvedMode,
  values,
}: RootFieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'resolvedMode'> & {
    customSize?: FieldOfType<'size'>;
    field: ImageParamField;
    gifHint?: 'size' | 'background';
    isVisualDimension: boolean;
  }) {
  const { t } = useTranslation();
  const { key, spec } = field;
  const label = imageParamLabel(t, key);
  const value = values[key];
  const testID = `painting-setting-${key}`;

  switch (spec.type) {
    case 'switch':
      return (
        <ParameterSheet.Field label={label} testID={testID}>
          <Switch
            accessibilityLabel={label}
            onValueChange={(selected) => onValueChange(key, selected)}
            value={Boolean(value ?? spec.default)}
          />
        </ParameterSheet.Field>
      );
    case 'enum': {
      const options = enumOptions(spec, customSize);
      const isFixed =
        options.length === 0 ||
        (options.length === 1 &&
          (spec.default !== undefined ||
            options[0] === 'auto' ||
            (spec.render === 'chips' && parseImageRatio(options[0]) !== undefined)));
      const current = value ?? spec.default ?? (isFixed ? options[0] : undefined);
      const display = settingsOptionLabel(t, key, String(current ?? 'auto'));

      return (
        <ContentStack gap="tight">
          {isFixed ? (
            <ParameterSheet.Field label={label} testID={testID}>
              <Typography.Description align="right" fit="compress">
                {display}
              </Typography.Description>
            </ParameterSheet.Field>
          ) : isVisualDimension ? (
            <RatioPicker
              testID={`painting-setting-ratio-strip-${key}`}
              label={label}
              onSelect={(option) => {
                if (
                  option === 'custom' &&
                  customSize &&
                  !readCustomSize(customSize, values).formatted
                ) {
                  onPush({ kind: 'customSize', key: customSize.key, pairedKey: key });
                  return;
                }
                onValueChange(key, option);
              }}
              cards={options.map((option) => ({
                option,
                label: optionRatioLabel(key, option) ?? settingsOptionLabel(t, key, option),
                pixels: pixelSizeLabel(key, option),
                ratio: parseImageRatio(option),
                testID: `painting-setting-ratio-${key}-${option}`,
              }))}
              selected={typeof current === 'string' ? current : undefined}
            />
          ) : (
            <ParameterSheet.NavigationRow
              label={label}
              onPress={() => onPush({ kind: 'enum', key })}
              testID={testID}
              value={display}
            />
          )}
          {current === 'custom' && customSize ? (
            <CustomSizeRow field={customSize} onPush={onPush} values={values} />
          ) : null}
          {gifHint ? (
            <ParameterSheet.Hint
              onPress={() => onPush({ kind: 'enum', key: 'outputFormat' })}
              label={
                gifHint === 'size'
                  ? t('painting.settings.gifSizeHint')
                  : t('painting.settings.gifBackgroundHint')
              }
              actionLabel={t('painting.settings.changeFormat')}
              testID={`painting-setting-gif-format-hint-${gifHint}`}
            />
          ) : null}
        </ContentStack>
      );
    }
    case 'range': {
      const numericValue = Number(value ?? spec.default ?? spec.min);
      return (
        <ParameterSheet.Range
          label={label}
          testID={testID}
          decreaseLabel={t('painting.settings.decrease', { label })}
          decreaseTestID={`painting-setting-stepper-dec-${key}`}
          increaseLabel={t('painting.settings.increase', { label })}
          increaseTestID={`painting-setting-stepper-inc-${key}`}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          onValueChange={(next) => onValueChange(key, next)}
          value={numericValue}
        />
      );
    }
    case 'text': {
      const textInvalid = !isTextFieldValid({ key, spec }, value, resolvedMode);
      return (
        <ParameterSheet.NavigationRow
          invalid={textInvalid}
          label={label}
          onPress={() => onPush({ kind: 'text', key })}
          testID={testID}
          value={
            String(value ?? '').trim() === ''
              ? t('painting.settings.optional')
              : isShortInlineTextKey(key)
                ? String(value)
                : t('painting.settings.filled')
          }
        />
      );
    }
    case 'size':
      return <CustomSizeRow field={{ key, spec }} onPush={onPush} values={values} />;
  }
}

function EnumSelectionPage({
  customSize,
  field,
  onDone,
  onPush,
  onValueChange,
  values,
}: RootFieldActions & {
  customSize?: FieldOfType<'size'>;
  field: FieldOfType<'enum'>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const current = values[field.key] ?? field.spec.default;
  const options = enumOptions(field.spec, customSize);
  const select = (value: string | undefined) => {
    if (value === 'custom' && customSize && !readCustomSize(customSize, values).formatted) {
      onPush({ kind: 'customSize', key: customSize.key, pairedKey: field.key });
      return;
    }
    onValueChange(field.key, value);
    onDone();
  };

  return (
    <ParameterSheet.Form variant="options" testID={`painting-setting-options-${field.key}`}>
      <Section variant="plain">
        {field.spec.default === undefined && !options.includes('auto') ? (
          <Section.RadioItem
            label={t('painting.settings.option.auto')}
            onPress={() => select(undefined)}
            selected={current === undefined}
            testID={`painting-setting-option-${field.key}-auto`}
          />
        ) : null}
        {options.map((option) => (
          <Section.RadioItem
            key={option}
            label={settingsOptionLabel(t, field.key, option)}
            onPress={() => select(option)}
            selected={current === option || (current === undefined && option === 'auto')}
            testID={`painting-setting-option-${field.key}-${option}`}
          />
        ))}
      </Section>
    </ParameterSheet.Form>
  );
}

function CustomSizeRow({
  field,
  onPush,
  values,
}: Pick<RootFieldActions, 'onPush' | 'values'> & { field: FieldOfType<'size'> }) {
  const { t } = useTranslation();
  const { width, height, formatted } = readCustomSize(field, values);
  const fallback =
    !width && !height ? t('painting.settings.notSet') : t('painting.settings.needsFix');
  return (
    <ParameterSheet.NavigationRow
      invalid={!formatted}
      label={imageParamLabel(t, field.key)}
      onPress={() =>
        onPush({
          kind: 'customSize',
          key: field.key,
          pairedKey: field.spec.pairedEnumKey ?? 'size',
        })
      }
      testID={`painting-setting-${field.key}`}
      value={formatted ?? fallback}
    />
  );
}

function CustomSizeSubpage({
  field,
  onDone,
  onValueChange,
  pairedKey,
  values,
}: FieldActions & {
  field: FieldOfType<'size'>;
  onDone: () => void;
  pairedKey?: string;
}) {
  const { t } = useTranslation();
  const widthKey = `${field.key}_width`;
  const heightKey = `${field.key}_height`;
  const [width, setWidth] = useState(() => String(values[widthKey] ?? ''));
  const [height, setHeight] = useState(() => String(values[heightKey] ?? ''));
  const { formatted, isWidthValid, isHeightValid } = readCustomSize(field, {
    [widthKey]: width,
    [heightKey]: height,
  });
  const commit = () => {
    if (!formatted) return;
    onValueChange(pairedKey ?? field.spec.pairedEnumKey ?? 'size', 'custom');
    onValueChange(widthKey, width.trim());
    onValueChange(heightKey, height.trim());
    onDone();
  };
  return (
    <ParameterSheet.Form variant="editor" testID="painting-setting-custom-size-page">
      <TextField invalid={width.trim() !== '' && !isWidthValid}>
        <TextField.Label>{t('painting.settings.width')}</TextField.Label>
        <Input
          accessibilityLabel={t('painting.settings.width')}
          keyboardType="number-pad"
          onChangeText={setWidth}
          testID="painting-setting-custom-size-width"
          value={width}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <TextField invalid={height.trim() !== '' && !isHeightValid}>
        <TextField.Label>{t('painting.settings.height')}</TextField.Label>
        <Input
          accessibilityLabel={t('painting.settings.height')}
          keyboardType="number-pad"
          onChangeText={setHeight}
          testID="painting-setting-custom-size-height"
          value={height}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <Typography.Description>
        {t('painting.settings.sizeRange', { max: field.spec.maxSide, min: field.spec.minSide })}
      </Typography.Description>
      <Button disabled={!formatted} onPress={commit} testID="painting-setting-custom-size-done">
        <Button.Label>{t('common.done')}</Button.Label>
      </Button>
    </ParameterSheet.Form>
  );
}

function TextEditSubpage({
  field,
  onDone,
  onValueChange,
  resolvedMode,
  values,
}: FieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'resolvedMode'> & {
    field: FieldOfType<'text'>;
    onDone: () => void;
  }) {
  const { t } = useTranslation();
  const label = imageParamLabel(t, field.key);
  const value = values[field.key];
  const text = String(value ?? '');
  const invalid = !isTextFieldValid(field, value, resolvedMode);
  const multiline = field.spec.multiline;
  return (
    <ParameterSheet.Form variant="editor" testID={`painting-setting-text-page-${field.key}`}>
      <TextField invalid={invalid}>
        <TextField.Label>{label}</TextField.Label>
        <Input
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={isShortInlineTextKey(field.key) ? 'numbers-and-punctuation' : 'default'}
          multiline={multiline}
          onChangeText={(nextValue) => onValueChange(field.key, nextValue)}
          placeholder={t('painting.settings.optional')}
          testID={`painting-setting-text-input-${field.key}`}
          textAlignVertical={multiline ? 'top' : 'center'}
          value={text}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <Inline align="stretch" gap="compact" justify="end">
        {text ? (
          <Button
            onPress={() => onValueChange(field.key, '')}
            testID={`painting-setting-text-clear-${field.key}`}
            variant="ghost"
          >
            <Button.Label>{t('common.clear')}</Button.Label>
          </Button>
        ) : null}
        <Button onPress={onDone} testID={`painting-setting-text-done-${field.key}`}>
          <Button.Label>{t('common.done')}</Button.Label>
        </Button>
      </Inline>
    </ParameterSheet.Form>
  );
}

function pairedCustomSize(
  key: CanonicalParamKey,
  fields: readonly ImageParamField[],
  gif: ReturnType<typeof getGifParamConstraints>,
): FieldOfType<'size'> | undefined {
  if (key === 'size' && gif.size) return undefined;
  return fields.find(
    (field): field is FieldOfType<'size'> =>
      field.spec.type === 'size' && (field.spec.pairedEnumKey ?? 'size') === key,
  );
}

function enumOptions(spec: FieldOfType<'enum'>['spec'], customSize?: FieldOfType<'size'>) {
  return customSize && !spec.options.includes('custom')
    ? [...spec.options, 'custom']
    : spec.options;
}

function settingsOptionLabel(t: TFunction, key: CanonicalParamKey, value: string): string {
  if (value === 'custom') return t('painting.settings.option.custom');
  if (value === 'auto') return t('painting.settings.option.auto');
  return imageParamOptionLabel(t, key, value);
}

function readCustomSize(field: FieldOfType<'size'>, values: ImageParamDraft) {
  const width = String(values[`${field.key}_width`] ?? '');
  const height = String(values[`${field.key}_height`] ?? '');
  const { minSide, maxSide } = field.spec;
  const isSideValid = (side: string) =>
    side.trim() !== '' && Number(side) >= minSide && Number(side) <= maxSide;
  const isWidthValid = isSideValid(width);
  const isHeightValid = isSideValid(height);
  return {
    width,
    height,
    isWidthValid,
    isHeightValid,
    formatted: isWidthValid && isHeightValid ? formatCustomSizeValue(width, height) : undefined,
  };
}

function isTextFieldValid(
  field: FieldOfType<'text'>,
  value: unknown,
  resolvedMode: ResolvedImageGenerationMode | undefined,
): boolean {
  return isImageParamDraftValid(
    { [field.key]: value },
    {
      mode: resolvedMode?.mode ?? 'generate',
      definition: { supports: { [field.key]: field.spec } },
    },
  );
}

function isFieldModified(
  field: ImageParamField,
  values: ImageParamDraft,
  defaultValues: ImageParamDraft,
): boolean {
  if (field.spec.type === 'size') {
    const pairedKey = field.spec.pairedEnumKey ?? 'size';
    if (values[pairedKey] !== 'custom') return false;
    return (
      values[`${field.key}_width`] !== undefined || values[`${field.key}_height`] !== undefined
    );
  }
  const current = values[field.key];
  const baseline = defaultValues[field.key];
  if (field.spec.type === 'text') return String(current ?? '') !== String(baseline ?? '');
  return (current ?? baseline) !== baseline;
}

function hasInvalidFields(subset: readonly ImageParamField[], values: ImageParamDraft): boolean {
  if (subset.length === 0) return false;
  const subsetDraft: ImageParamDraft = {};
  const supports: Partial<Record<CanonicalParamKey, ImageParamField['spec']>> = {};
  for (const field of subset) {
    supports[field.key] = field.spec;
    if (field.key in values) subsetDraft[field.key] = values[field.key];
    if (field.spec.type === 'size') {
      const widthKey = `${field.key}_width`;
      const heightKey = `${field.key}_height`;
      if (widthKey in values) subsetDraft[widthKey] = values[widthKey];
      if (heightKey in values) subsetDraft[heightKey] = values[heightKey];
    }
  }
  return !isImageParamDraftValid(subsetDraft, {
    mode: 'generate',
    definition: { supports },
  });
}
