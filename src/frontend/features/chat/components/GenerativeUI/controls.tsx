import {
  Input,
  Button,
  DateRangePicker,
  type DateRangeValue,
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
import { useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import type { BudgetRow } from '@/shared/data/types/generativeUI';

import { useActiveField } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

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
  useActiveField(label);
  const field = useStateField(label, value);
  const streaming = useIsStreaming();
  const validation = useValidation(label, field.value, rules);
  if (field.value === undefined) return null;
  return (
    <ContentStack gap="compact">
      <Typography.Body>{label}</Typography.Body>
      <Input
        multiline={multiline}
        editable={!streaming}
        accessibilityLabel={label}
        value={field.value}
        invalid={validation.invalid}
        maxLength={rules?.maxLength ?? 512}
        onChangeText={(text) => {
          validation.accept(text);
          field.setValue(text);
        }}
      />
    </ContentStack>
  );
};

function numberControl(name: 'Input' | 'Slider'): CardRenderer<typeof name> {
  return function NumberControl({ props: { label, value, min, max } }) {
    useActiveField(label);
    const field = useStateField(label, value);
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
            onValueChange={(next) => {
              if (valid(next)) field.setValue(next);
            }}
          />
        ) : (
          <Input
            editable={!streaming}
            accessibilityLabel={label}
            keyboardType="number-pad"
            value={draft ?? String(field.value)}
            invalid={validation.invalid}
            onChangeText={(text) => {
              const next = parse(text);
              const accepted = validation.accept(Number.isInteger(next) ? next : undefined);
              setDraft(accepted ? undefined : text);
              if (accepted) field.setValue(next);
            }}
          />
        )}
      </ContentStack>
    );
  };
}

const toggle: CardRenderer<'Switch'> = function Toggle({ props: { label, value } }) {
  useActiveField(label);
  const field = useStateField(label, value);
  if (field.value === undefined) return null;
  return (
    <Inline align="center" justify="between" gap="compact">
      <Typography.Body fit="compress">{label}</Typography.Body>
      <Switch accessibilityLabel={label} value={field.value} onValueChange={field.setValue} />
    </Inline>
  );
};

