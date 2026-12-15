import { action, defineAction, defineFunction } from '@openuidev/lang-core';
import { reactive } from '@openuidev/lang-core/runtime';
import { z } from 'zod';

// Both the backend prompt and the native library consume the same positional schemas.
const children = z.array(z.unknown());
const value = z.union([z.number(), z.string()]);
const title = z.string();
const label = z.string();
const numeric = () =>
  z.object({ label, value: reactive(z.number()), min: z.number(), max: z.number() });
const choice = () =>
  z.object({
    label,
    value: reactive(z.union([z.number(), z.array(z.number())])),
    options: z.array(z.string()),
  });
const chart = () => z.object({ title, labels: z.array(value), values: z.array(z.number()) });

export const cardComponents = {
  Card: { description: 'Root card, 1–12 children', props: z.object({ title, children }) },
  Stack: { description: 'Vertical group', props: z.object({ children }) },
  Row: { description: 'Wrapping row', props: z.object({ children }) },
  Text: { description: 'Plain text', props: z.object({ text: value }) },
  Badge: { description: 'Short tag', props: z.object({ text: value }) },
  Metric: { description: 'Calculated result', props: z.object({ label, value }) },
  BarChart: { description: '2–8 matching labels and nonnegative values', props: chart() },
  LineChart: { description: '2–8 matching labels and values', props: chart() },
  Input: { description: 'Bounded integer', props: numeric() },
  Slider: { description: 'Bounded integer', props: numeric() },
  TextField: {
    description: 'Short, non-sensitive text with optional validation rules.',
    props: z.object({
      label,
      value: reactive(z.string()),
      rules: z
        .strictObject({
          required: z.boolean().optional(),
          email: z.boolean().optional(),
          url: z.boolean().optional(),
          numeric: z.boolean().optional(),
          min: z.number().optional(),
          max: z.number().optional(),
          minLength: z.int().min(0).max(512).optional(),
          maxLength: z.int().min(1).max(512).optional(),
        })
        .optional(),
    }),
  },
  Switch: {
    description: 'Boolean toggle',
    props: z.object({ label, value: reactive(z.boolean()) }),
  },
  Select: { description: 'Single zero-based option index', props: choice() },
  RadioGroup: { description: 'Single zero-based option index', props: choice() },
  CheckboxGroup: { description: 'Array of zero-based option indices', props: choice() },
  Button: {
    description: 'Explicit tap. Without an action, sends the label and choices to the assistant.',
    props: z.object({
      label,
      action: action().optional(),
      variant: z.enum(['primary', 'secondary']).optional(),
    }),
  },
};

export type GenerativeComponent = keyof typeof cardComponents;
export const generativeUI = Object.fromEntries(
  Object.entries(cardComponents).map(([name, spec]) => [name, Object.keys(spec.props.shape)]),
);

export const cardExtensions = {
  functions: [
    defineFunction({
      name: 'Percent',
      description: 'Display part as a rounded percentage of total.',
      params: z.object({ part: z.number(), total: z.number() }),
      returns: z.string(),
      fn: ({ part, total }) =>
        total ? (part / total).toLocaleString(undefined, { style: 'percent' }) : '—',
    }),
  ],
  actions: [
    defineAction({
      name: 'ShareAnswer',
      description: 'Open the app share selector for this answer. The user chooses what to share.',
      params: z.object({}),
    }),
  ],
};

export const cardTools = [
  {
    name: 'usage',
    description:
      'Token totals for the last 1 to 8 completed replies in this conversation window, oldest first. Only known totals are returned.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 8 } },
    },
    outputSchema: {
      type: 'object',
      properties: { totals: { type: 'array', items: { type: 'number' } } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'copyText',
    description: 'Copy short visible text to the clipboard on an explicit Copy tap.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    outputSchema: { type: 'object', properties: { copied: { type: 'boolean' } } },
    annotations: { readOnlyHint: false },
  },
];

export const generativeUIExample = `root = Card("Travel budget", [days, total])
$days = 3
days = Slider("Days", $days, 1, 14)
total = Metric("Total (USD)", 90 * $days)`;
