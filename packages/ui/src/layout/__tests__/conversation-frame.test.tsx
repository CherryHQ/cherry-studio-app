import type { ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ConversationFrame } from '../conversation-frame';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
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
  const platform = Platform.OS;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Platform.OS = platform;
  });

  test('wraps overlay conversations in ProgressiveBlur.Scope and binds soft top edge for default surface', () => {
    act(() => {
      renderer = create(
        <ConversationFrame renderHeader={() => <Text>Header</Text>}>
          <ConversationFrame.Content>
            <Text>Body</Text>
          </ConversationFrame.Content>
          <Text>Composer</Text>
        </ConversationFrame>,
      );
    });

    expect(renderer!.root.findAllByType('ProgressiveBlurScope' as never)).toHaveLength(1);
    const target = renderer!.root.findByType('ProgressiveBlurTarget' as never);
    expect(target.findAllByType(Text).map((node) => node.props.children)).toEqual(['Body']);
    expect(target.props).toMatchObject({
      className: 'bg-chat-background',
      navigationBarTopEdge: 'soft',
    });

    act(() =>
      renderer!.update(
        <ConversationFrame renderHeader={() => <Text>Header</Text>} surface="sheet">
          <ConversationFrame.Content>
            <Text>Body</Text>
          </ConversationFrame.Content>
          <Text>Composer</Text>
        </ConversationFrame>,
      ),
    );
    expect(renderer!.root.findByType('ProgressiveBlurTarget' as never).props).toMatchObject({
      className: 'bg-transparent',
      navigationBarTopEdge: 'none',
    });
  });

  test('keeps a faint, fixed crop while reading and excludes it from sheets', () => {
    Platform.OS = 'android';
    const photo = { uri: 'file:///local.webp', x: 0.25, y: 0.75, zoom: 2, intensity: 0.8 };
    const conversation = (surface: 'default' | 'sheet') => (
      <ConversationFrame renderHeader={() => null} surface={surface}>
        <ConversationFrame.Content reading photo={photo}>
          <Text>Answer</Text>
        </ConversationFrame.Content>
      </ConversationFrame>
    );
    act(() => {
      renderer = create(conversation('default'));
    });
    const image = renderer!.root.findByProps({ testID: 'conversation-photo' });
    expect(image.props).toMatchObject({
      source: photo.uri,
      contentPosition: { left: '25%', top: '75%' },
      style: { left: '-25%', top: '-75%', width: '200%', height: '200%', opacity: 0.2 },
    });
    act(() => renderer!.update(conversation('sheet')));
    expect(renderer!.root.findAllByProps({ testID: 'conversation-photo' })).toHaveLength(0);
  });

  test('skips ProgressiveBlur.Scope when headerPlacement is inline', () => {
    act(() => {
      renderer = create(
        <ConversationFrame headerPlacement="inline" renderHeader={() => <Text>Header</Text>}>
          <ConversationFrame.Content>
            <Text>Body</Text>
          </ConversationFrame.Content>
          <Text>Composer</Text>
        </ConversationFrame>,
      );
    });

    expect(renderer!.root.findAllByType('ProgressiveBlurScope' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('ProgressiveBlurTarget' as never)).toHaveLength(0);
  });
});