const stepper: CardRenderer<'Stepper'> = function Count({ props: { label, value, min, max } }) {
  const { t } = useTranslation();
  useActiveField(label);
  const field = useStateField(label, value);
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
  useActiveField(label);
  const field = useStateField(label, value);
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

function choice(name: 'RadioGroup' | 'Select' | 'CheckboxGroup'): CardRenderer<typeof name> {
  return function Choice({ props: { label, value, options, keys } }) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState('');
    useActiveField(label);
    const field = useStateField(label, value);
    const [expanded, setExpanded] = useState(false);
    const preserveReadingPosition = useMessageListDisclosureToggle();
    if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
    const query = options.length > 3 ? filter.trim().toLocaleLowerCase() : '';
    const show = name !== 'Select' || expanded;
    const matches = options
      .map((option, index) => ({ option, index }))
      .filter(({ option }) => option.toLocaleLowerCase().includes(query));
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
        {show && name !== 'RadioGroup' && options.length > 3 ? (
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
                  key={keys?.[index] ?? option}
                  disabled={false}
                  index={index}
                  label={option}
                  multiple={name === 'CheckboxGroup'}
                  selected={checked}
                  onPress={() => {
                    if (name === 'CheckboxGroup') {
                      field.setValue(
                        checked ? selected.filter((i) => i !== index) : [...selected, index],
                      );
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
  const { t, i18n } = useTranslation();
  useActiveField(label);
  const field = useStateField(label, value);
  const [pending, setPending] = useState<DateRangeValue>();
  const streaming = useIsStreaming();
  const validation = useValidation(label, pending ? undefined : field.value || 'empty', {
    required: true,
  });
  if (typeof field.value !== 'string') return null;
  const [start, end] = field.value.split('/');
  const selected =
    start && end ? { startDate: dayjs(start).toDate(), endDate: dayjs(end).toDate() } : {};
  return (
    <ContentStack gap="compact">
      <Typography.Body>{label}</Typography.Body>
      <DateRangePicker
        locale={i18n.resolvedLanguage ?? i18n.language}
        value={pending ?? selected}
        onValueChange={(next) => {
          if (streaming) return;
          if (!next.startDate || !next.endDate) {
            setPending(next);
            validation.accept(undefined);
            return;
          }
          const range =
            dayjs(next.startDate).format('YYYY-MM-DD') +
            '/' +
            dayjs(next.endDate).format('YYYY-MM-DD');
          setPending(undefined);
          validation.accept(range);
          field.setValue(range);
        }}
      />
      <Button
        variant="secondary"
        disabled={streaming}
        onPress={() => {
          setPending(undefined);
          validation.accept('empty');
          field.setValue('');
        }}
      >
        {t('common.clear')}
      </Button>
    </ContentStack>
  );
};

function Amount({
  name,
  amount,
  update,
}: {
  name: string;
  amount: number;
  update: (amount: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const validation = useValidation(name, draft === undefined ? amount : undefined, {
    required: true,
    numeric: true,
    min: 0,
    max: 1_000_000,
  });
  const streaming = useIsStreaming();
  return (
    <Input
      accessibilityLabel={name}
      keyboardType="number-pad"
      value={draft ?? String(amount)}
      editable={!streaming}
      invalid={validation.invalid}
      onChangeText={(next) => {
        const n = /^(0|[1-9]\d{0,6})$/.test(next) ? Number(next) : undefined;
        if (validation.accept(n) && n !== undefined) {
          setDraft(undefined);
          update(n);
        } else setDraft(next);
      }}
    />
  );
}

const budget: CardRenderer<'BudgetRows'> = function Budget({ props: { label, value } }) {
  useActiveField(label);
  const { t } = useTranslation();
  const streaming = useIsStreaming();
  const field = useStateField(label, value);
  const [undo, setUndo] = useState<BudgetRow[]>();
  const rows = field.value;
  if (!Array.isArray(rows)) return null;
  function commit(next: BudgetRow[]) {
    setUndo(rows);
    field.setValue(next);
  }
  return (
    <ContentStack gap="compact">
      <Typography.Body emphasis="medium">{label}</Typography.Body>
      {rows.map(({ id, amount }, i) => {
        const name = label + ' ' + String(id);
        return (
          <ContentStack key={id} gap="tight">
            <Typography.Description>{name}</Typography.Description>
            <Amount
              name={name}
              amount={amount}
              update={(next) =>
                commit(rows.map((row) => (row.id === id ? { id, amount: next } : row)))
              }
            />
            <Inline wrap gap="compact">
              <Button
                variant="secondary"
                disabled={streaming || i === 0}
                onPress={() => {
                  const sorted = rows.slice();
                  [sorted[i - 1], sorted[i]] = [sorted[i], sorted[i - 1]];
                  commit(sorted);
                }}
              >
                {t('common.moveUp', { name })}
              </Button>
              <Button
                variant="secondary"
                disabled={streaming}
                onPress={() => commit(rows.filter((row) => row.id !== id))}
              >
                {t('common.remove')}
              </Button>
            </Inline>
          </ContentStack>
        );
      })}
      <Inline wrap gap="compact">
        <Button
          variant="secondary"
          disabled={streaming || rows.length >= 8}
          onPress={() => {
            let id = 1;
            while (rows.some((row) => row.id === id)) id++;
            commit([...rows, { id, amount: 0 }]);
          }}
        >
          {t('common.add')}
        </Button>
        <Button
          variant="secondary"
          disabled={streaming || !undo}
          onPress={() => {
            if (undo) field.setValue(undo);
            setUndo(undefined);
          }}
        >
          {t('imageEditor.undo')}
        </Button>
      </Inline>
      <Typography.Body emphasis="strong" format="numeric">
        {t('chat.messageUsage.total') +
          ' · ' +
          String(rows.reduce((sum, row) => sum + row.amount, 0))}
      </Typography.Body>
    </ContentStack>
  );
};

export const controls = {
  DateRange: dateRange,
  BudgetRows: budget,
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
