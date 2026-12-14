import { Picker } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import { InlineSearch, type InlineSearchProps } from '@/frontend/components/InlineSearch';

type ModelSearchControlsProps = Omit<InlineSearchProps, 'layout'> & { children: ReactNode };

export function ModelSearchControls({ children, ...search }: ModelSearchControlsProps) {
  return (
    <Picker.Filters search={<InlineSearch {...search} layout="embedded" />}>
      {children}
    </Picker.Filters>
  );
}
