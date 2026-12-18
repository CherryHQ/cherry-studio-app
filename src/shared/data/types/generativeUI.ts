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
const choice = () => z.object({ label, value: reactive(z.number()), options: z.array(z.string()) });
const chart = () => z.object({ title, labels: z.array(value), values: z.array(z.number()) });

export const cardComponents = {
  Card: { description: 'Root card, 1–12 children', props: z.object({ title, children }) },
  Stack: { description: 'Vertical group', props: z.object({ children }) },
  Row: { description: 'Wrapping row for short items', props: z.object({ children }) },
  Heading: { description: 'Section heading', props: z.object({ text: z.string() }) },
  Text: { description: 'Plain text', props: z.object({ text: value }) },
  Caption: { description: 'Assumption, unit or source note', props: z.object({ text: value }) },
  Badge: { description: 'Short tag', props: z.object({ text: value }) },
  Details: {
    description: 'Expandable explanation, initially collapsed',
    props: z.object({ title, text: z.string() }),
  },
  Steps: {
    description: '1–8 ordered instructions or milestones',
    props: z.object({ items: z.array(z.string()).min(1).max(8) }),
  },
  ValueRow: { description: 'Compact key and value', props: z.object({ label, value }) },
  Table: {
    description: '2–3 short headers and 1–8 rows of matching width',
    props: z.object({
      headers: z.array(z.string()).min(2).max(3),
      rows: z.array(z.array(value).min(2).max(3)).min(1).max(8),
    }),
  },
  Metric: { description: 'One prominent result', props: z.object({ label, value }) },
  MetricGroup: {
    description: '2–4 matching labels and values, wraps on narrow screens',
    props: z.object({
      labels: z.array(z.string()).min(2).max(4),
      values: z.array(value).min(2).max(4),
    }),
  },
  Progress: {
    description: 'Completion from 0 to 100, in percent',
    props: z.object({ label, percent: z.number() }),
  },
  Breakdown: {
    description: '2–8 parts of a whole, matching labels and nonnegative amounts',
    props: chart(),
  },
  BarChart: { description: '2–8 matching labels and nonnegative values', props: chart() },
  LineChart: { description: '2–8 matching labels and values', props: chart() },
  Input: { description: 'Bounded integer', props: numeric() },
  Slider: { description: 'Bounded integer', props: numeric() },
  Stepper: { description: 'Adjust a count by one', props: numeric() },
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
  Tabs: { description: '2–3 short view names, zero-based index', props: choice() },
  Select: { description: 'Single zero-based option index', props: choice() },
  RadioGroup: { description: 'Single zero-based option index', props: choice() },
  CheckboxGroup: {
    description: 'Array of zero-based option indices',
    props: z.object({ label, value: reactive(z.array(z.number())), options: z.array(z.string()) }),
  },
  Button: {
    description: 'A tap without an action sends the label and all inputs to the assistant.',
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

// These programs are both prompt examples and fixtures for the native renderer.
export const cardExamples = {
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
