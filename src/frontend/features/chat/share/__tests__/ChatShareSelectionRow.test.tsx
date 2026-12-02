import { type PropsWithChildren } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatShareSelectionRow } from '../ChatShareControls';

jest.mock('@cherrystudio/ui/components', () => ({
  BackgroundPressArea: ({ children }: PropsWithChildren) => children,
  BackgroundPressExclusion: ({ children }: PropsWithChildren) => children,
  SelectionIndicator: () => null,
}));
jest.mock('@/frontend/appShell/navigation', () => ({}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: (colors: string[]) => colors.map(() => 'black'),
}));
jest.mock('../../components/ChatWorkspace/context/ChatMessageRowContext', () => ({
  useChatMessageRow: () => ({}),
}));
jest.mock('../ChatShareDragSelection', () => ({ useChatShareDragRow: () => undefined }));
jest.mock('../chatShareSelection', () => ({
  useChatShareSelectionActions: () => ({}),
  useChatShareSelectionState: () => ({}),
  useIsChatMessageSelected: () => false,
  useIsChatShareSelecting: () => true,
}));

test.each(['user', 'assistant'] as const)(
  'clips only assistant excerpts in a long %s row',
  (role) => {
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
      const fade = () =>
        excerpt!.findAllByType(View).find((view) => view.props.style?.experimental_backgroundImage);
      const resize = (height: number) =>
        act(() => content.props.onLayout({ nativeEvent: { layout: { height } } }));

      expect(fade()).toBeUndefined();
      resize(235);
      expect(fade()?.props).toMatchObject({
        pointerEvents: 'none',
        style: { experimental_backgroundImage: 'linear-gradient(to bottom, transparent, black)' },
      });
      resize(234);
      expect(fade()).toBeUndefined();
    } finally {
      act(() => row.unmount());
    }
  },
);
