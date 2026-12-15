import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ConversationFrame } from '../conversation-frame';

jest.mock('../../components/progressive-blur', () => {
  const React = jest.requireActual('react');
  return {
    ProgressiveBlur: {
      Scope: ({ children }: { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurScope', null, children),
      Target: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurTarget', props, children),
    },
  };
});
jest.mock('../reading-frame', () => ({
  ReadingFrame: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: () => 1,
    useAnimatedStyle: () => ({}),
  };
});

describe('ConversationFrame', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('wraps overlay conversations in ProgressiveBlur.Scope and binds soft top edge for default surface', () => {
    act(() => {
      renderer = create(
        <ConversationFrame renderHeader={() => <Text>Header</Text>}>
          <Text>Body</Text>
        </ConversationFrame>,
      );
    });

    expect(renderer!.root.findAllByType('ProgressiveBlurScope' as never)).toHaveLength(1);
    const target = renderer!.root.findByType('ProgressiveBlurTarget' as never);
    expect(target.props).toMatchObject({
      className: 'bg-chat-background',
      navigationBarTopEdge: 'soft',
    });

    act(() =>
      renderer!.update(
        <ConversationFrame renderHeader={() => <Text>Header</Text>} surface="sheet">
          <Text>Body</Text>
        </ConversationFrame>,
      ),
    );
    expect(renderer!.root.findByType('ProgressiveBlurTarget' as never).props).toMatchObject({
      className: 'bg-transparent',
      navigationBarTopEdge: 'none',
    });
  });

  test('skips ProgressiveBlur.Scope when headerPlacement is inline', () => {
    act(() => {
      renderer = create(
        <ConversationFrame headerPlacement="inline" renderHeader={() => <Text>Header</Text>}>
          <Text>Body</Text>
        </ConversationFrame>,
      );
    });

    expect(renderer!.root.findAllByType('ProgressiveBlurScope' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('ProgressiveBlurTarget' as never)).toHaveLength(0);
  });
});
