import { SelectionExcerpt } from '@cherrystudio/ui/components';
import { type PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatShareSelectionRow } from '../ChatShareControls';

let mockSelected = false;

jest.mock('@cherrystudio/ui/components', () => ({
  BackgroundPressArea: ({ children }: PropsWithChildren) => children,
  BackgroundPressExclusion: ({ children }: PropsWithChildren) => children,
  SelectionIndicator: () => null,
  SelectionExcerpt: () => null,
}));
jest.mock('@/frontend/appShell/navigation', () => ({}));
jest.mock('../../components/ChatWorkspace/context/ChatMessageRowContext', () => ({
  useChatMessageRow: () => ({}),
}));
jest.mock('../ChatShareDragSelection', () => ({ useChatShareDragRow: () => ({}) }));
jest.mock('../chatShareSelection', () => ({
  useChatShareSelectionActions: () => ({}),
  useChatShareSelectionState: () => ({}),
  useIsChatMessageSelected: (id?: string) => id === 'long' && mockSelected,
  useIsChatShareSelecting: () => true,
}));

test.each([
  ['user', false],
  ['assistant', false],
  ['assistant', true],
] as const)(
  'passes selection to the excerpt for assistant rows only (%s, selected: %s)',
  (role, selected) => {
    mockSelected = selected;
    let row!: ReactTestRenderer;
    act(() => {
      row = create(
        <ChatShareSelectionRow message={{ data: {}, id: 'long', role, status: 'success' }}>
          <Text>{'line\n'.repeat(2000)}</Text>
        </ChatShareSelectionRow>,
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
