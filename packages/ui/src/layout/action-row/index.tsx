import type { ReactElement } from 'react';

import { ColumnGrid } from '../column-grid';

/** Two equally sized actions, in reading order. */
export function ActionRow({ children }: { children: [ReactElement, ReactElement] }) {
  return (
    <ColumnGrid columns={2} gap="item">
      {children}
    </ColumnGrid>
  );
}
