import { action, defineAction, defineFunction } from '@openuidev/lang-core';
import { reactive } from '@openuidev/lang-core/runtime';
import { z } from 'zod';

// Both the backend prompt and the native library consume the same positional schemas.
const children = z.array(z.unknown());
const value = z.union([z.number(), z.string()]);
const numberFormat = {
  unit: z.string().max(32).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  precision: z.int().min(0).max(10).optional(),
  period: z.string().max(32).optional(),
};
// Native drawing commands use a fixed 320 × 180 viewport. The tuple position
// determines what a number means. No XML, arbitrary attributes or URLs cross it.
const x = z.number().min(0).max(320);
const y = z.number().min(0).max(180);
const ink = z.enum(['primary', 'secondary', 'accent']).optional();
const shape = z.union([
  z.tuple([z.literal('line'), x, y, x, y, ink]),
  z.tuple([z.literal('rect'), x, y, x, y, ink]),
  z.tuple([z.literal('circle'), x, y, z.number().positive().max(90), ink]),
  z.tuple([z.literal('text'), x, y, z.string().min(1).max(32), ink]),
  z.tuple([
    z.literal('path'),
    z
      .array(z.tuple([x, y]))
      .min(2)
      .max(12),
    ink,
  ]),
]);
const description = z.string().trim().min(1).max(512);
const fraction = z.number().min(0).max(1);
const marker = z.tuple([fraction, fraction, z.string().trim().min(1).max(120)]);
export type PhotoMarker = z.infer<typeof marker>;

const pointKeys = z.array(z.string().min(1).max(120));
const series = z.array(z.number().nullable()).min(2).max(31);
const trendOptions = z.strictObject({
  ...numberFormat,
  axis: z.enum(['time', 'category']).optional(),
  mode: z.enum(['line', 'area', 'compact', 'bar']).optional(),
  ask: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\u0000-\u001f]+$/u)
    .optional(),
});
const measurement = z.union([
  value,
  z.strictObject({ amount: z.number().nullable(), ...numberFormat }),
]);
export type Measurement = z.infer<typeof measurement>;
const title = z.string();
const label = z.string();
const numeric = () =>
  z.object({ label, value: reactive(z.number()), min: z.number(), max: z.number() });
const choices = { options: z.array(z.string()), keys: z.array(z.string()).optional() };
const choice = () => z.object({ label, value: reactive(z.number()), ...choices });
export const budgetRows = z
  .array(
    z.strictObject({
      id: z.int().min(1).max(1_000_000),
      amount: z.int().min(0).max(1_000_000),
    }),
  )
  .max(8)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
export type BudgetRow = z.infer<typeof budgetRows>[number];
export type CardInputValue = number | boolean | string | number[] | BudgetRow[];
const chart = () => z.object({ title, labels: z.array(value), values: z.array(z.number()) });

