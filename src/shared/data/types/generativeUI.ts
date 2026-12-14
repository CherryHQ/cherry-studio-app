// Positional argument order is part of the language. Keep this catalog independent of React Native.
export const generativeUI = {
  Card: ['title', 'children'],
  Stack: ['children'],
  Row: ['children'],
  Text: ['text'],
  Badge: ['text'],
  Metric: ['label', 'value'],
  BarChart: ['title', 'labels', 'values'],
  LineChart: ['title', 'labels', 'values'],
  Input: ['label', 'value', 'min', 'max'],
  Slider: ['label', 'value', 'min', 'max'],
  Switch: ['label', 'value'],
  Select: ['label', 'value', 'options'],
  RadioGroup: ['label', 'value', 'options'],
  CheckboxGroup: ['label', 'value', 'options'],
} as const;

export type GenerativeComponent = keyof typeof generativeUI;

export const arithmeticOperators = new Set(['+', '-', '*', '/', '%']);
export const comparisonOperators = new Set(['==', '!=', '<', '>', '<=', '>=']);

export const generativeUIExample = `root = Card("Travel budget", [days, total])
$days = 3
days = Slider("Days", $days, 1, 14)
total = Metric("Total (USD)", 90 * $days)`;
