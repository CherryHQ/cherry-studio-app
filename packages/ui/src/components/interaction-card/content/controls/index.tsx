import { Button } from '@ui/components/button';
import { DateRangePicker, type DateRangePickerProps } from '@ui/components/date-range-picker';
import { Input } from '@ui/components/input';
import { NumberedOptionRow } from '@ui/components/interaction-card/fields';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { SelectField } from '@ui/components/select-field';
import { Slider } from '@ui/components/slider';
import { Stepper, type StepperProps } from '@ui/components/slider/stepper';
import { Switch } from '@ui/components/switch';
import { Tabs } from '@ui/components/tabs';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { useMessageListDisclosureToggle } from '@ui/layout/message-list-disclosure';
import { useState } from 'react';

type FieldProps<T> = {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
};

export function Field({
  label,
  numeric,
  onValueChange,
  ...props
}: FieldProps<string> & {
  numeric?: boolean;
  multiline?: boolean;
  invalid: boolean;
  editable: boolean;
  maxLength?: number;
}) {
  return (
    <ContentStack gap="compact">
      <Typography.Body>{label}</Typography.Body>
      <Input
        {...props}
        accessibilityLabel={label}
        keyboardType={numeric ? 'number-pad' : undefined}
        onChangeText={onValueChange}
      />
    </ContentStack>
  );
}

export function Range({
  label,
  value,
  min,
  max,
  onValueChange,
}: FieldProps<number> & { min: number; max: number }) {
  return (
    <ContentStack gap="compact">
      <Inline justify="between" align="baseline" gap="compact">
        <Typography.Body fit="compress">{label}</Typography.Body>
        <Typography.Body emphasis="strong" format="numeric">
          {value}
        </Typography.Body>
      </Inline>
      <Slider
        accessibilityLabel={label}
        min={min}
        max={max}
        value={value}
        step={1}
        minimumValueLabel={String(min)}
        maximumValueLabel={String(max)}
        onValueChange={onValueChange}
      />
    </ContentStack>
  );
}

export function SwitchField({ label, value, onValueChange }: FieldProps<boolean>) {
  return (
    <Inline align="center" justify="between" gap="compact">
      <Typography.Body fit="compress">{label}</Typography.Body>
      <Switch accessibilityLabel={label} value={value} onValueChange={onValueChange} />
    </Inline>
  );
}

export function StepperField({ label, ...props }: StepperProps & { label: string }) {
  return (
    <Inline justify="between" gap="compact" wrap>
      <Typography.Body fit="compress">{label}</Typography.Body>
      <Stepper {...props} />
    </Inline>
  );
}

export function Dates({
  label,
  disabled,
  clearLabel,
  onClear,
  ...props
}: DateRangePickerProps & {
  label: string;
  disabled: boolean;
  clearLabel: string;
  onClear: () => void;
}) {
  return (
    <ContentStack gap="compact">
      <Typography.Body>{label}</Typography.Body>
      <DateRangePicker {...props} />
      <Button variant="secondary" disabled={disabled} onPress={onClear}>
        {clearLabel}
      </Button>
    </ContentStack>
  );
}

export function TabPicker({
  label,
  options,
  value,
  onValueChange,
}: FieldProps<number> & { options: readonly string[] }) {
  const preserve = useMessageListDisclosureToggle();
  return (
    <Tabs
      accessibilityLabel={label}
      layout={
        options.length === 2 && options.every((option) => option.length <= 5) ? 'hug' : 'fill'
      }
      items={options.map((option, index) => ({ label: option, value: String(index) }))}
      value={String(value)}
      onValueChange={(next) => {
        preserve();
        onValueChange(Number(next));
      }}
    />
  );
}

type ChoiceProps = {
  options: readonly string[];
  locale: string;
  searchLabel: string;
  emptyLabel: string;
} & (
  | ({ kind: 'select' | 'radio' } & FieldProps<number>)
  | ({ kind: 'multiple' } & FieldProps<number[]>)
);

export function Choice(props: ChoiceProps) {
  const { label, options, locale, searchLabel, emptyLabel, kind, value } = props;
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const preserve = useMessageListDisclosureToggle();
  const show = kind !== 'select' || expanded;
  const searchable = kind !== 'radio' && options.length > 3;
  const query = searchable ? filter.trim().toLocaleLowerCase(locale) : '';
  const matches = options
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => option.toLocaleLowerCase(locale).includes(query));
  const selected = Array.isArray(value) ? value : [value];
  return (
    <ContentStack gap="tight">
      {kind === 'select' ? (
        <SelectField
          accessibilityLabel={label}
          accessibilityState={{ expanded }}
          onPress={() => {
            preserve();
            setExpanded(!expanded);
          }}
        >
          <CardMathText
            fallback={<SelectField.Label>{label}</SelectField.Label>}
            fit="remaining"
            interactive={false}
            role="body"
            text={label}
          />
          <SelectField.Value>
            <CardMathText
              align="right"
              fallback={<SelectField.ValueText>{options[value] ?? ''}</SelectField.ValueText>}
              fit="remaining"
              interactive={false}
              role="body"
              text={options[value] ?? ''}
            />
          </SelectField.Value>
        </SelectField>
      ) : (
        <CardMathText
          fallback={<Typography.Body emphasis="medium">{label}</Typography.Body>}
          role="bodyMedium"
          text={label}
        />
      )}
      {show && searchable ? (
        <Input
          accessibilityLabel={searchLabel}
          placeholder={searchLabel}
          value={filter}
          onChangeText={setFilter}
        />
      ) : null}
      {show && !matches.length ? (
        <Typography.Description>{emptyLabel}</Typography.Description>
      ) : null}
      {show
        ? matches.map(({ option, index }) => {
            const checked = selected.includes(index);
            return (
              <NumberedOptionRow
                key={option}
                disabled={false}
                index={index}
                label={option}
                multiple={kind === 'multiple'}
                selected={checked}
                onPress={() => {
                  if (props.kind === 'multiple') {
                    props.onValueChange(
                      checked ? selected.filter((i) => i !== index) : [...selected, index],
                    );
                  } else {
                    if (kind === 'select') preserve();
                    props.onValueChange(index);
                    setExpanded(false);
                    setFilter('');
                  }
                }}
              />
            );
          })
        : null}
    </ContentStack>
  );
}