// Sharing is an explicit property of every component. A new view must opt in
// to a projection before it can contribute values to a quote or an export.
export const cardComponents = {
  Card: {
    summary: 'group',
    description:
      'Inline by default, empty title allowed. Use "panel" only if the user asks for a separate background.',
    props: z.object({ title, children, surface: z.enum(['inline', 'panel']).optional() }),
  },
  Stack: { summary: 'group', description: 'Vertical group', props: z.object({ children }) },
  Grid: {
    summary: 'group',
    description: 'Adaptive peers or a primary view with a supporting detail',
    props: z.object({ children, layout: z.enum(['equal', 'primary']).optional() }),
  },
  Disclosure: {
    summary: 'omit',
    description: 'Expandable group',
    props: z.object({ title, children }),
  },
  Pages: {
    summary: 'page',
    description: 'Local pages, selected key is one of 1–8 distinct labels',
    props: z.object({
      label,
      value: reactive(z.string()),
      keys: z.array(z.string()).min(1).max(8),
      children,
    }),
  },
  Row: {
    summary: 'group',
    description: 'Wrapping row for short items',
    props: z.object({ children }),
  },
  Heading: {
    summary: 'text',
    description: 'Section heading',
    props: z.object({ text: z.string() }),
  },
  Text: { summary: 'text', description: 'Plain text', props: z.object({ text: value }) },
  Caption: {
    summary: 'text',
    description: 'Assumption, unit or source note',
    props: z.object({ text: value }),
  },
  Badge: { summary: 'text', description: 'Short tag', props: z.object({ text: value }) },
  Details: {
    summary: 'omit',
    description: 'Expandable explanation, initially collapsed',
    props: z.object({ title, text: z.string() }),
  },
  Steps: {
    summary: 'steps',
    description: '1–8 ordered instructions or milestones',
    props: z.object({ items: z.array(z.string()).min(1).max(8) }),
  },
  ValueRow: {
    summary: 'metric',
    description: 'Label, amount and optional supporting detail',
    props: z.object({ label, value: measurement, detail: z.string().optional() }),
  },
  Table: {
    summary: 'table',
    description: '2–3 short headers and 1–8 rows of matching width',
    props: z.object({
      headers: z.array(z.string()).min(2).max(3),
      rows: z.array(z.array(measurement).min(2).max(3)).min(1).max(8),
    }),
  },
  Metric: {
    summary: 'metric',
    description: 'One prominent result',
    props: z.object({ label, value: measurement }),
  },
  MetricGroup: {
    summary: 'series',
    description: '2–4 matching labels and values, wraps on narrow screens',
    props: z.object({
      labels: z.array(z.string()).min(2).max(4),
      values: z.array(measurement).min(2).max(4),
    }),
  },
  Progress: {
    summary: 'progress',
    description: 'Completion from 0 to 100, in percent',
    props: z.object({ label, percent: z.number() }),
  },
  Breakdown: {
    summary: 'series',
    description: '2–8 parts of a whole, matching labels and nonnegative amounts',
    props: chart(),
  },
  BarChart: {
    summary: 'series',
    description: '2–8 matching labels and nonnegative values',
    props: chart(),
  },
  LineChart: { summary: 'series', description: '2–8 matching labels and values', props: chart() },
  Trend: {
    summary: 'trend',
    description: 'Shared scale, 2–31 unique time keys, 1–3 named series of numbers or nulls',
    props: z.object({
      label,
      value: reactive(z.string()),
      keys: pointKeys.min(2).max(31),
      names: z.array(z.string().min(1).max(64)).min(1).max(3),
      series: z.array(series).min(1).max(3),
      options: trendOptions.optional(),
    }),
  },
  Drawing: {
    summary: 'drawing',
    description: 'Accessible description and 1–12 drawing commands',
    props: z.object({ description, shapes: z.array(shape).min(1).max(12) }),
  },
  Photo: {
    summary: 'photo',
    description:
      'Image number (1-based) from this question, caption and optional [x,y,label] marks',
    props: z.object({
      index: z.int().positive(),
      caption: description,
      marks: z.array(marker).max(8).optional(),
    }),
  },
  Source: {
    summary: 'source',
    description: 'Exact citation id from this reply and a short note',
    props: z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/), note: description }),
  },
  Diagram: {
    summary: 'page',
    description: '2–8 ordered steps with details and optional directed links between keys',
    props: z.object({
      label,
      value: reactive(z.string()),
      keys: pointKeys.min(2).max(8),
      details: z.array(z.string()).min(2).max(8),
      links: z
        .array(z.tuple([z.string(), z.string()]))
        .max(12)
        .optional(),
    }),
  },
  Input: { summary: 'field', description: 'Bounded integer', props: numeric() },
  Slider: { summary: 'field', description: 'Bounded integer', props: numeric() },
  Stepper: { summary: 'field', description: 'Adjust a count by one', props: numeric() },
  TextField: {
    summary: 'omit',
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
      multiline: z.boolean().optional(),
    }),
  },
  DateRange: {
    summary: 'field',
    description: 'Local calendar dates, YYYY-MM-DD/YYYY-MM-DD or empty',
    props: z.object({ label, value: reactive(z.string()) }),
  },
  BudgetRows: {
    summary: 'field',
    description: 'Editable budget with stable numeric IDs and whole amounts, up to eight rows',
    props: z.object({ label, value: reactive(budgetRows) }),
  },
  Switch: {
    summary: 'field',
    description: 'Boolean toggle',
    props: z.object({ label, value: reactive(z.boolean()) }),
  },
  Tabs: {
    summary: 'field',
    description: '2–3 short view names, zero-based index',
    props: choice(),
  },
  Select: { summary: 'field', description: 'Single zero-based option index', props: choice() },
  RadioGroup: { summary: 'field', description: 'Single zero-based option index', props: choice() },
  CheckboxGroup: {
    summary: 'field',
    description: 'Array of zero-based option indices',
    props: z.object({ label, value: reactive(z.array(z.number())), ...choices }),
  },
  Button: {
    summary: 'omit',
    description: 'A tap without an action sends the label and visible inputs to the assistant.',
    props: z.object({
      label,
      action: action().optional(),
      variant: z.enum(['primary', 'secondary']).optional(),
    }),
  },
} as const;

