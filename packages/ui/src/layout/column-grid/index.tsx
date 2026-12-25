import { Children, type ReactNode } from 'react';

import { ContentStack, Inline, type LayoutGap } from '../content-stack';

type ColumnGridProps = {
  children: ReactNode;
  empty?: ReactNode;
  columns: 1 | 2 | 3;
  gap?: LayoutGap;
  rowGap?: LayoutGap;
};

/** A short grid keeps the last row aligned without stretching its final cell. */
export function ColumnGrid({ children, columns, empty, gap, rowGap = gap }: ColumnGridProps) {
  const items = Children.toArray(children);
  if (items.length === 0) return empty ?? null;
  const rows: ReactNode[] = [];
  for (let index = 0; index < items.length; index += columns) {
    const cells = items.slice(index, index + columns);
    rows.push(
      <Inline align="stretch" gap={gap} key={index}>
        {Children.map(cells, (cell) => (
          <ContentStack size="remaining">{cell}</ContentStack>
        ))}
        {Array.from({ length: columns - cells.length }, (_, slot) => (
          <ContentStack key={`space-${slot}`} size="fill" />
        ))}
      </Inline>,
    );
  }
  return <ContentStack gap={rowGap}>{rows}</ContentStack>;
}
