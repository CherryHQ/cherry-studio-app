import { SelectionExcerpt } from '@ui/components/selection-excerpt';
import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TranscriptSelection } from '../selection';

jest.mock('@ui/components/background-press', () => ({
  BackgroundPressArea: ({ children }: PropsWithChildren) => children,
  BackgroundPressExclusion: ({ children }: PropsWithChildren) => children,
}));
jest.mock('@ui/components/selection-indicator', () => ({ SelectionIndicator: () => null }));
jest.mock('@ui/components/selection-excerpt', () => ({ SelectionExcerpt: () => null }));
jest.mock('@ui/components/button', () => ({ Button: () => null }));

test.each([
  ['user', false],
  ['assistant', false],
  ['assistant', true],
] as const)(
  'passes selection to the excerpt only for assistant rows (%s, selected: %s)',
  (role, selected) => {
    let row!: ReactTestRenderer;
    act(() => {
      row = create(
        <TranscriptSelection.Row
          id="long"
          role={role}
          label={role}
          selected={selected}
          disabled={false}
          onToggle={jest.fn()}
        >
          <Text>{'line\n'.repeat(2000)}</Text>
        </TranscriptSelection.Row>,
      );
    });
    try {
      const excerpts = row.root.findAllByType(SelectionExcerpt);
      if (role === 'user') expect(excerpts).toHaveLength(0);
      else {
        expect(excerpts).toHaveLength(1);
        expect(excerpts[0].props.selected).toBe(selected);
      }
    } finally {
      act(() => row.unmount());
    }
  },
);
