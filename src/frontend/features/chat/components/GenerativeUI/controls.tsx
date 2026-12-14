import {
  Input,
  InteractionCard,
  SelectField,
  Slider,
  Switch,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { defineComponent, reactive, useStateField } from '@openuidev/react-lang';
import { createContext, use, useState } from 'react';
import { z } from 'zod';

export const InputValidityContext = createContext<((label: string, valid: boolean) => void) | null>(
  null,
);

function numberControl(name: 'Input' | 'Slider') {
  return defineComponent({
    name,
    description: 'Bounded integer',
    props: z.object({
      label: z.string(),
      value: reactive(z.number()),
      min: z.number(),
      max: z.number(),
    }),
    component: function NumberControl({ props: { label, value, min, max } }) {
      const field = useStateField(label, value);
      const reportValidity = use(InputValidityContext);
      const [draft, setDraft] = useState<string>();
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
              accessibilityLabel={label}
              keyboardType="number-pad"
              value={draft ?? String(field.value)}
              invalid={draft !== undefined}
              onChangeText={(text) => {
                const next = parse(text);
                const accepted = valid(next);
                setDraft(accepted ? undefined : text);
                reportValidity?.(label, accepted);
                if (accepted) field.setValue(next);
              }}
            />
          )}
        </ContentStack>
      );
    },
  });
}

const toggle = defineComponent({
  name: 'Switch',
  description: 'Boolean toggle',
  props: z.object({ label: z.string(), value: reactive(z.boolean()) }),
  component: function Toggle({ props: { label, value } }) {
    const field = useStateField(label, value);
    return (
      <Inline align="center" justify="between" gap="compact">
        <Typography.Body fit="compress">{label}</Typography.Body>
        <Switch accessibilityLabel={label} value={field.value} onValueChange={field.setValue} />
      </Inline>
    );
  },
});

function choice(name: 'RadioGroup' | 'Select' | 'CheckboxGroup') {
  return defineComponent({
    name,
    description: 'Zero-based option indices',
    props: z.object({
      label: z.string(),
      value: reactive(z.union([z.number(), z.array(z.number())])),
      options: z.array(z.string()),
    }),
    component: function Choice({ props: { label, value, options } }) {
      const field = useStateField(label, value);
      const [expanded, setExpanded] = useState(false);
      const selected = Array.isArray(field.value) ? field.value : [field.value];
      return (
        <ContentStack gap="tight">
          {name === 'Select' ? (
            <SelectField
              accessibilityLabel={label}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded(!expanded)}
            >
              <SelectField.Label>{label}</SelectField.Label>
              <SelectField.Value>
                <SelectField.ValueText>{options[selected[0]]}</SelectField.ValueText>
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
                        field.setValue(
                          checked ? selected.filter((i) => i !== index) : [...selected, index],
                        );
                      } else {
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
    },
  });
}

export const controls = {
  Input: numberControl('Input'),
  Slider: numberControl('Slider'),
  Switch: toggle,
  Select: choice('Select'),
  RadioGroup: choice('RadioGroup'),
  CheckboxGroup: choice('CheckboxGroup'),
};
