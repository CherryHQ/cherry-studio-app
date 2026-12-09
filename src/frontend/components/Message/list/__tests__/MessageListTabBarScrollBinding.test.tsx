import type { ReactNode } from 'react';
import { type LayoutChangeEvent, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationShellTabBarMinimizeContext } from '@/frontend/appShell/navigationShell/state';

import { MessageList } from '../../MessageList';
import type { MessageListItem } from '../../types';

let latestOnLayout: ((event: LayoutChangeEvent) => void) | undefined;

jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

jest.mock('@/frontend/utils/constants', () => ({
  isLiquidGlassAvailable: true,
}));

jest.mock('../../../../../../modules/tab-bar-menu', () => {
  const React = jest.requireActual('react');
  return {
    TabBarScrollBindingView: (props: Record<string, unknown>) =>
      React.createElement('TabBarScrollBindingView', props),
  };
});

jest.mock('@legendapp/list/keyboard', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return {
    KeyboardAwareLegendList: (props: { onLayout?: (event: LayoutChangeEvent) => void }) => {
      latestOnLayout = props.onLayout;
      return <MockView testID="legend-list" />;
    },
  };
});

jest.mock('@cherrystudio/ui/components', () => ({
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
  MarkdownStyleProvider: ({ children }: { children?: ReactNode }) => children,
  ScrollInteractionBoundary: ({
    children,
    ...handlers
  }: {
    children: (handlers: Record<string, unknown>) => ReactNode;
  }) => children(handlers),
  ScrollToBottomButton: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({ debug: jest.fn() }),
  },
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    useAnimatedReaction: jest.fn(),
    useDerivedValue: <T,>(factory: () => T) => {
      const factoryRef = React.useRef(factory);
      factoryRef.current = factory;
      return React.useRef({
        get: () => factoryRef.current(),
        get value() {
          return factoryRef.current();
        },
      }).current;
    },
    useSharedValue: <T,>(initial: T) =>
      React.useRef({
        get: () => initial,
        set: jest.fn(),
        value: initial,
      }).current,
  };
});

describe('MessageListTabBarScrollBinding', () => {
  let renderer: ReactTestRenderer | undefined;
  let originalPlatformOS: typeof Platform.OS;
  let rafQueue: FrameRequestCallback[];
  let originalRaf: typeof globalThis.requestAnimationFrame;
  let originalCancelRaf: typeof globalThis.cancelAnimationFrame;

  const sampleMessages: MessageListItem[] = [
    {
      data: { parts: [{ text: 'hello', type: 'text' }] },
      id: 'm1',
      role: 'user',
      status: 'success',
    },
  ];

  beforeEach(() => {
    originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    latestOnLayout = undefined;
    rafQueue = [];
    originalRaf = globalThis.requestAnimationFrame;
    originalCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    globalThis.cancelAnimationFrame = (id) => {
      if (typeof id === 'number' && id > 0 && id <= rafQueue.length) {
        rafQueue[id - 1] = () => undefined;
      }
    };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  });

  function flushRaf() {
    const callbacks = rafQueue.splice(0, rafQueue.length);
    for (const cb of callbacks) cb(0);
  }

  test('rebinds after list layout and when tab bar minimize lock clears across animation frame', () => {
    const renderTree = (locked: boolean, messages = sampleMessages) => (
      <NavigationShellTabBarMinimizeContext value={locked}>
        <MessageList
          contentBottomInset={80}
          contentTopInset={44}
          dataKey="conv-1"
          keyboardOffset={26}
          messages={messages}
          renderMessage={() => null}
        />
      </NavigationShellTabBarMinimizeContext>
    );

    const bindingView = () => renderer!.root.findByType('TabBarScrollBindingView' as never);

    act(() => {
      renderer = create(renderTree(true));
    });
    expect(bindingView().props.bindingKey).toBe('conv-1:0');
    expect(rafQueue).toHaveLength(0);

    // Layout completes while locked -> still waits for unlock.
    act(() => {
      latestOnLayout?.({
        nativeEvent: { layout: { height: 600, width: 390, x: 0, y: 0 } },
      } as LayoutChangeEvent);
    });
    act(flushRaf);
    expect(bindingView().props.bindingKey).toBe('conv-1:0');

    // Minimize lock clears after opening populated chat -> rAF schedules clean UIKit rebind.
    act(() => {
      renderer!.update(renderTree(false));
    });
    expect(rafQueue).toHaveLength(1);
    act(flushRaf);
    expect(bindingView().props.bindingKey).toBe('conv-1:1');
  });
});
