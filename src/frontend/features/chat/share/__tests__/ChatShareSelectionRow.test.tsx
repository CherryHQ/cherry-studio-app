import { LinearGradient } from 'expo-linear-gradient';
import { type PropsWithChildren } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatShareSelectionRow } from '../ChatShareControls';

let mockSelected = false;

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('@cherrystudio/ui/components', () => ({
  BackgroundPressArea: ({ children }: PropsWithChildren) => children,
  BackgroundPressExclusion: ({ children }: PropsWithChildren) => children,
  SelectionIndicator: () => null,
}));
jest.mock('@/frontend/appShell/navigation', () => ({}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => ['white', 'rgba(0, 0, 0, 0.05)'],
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: className === 'bg-secondary/0' ? 'rgba(0, 0, 0, 0)' : 'rgba(255, 255, 255, 0)',
  }),
}));
jest.mock('../../components/ChatWorkspace/context/ChatMessageRowContext', () => ({
  useChatMessageRow: () => ({}),
}));
jest.mock('../ChatShareDragSelection', () => ({ useChatShareDragRow: () => undefined }));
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
] as const)('clips and fades only long assistant excerpts (%s, selected: %s)', (role, selected) => {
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
    const excerpt = row.root
      .findAllByType(View)
      .find((view) => StyleSheet.flatten(view.props.style)?.maxHeight === 234);
    if (role === 'user') {
      expect(excerpt).toBeUndefined();
      return;
    }

    expect(excerpt?.props.style).toMatchObject({ maxHeight: 234, overflow: 'hidden' });
    const content = excerpt!.findAllByType(View).find((view) => view.props.onLayout)!;
    const fadeColors = () =>
      excerpt!.findAllByType(LinearGradient).map((gradient) => gradient.props.colors);
    const resize = (height: number) =>
      act(() => content.props.onLayout({ nativeEvent: { layout: { height } } }));

    expect(fadeColors()).toEqual([]);
    resize(235);
    expect(fadeColors()).toEqual(
      selected
        ? [
            ['rgba(255, 255, 255, 0)', 'white'],
            ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.05)'],
          ]
        : [['rgba(255, 255, 255, 0)', 'white']],
    );
    resize(234);
    expect(fadeColors()).toEqual([]);
  } finally {
    act(() => row.unmount());
  }
});
