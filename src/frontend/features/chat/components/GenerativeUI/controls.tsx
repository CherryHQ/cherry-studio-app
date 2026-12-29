import { CardContent } from '@cherrystudio/ui/components';
import { parseStructuredRules, validate } from '@openuidev/lang-core';
import { useFormValidation, useIsStreaming, useStateField } from '@openuidev/react-lang';
import dayjs from 'dayjs';
import { use, useLayoutEffect, useMemo, useState } from 'react';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';

import { CardActions } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

// OpenUI keeps bindings even when a conditional or page removes the control.
function useFormField<TValue>(label: string, value: TValue) {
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

const textField: CardRenderer<'TextField'> = function TextField({
  props: { label, value, rules, multiline },
}) {
  const field = useFormField(label, value);
  const streaming = useIsStreaming();
  const validation = useValidation(label, field.value, rules);
  if (field.value === undefined) return null;
  return (
    <CardContent.Field
      label={label}
      multiline={multiline}
      editable={!streaming}
      value={field.value}
      invalid={validation.invalid}
      maxLength={rules?.maxLength ?? 512}
      onValueChange={(text) => {
        validation.accept(text);
        field.setValue(text);
      }}
    />
  );
};

function numberControl(name: 'Input' | 'Slider'): CardRenderer<typeof name> {
  return function NumberControl({ props: { label, value, min, max } }) {
    const field = useFormField(label, value);
    const streaming = useIsStreaming();
    const [draft, setDraft] = useState<string>();
    const validation = useValidation(label, draft === undefined ? field.value : undefined, {
      required: true,
      numeric: true,
      min,
      max,
    });
    if (field.value === undefined) return null;
    const valid = (n: number) => Number.isInteger(n) && n >= min && n <= max;
    const parse = (text: string) => (/^(0|[1-9]\d{0,6})$/.test(text) ? Number(text) : NaN);
    return name === 'Slider' ? (
      <CardContent.Range
        label={label}
        min={min}
        max={max}
        value={field.value}
        onValueChange={(next) => {
          if (valid(next)) field.setValue(next);
        }}
      />
    ) : (
      <CardContent.Field
        label={label}
        numeric
        editable={!streaming}
        value={draft ?? String(field.value)}
        invalid={validation.invalid}
        onValueChange={(text) => {
          const next = parse(text);
          const accepted = validation.accept(Number.isInteger(next) ? next : undefined);
          setDraft(accepted ? undefined : text);
          if (accepted) field.setValue(next);
        }}
      />
    );
  };
}

const toggle: CardRenderer<'Switch'> = function Toggle({ props: { label, value } }) {
  const field = useFormField(label, value);
  if (field.value === undefined) return null;
  return <CardContent.Switch label={label} value={field.value} onValueChange={field.setValue} />;
};

const stepper: CardRenderer<'Stepper'> = function Count({ props: { label, value, min, max } }) {
  const { t } = useI18n();
  const field = useFormField(label, value);
  if (field.value === undefined) return null;
  return (
    <CardContent.Stepper
      label={label}
      decreaseLabel={t('chat.interactive.decrease', { label })}
      increaseLabel={t('chat.interactive.increase', { label })}
      min={min}
      max={max}
      value={field.value}
      onValueChange={field.setValue}
    />
  );
};

const tabs: CardRenderer<'Tabs'> = function Views({ props: { label, value, options } }) {
  const field = useFormField(label, value);
  if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
  return (
    <CardContent.Tabs
      label={label}
      options={options}
      value={field.value}
      onValueChange={field.setValue}
    />
  );
};

function choice(name: 'RadioGroup' | 'Select' | 'CheckboxGroup'): CardRenderer<typeof name> {
  return function Choice({ props: { label, value, options } }) {
    const { t, locale } = useI18n();
    const field = useFormField(label, value);
    if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
    const searchLabel = t('navigation.search');
    const emptyLabel = t('chat.webSearch.noResults');
    if (name === 'CheckboxGroup') {
      return Array.isArray(field.value) ? (
        <CardContent.Choice
          label={label}
          options={options}
          locale={locale}
          searchLabel={searchLabel}
          emptyLabel={emptyLabel}
          kind="multiple"
          value={field.value}
          onValueChange={field.setValue}
        />
      ) : null;
    }
    return typeof field.value === 'number' ? (
      <CardContent.Choice
        label={label}
        options={options}
        locale={locale}
        searchLabel={searchLabel}
        emptyLabel={emptyLabel}
        kind={name === 'Select' ? 'select' : 'radio'}
        value={field.value}
        onValueChange={field.setValue}
      />
    ) : null;
  };
}

const dateRange: CardRenderer<'DateRange'> = function Dates({ props: { label, value } }) {
  const { t, locale } = useI18n();
  const field = useFormField(label, value);
  const streaming = useIsStreaming();
  if (typeof field.value !== 'string') return null;
  const [start, end] = field.value.split('/');
  return (
    <CardContent.Dates
      label={label}
      disabled={streaming}
      clearLabel={t('common.clear')}
      onClear={() => field.setValue('')}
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
