import {
  Input,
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
import { useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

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

export function useCardText({
  label,
  value,
  rules,
}: Parameters<CardRenderer<'TextField'>>[0]['props']) {
  const field = useStateField(label, value);
  const streaming = useIsStreaming();
  const validation = useValidation(label, field.value, rules);
  return {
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
  const field = useStateField(label, value);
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

export function toggleChoice(selected: number[], index: number) {
  return selected.includes(index) ? selected.filter((i) => i !== index) : [...selected, index];
}

function choice(name: 'RadioGroup' | 'Select' | 'CheckboxGroup'): CardRenderer<typeof name> {
  return function Choice({ props: { label, value, options } }) {
    const field = useStateField(label, value);
    const [expanded, setExpanded] = useState(false);
    const preserveReadingPosition = useMessageListDisclosureToggle();
    if (field.value === undefined || !Array.isArray(options) || !options.length) return null;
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
        {name !== 'Select' || expanded
          ? options.map((option, index) => {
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

export const controls = {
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
