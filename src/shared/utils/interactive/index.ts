import { createLibrary, defineComponent, isElementNode } from '@openuidev/lang-core';
import type { z } from 'zod';

import {
  cardComponents,
  cardDefinitions,
  cardExtensions,
  cardRoot,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

export function readTable(props: unknown) {
  const parsed = cardComponents.Table.props.safeParse(props);
  if (!parsed.success) return;
  const { headers, rows, children } = parsed.data;
  if (rows.some((row) => row.length !== headers.length)) return;
  if (
    children &&
    (children.length !== rows.length ||
      children.some(
        (node) => node !== null && (!isElementNode(node) || node.typeName !== 'Button'),
      ))
  )
    return;
  return parsed.data;
}

type BarValues = z.infer<typeof cardComponents.BarChart.props.shape.values>;

function isMatrix(values: BarValues): values is (number | null)[][] {
  return Array.isArray(values[0]);
}

// Keep display, ranking order and exported values on the same category/series pairs.
export function readBars(props: unknown) {
  const result = cardComponents.BarChart.props.safeParse(props);
  if (!result.success) return;
  const { title, labels, values, options } = result.data;
  const mode = options?.mode ?? 'single';
  const names = options?.names ?? [];
  const series = isMatrix(values) ? values : [values];
  if (!labels.length || series.some((row) => row.length !== labels.length)) return;
  if (mode === 'grouped' || mode === 'stacked') {
    if (series.length !== names.length || new Set(names).size !== names.length) return;
  } else if (series.length !== 1 || names.length) return;
  const points = labels.map((label, index) => ({
    key: JSON.stringify([label, labels.slice(0, index).filter((other) => label === other).length]),
    label: String(label),
    values: series.map((row) => row[index]),
  }));
  if (mode === 'ranking') {
    points.sort((a, b) => {
      const first = a.values[0];
      const second = b.values[0];
      if (first === null || second === null)
        return Number(first === null) - Number(second === null);
      return second - first;
    });
  }
  return { title, mode, names, points, options };
}

// A single @Each inside a literal list produces a nested array. Count its
// rows individually and skip conditional nulls in both the view and the text.
export function listElements(children: unknown) {
  return Array.isArray(children) ? children.flat().filter(isElementNode) : [];
}

// The prompt and native renderer share positional schemas without loading UI code in the backend.
export function cardLibraryDefinition<R>(render: (name: GenerativeComponent) => R) {
  return {
    root: cardRoot,
    components: [...cardDefinitions.values()].map(({ name, props, description }) =>
      defineComponent<typeof props, R>({ name, props, description, component: render(name) }),
    ),
    ...cardExtensions,
  };
}
export const catalog = createLibrary(cardLibraryDefinition(() => null));