export type GenerativeComponent = keyof typeof cardComponents;
export const cardRoot = 'Card' satisfies GenerativeComponent;

function describeCard(name: GenerativeComponent) {
  const definition = cardComponents[name];
  const parameters = Object.entries(definition.props.shape).map(([key, schema]) => ({
    key,
    optional: schema.isOptional(),
  }));
  return {
    ...definition,
    name,
    parameters,
    required: parameters.findLastIndex((param) => !param.optional) + 1,
    childrenIndex: parameters.findIndex((param) => param.key === 'children'),
  };
}

// Parse positional arguments with the same order and optionality shown to the model.
export const cardDefinitions: ReadonlyMap<string, ReturnType<typeof describeCard>> = new Map(
  (Object.keys(cardComponents) as GenerativeComponent[]).map((name) => [name, describeCard(name)]),
);

export const cardExtensions = {
  functions: [
    defineFunction({
      name: 'At',
      description: 'Read the value matching a selected key.',
      params: z.object({ keys: pointKeys, values: z.array(value.nullable()), key: z.string() }),
      returns: value.nullable(),
      fn: ({ keys, values, key }) =>
        keys.length === values.length ? (values[keys.indexOf(key)] ?? null) : null,
    }),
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

// Keep the examples executable by the same renderer used for historical answers.
export const cardExamples = {
  comparisonTrend: `root = Card("", [chart])
$month = "May"
chart = Trend("Electricity", $month, ["Apr","May","Jun"], ["Home","Office"], [[32,28,38],[31,40,35]], {unit:"kWh"})`,
  budget: `root = Card("Travel budget", [summary, days, assumption])
$days = 3
cost = 90 * $days
summary = Stack([Metric("Total (USD)", cost), Progress("Share of $1,400 budget", cost / 1400 * 100)])
days = Slider("Days", $days, 1, 14)
assumption = Caption("Estimate at $90 per day, excluding flights")`,
  trend: `root = Card("Sample café traffic", [summary, plot, weekend])
$weekend = false
visits = $weekend ? [15, 32, 25, 18] : [40, 20, 28, 12]
summary = MetricGroup(["Total visits", "Peak per hour"], [@Sum(visits), @Max(visits)])
plot = LineChart("Visits per hour", ["8am", "9am", "10am", "11am"], visits)
weekend = Switch("Weekend", $weekend)`,
  comparison: `root = Card("Plan comparison", [period, prices, features])
$period = 0
period = Tabs("Billing period", $period, ["Monthly", "Yearly"])
prices = MetricGroup(["Basic (USD)", "Plus (USD)"], [$period == 0 ? 5 : 50, $period == 0 ? 9 : 90])
features = Table(["Plan", "Seats", "Storage"], [["Basic", 1, "5 GB"], ["Plus", 3, "20 GB"]])`,
  split: `root = Card("Shared dinner", [each, guests, bill])
$guests = 4
amounts = [82, 18, 20]
each = Metric("Per person (USD)", @Round(@Sum(amounts) / $guests, 2))
guests = Stepper("People", $guests, 1, 12)
bill = Breakdown("Bill (USD)", ["Food", "Drinks", "Tip"], amounts)`,
  explainer: `root = Card("How shadows change", [height, result, experiment, why])
$height = 2
height = Slider("Object height (m)", $height, 1, 5)
result = ValueRow("Shadow at 45° (m)", $height)
experiment = Stack([Heading("Try it"), Steps(["Keep the light at 45°.", "Double the height and compare the shadow."])])
why = Details("Why equal lengths?", "On level ground a vertical object and its shadow form the two equal legs of a 45° right triangle.")`,
  preferences: `root = Card("Weekend itinerary", [pace, interests, plan])
$pace = 0
$interests = [0]
pace = RadioGroup("Pace", $pace, ["Relaxed", "Busy"])
interests = CheckboxGroup("Interests", $interests, ["Art", "Food", "Hiking"])
plan = Button("Plan my weekend", @ToAssistant("Plan my weekend"), "primary")`,
};
