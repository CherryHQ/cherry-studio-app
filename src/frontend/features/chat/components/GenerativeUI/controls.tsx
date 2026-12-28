import {
  Input,
  Button,
  DateRangePicker,
  InteractionCard,
  SelectField,
  Slider,
  Stepper,
  Switch,
  Tabs,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { parseStructuredRules, validate } from '@openuidev/lang-core';
import { useFormValidation, useIsStreaming, useStateField } from '@openuidev/react-lang';
import dayjs from 'dayjs';
import { use, useLayoutEffect, useMemo, useState } from 'react';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';

import { CardActions } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

// OpenUI keeps bindings even when a conditional or page removes the control.
export function useFormField<TValue>(label: string, value: TValue) {
  const field = useStateField(label, value);
  const { mount } = use(CardActions);
  const ready = field.value !== undefined;
  useLayoutEffect(() => (ready ? mount?.(label) : undefined), [label, mount, ready]);
  return field;
}

function useValidation(label: string, value: string | number | undefined, constraints: unknown) {
  const form = useFormValidation();
  const { registerField, unregisterField, clearFieldError } = form ?? {};
  const constraintsJson = constraints == null ? '' : JSON.stringify(constraints);
  const rules = useMemo(
    () => parseStructuredRules(constraintsJson ? JSON.parse(constraintsJson) : undefined),
    [constraintsJson],
  );
  const getValue = useCommittedCallback(() => value);
  useLayoutEffect(() => {
    registerField?.(label, rules, getValue);
  }, [getValue, label, registerField, rules]);
  useLayoutEffect(
    () => () => {
      unregisterField?.(label);
      clearFieldError?.(label);
    },
    [label, unregisterField, clearFieldError],
  );
  return {
    invalid: !!form?.getFieldError(label),
    accept(next: string | number | undefined) {
      return form ? form.validateField(label, next, rules) : !validate(next, rules);
    },
  };
}

export function useCardText({
  label,
  value,
  rules,
  multiline,
}: Parameters<CardRenderer<'TextField'>>[0]['props']) {
  const field = useFormField(label, value);
  const streaming = useIsStreaming();
  const validation = useValidation(label, field.value, rules);
  return {
    multiline,
    editable: !streaming,
    accessibilityLabel: label,
    value: field.value,
    invalid: validation.invalid,
    maxLength: rules?.maxLength ?? 512,
    onChangeText: (text: string) => {
      validation.accept(text);
      field.setValue(text);
    },
  };
}

const textField: CardRenderer<'TextField'> = function TextField({ props }) {
  const control = useCardText(props);
  if (control.value === undefined) return null;
  return (
    <ContentStack gap="compact">
      <Typography.Body>{props.label}</Typography.Body>
      <Input {...control} />
    </ContentStack>
  );
};

export function useCardNumber({
  label,
  value,
  min,
  max,
}: Parameters<CardRenderer<'Input'>>[0]['props']) {
  const field = useFormField(label, value);
  const streaming = useIsStreaming();
  const [draft, setDraft] = useState<string>();
  const validation = useValidation(label, draft === undefined ? field.value : undefined, {
    required: true,
    numeric: true,
    min,
    max,
  });
  const valid = (n: number) => Number.isInteger(n) && n >= min && n <= max;
  const parse = (text: string) => (/^(0|[1-9]\d{0,6})$/.test(text) ? Number(text) : NaN);

  return {
    value: field.value,
    text: draft ?? String(field.value),
    editable: !streaming,
    invalid: validation.invalid,
    slide: (next: number) => {
      if (valid(next)) field.setValue(next);
    },
    edit: (text: string) => {
      const next = parse(text);
      const accepted = validation.accept(Number.isInteger(next) ? next : undefined);
      setDraft(accepted ? undefined : text);
      if (accepted) field.setValue(next);
    },
  };
}
function numberControl(name: 'Input' | 'Slider'): CardRenderer<typeof name> {
  return function NumberControl({ props }) {
    const { label, min, max } = props;
    const field = useCardNumber(props);
    if (field.value === undefined) return null;
    return (
      <ContentStack gap="compact">
        <Inline justify="between" align="baseline" gap="compact">
          <Typography.Body fit="compress">{label}</Typography.Body>
          {name === 'Slider' ? (
            <Typography.Body emphasis="strong" format="numeric">
              {field.value}
            </Typography.Body>
          ) : null}
        </Inline>
        {name === 'Slider' ? (
          <Slider
            accessibilityLabel={label}
            min={min}
            max={max}
            step={1}
            value={field.value}
            minimumValueLabel={String(min)}
            maximumValueLabel={String(max)}
            onValueChange={field.slide}
          />
        ) : (
          <Input
            editable={field.editable}
            accessibilityLabel={label}
            keyboardType="number-pad"
            value={field.text}
            invalid={field.invalid}
            onChangeText={field.edit}
          />
        )}
      </ContentStack>
    );
  };
}

const toggle: CardRenderer<'Switch'> = function Toggle({ props: { label, value } }) {
  const field = useFormField(label, value);
  if (field.value === undefined) return null;
  return (
    <Inline align="center" justify="between" gap="compact">
      <Typography.Body fit="compress">{label}</Typography.Body>
      <Switch accessibilityLabel={label} value={field.value} onValueChange={field.setValue} />
    </Inline>
  );
};

const stepper: CardRenderer<'Stepper'> = function Count({ props: { label, value, min, max } }) {
  const { t } = useI18n();
  const field = useFormField(label, value);
  if (field.value === undefined) return null;
  return (
    <Inline justify="between" gap="compact" wrap>
      <Typography.Body fit="compress">{label}</Typography.Body>
      <Stepper
        decreaseLabel={t('chat.interactive.decrease', { label })}
        increaseLabel={t('chat.interactive.increase', { label })}
        min={min}
        max={max}
        value={field.value}
        onValueChange={field.setValue}
      />
    </Inline>
  );
};

const tabs: CardRenderer<'Tabs'> = function Views({ props: { label, value, options } }) {
  const field = useFormField(label, value);
  const preserveReadingPosition = useMessageListDisclosureToggle();
  if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
  return (
    <Tabs
      accessibilityLabel={label}
      layout={
        options.length === 2 && options.every((option) => option.length <= 5) ? 'hug' : 'fill'
      }
      items={options.map((option, index) => ({ label: option, value: String(index) }))}
      value={String(field.value)}
      onValueChange={(next) => {
        preserveReadingPosition();
        field.setValue(Number(next));
      }}
    />
  );
};

export function toggleChoice(selected: number[], index: number) {
  return selected.includes(index) ? selected.filter((i) => i !== index) : [...selected, index];
}

function choice(name: 'RadioGroup' | 'Select' | 'CheckboxGroup'): CardRenderer<typeof name> {
  return function Choice({ props: { label, value, options } }) {
    const { t, locale } = useI18n();
    const [filter, setFilter] = useState('');
    const field = useFormField(label, value);
    const [expanded, setExpanded] = useState(false);
    const preserveReadingPosition = useMessageListDisclosureToggle();
    if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
    const show = name !== 'Select' || expanded;
    const searchable = name !== 'RadioGroup' && options.length > 3;
    const query = searchable ? filter.trim().toLocaleLowerCase(locale) : '';
    const matches = options
      .map((option, index) => ({ option, index }))
      .filter(({ option }) => option.toLocaleLowerCase(locale).includes(query));
    const selected = Array.isArray(field.value) ? field.value : [field.value];
    return (
      <ContentStack gap="tight">
        {name === 'Select' ? (
          <SelectField
            accessibilityLabel={label}
            accessibilityState={{ expanded }}
            onPress={() => {
              preserveReadingPosition();
              setExpanded(!expanded);
            }}
          >
            <SelectField.Label>{label}</SelectField.Label>
            <SelectField.Value>
              <SelectField.ValueText>{options[selected[0]] ?? ''}</SelectField.ValueText>
            </SelectField.Value>
          </SelectField>
        ) : (
          <Typography.Body emphasis="medium">{label}</Typography.Body>
        )}
        {show && searchable ? (
          <Input
            accessibilityLabel={t('navigation.search')}
            placeholder={t('navigation.search')}
            value={filter}
            onChangeText={setFilter}
          />
        ) : null}
        {show && !matches.length ? (
          <Typography.Description>{t('chat.webSearch.noResults')}</Typography.Description>
        ) : null}
        {show
          ? matches.map(({ option, index }) => {
              const checked = selected.includes(index);
              return (
                <InteractionCard.Option
                  key={option}
                  disabled={false}
                  index={index}
                  label={option}
                  multiple={name === 'CheckboxGroup'}
                  selected={checked}
                  onPress={() => {
                    if (name === 'CheckboxGroup') {
                      field.setValue(toggleChoice(selected, index));
                    } else {
                      if (name === 'Select') preserveReadingPosition();
                      field.setValue(index);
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
  };
}

const dateRange: CardRenderer<'DateRange'> = function Dates({ props: { label, value } }) {
  const { t, locale } = useI18n();
  const field = useFormField(label, value);
  const streaming = useIsStreaming();
  if (typeof field.value !== 'string') return null;
  const [start, end] = field.value.split('/');
  return (
    <ContentStack gap="compact">
      <Typography.Body>{label}</Typography.Body>
      <DateRangePicker
        locale={locale}
        value={{
          startDate: start ? dayjs(start).toDate() : undefined,
          endDate: end ? dayjs(end).toDate() : undefined,
        }}
        onValueChange={({ startDate, endDate }) => {
          if (streaming) return;
          const first = startDate ? dayjs(startDate).format('YYYY-MM-DD') : '';
          field.setValue(endDate ? first + '/' + dayjs(endDate).format('YYYY-MM-DD') : first);
        }}
      />
      <Button variant="secondary" disabled={streaming} onPress={() => field.setValue('')}>
        {t('common.clear')}
      </Button>
    </ContentStack>
  );
};

export const controls = {
  DateRange: dateRange,
  TextField: textField,
  Stepper: stepper,
  Tabs: tabs,
  Input: numberControl('Input'),
  Slider: numberControl('Slider'),
  Switch: toggle,
  Select: choice('Select'),
  RadioGroup: choice('RadioGroup'),
  CheckboxGroup: choice('CheckboxGroup'),
} satisfies Partial<CardRenderers>;
