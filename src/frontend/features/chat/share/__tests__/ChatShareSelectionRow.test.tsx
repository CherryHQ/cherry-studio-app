import { TranscriptSelection } from '@cherrystudio/ui/components';
import { type PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatShareSelectionRow } from '../ChatShareControls';

let mockSelected = false;

jest.mock('@cherrystudio/ui/components', () => ({
  TranscriptSelection: { Row: ({ children }: PropsWithChildren) => children },
}));
jest.mock('@/frontend/appShell/navigation', () => ({}));
jest.mock('../../components/ChatWorkspace/context/ChatMessageRowContext', () => ({
  useChatMessageRow: () => ({}),
}));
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
  'passes the message role and current selection to the shared row (%s, selected: %s)',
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
      expect(row.root.findByType(TranscriptSelection.Row).props).toMatchObject({
        id: 'long',
        role,
        selected,
        disabled: false,
      });
    } finally {
      act(() => row.unmount());
    }
  },
);
