import { Portal } from '@ui/components/portal';
import { type ReactNode, useLayoutEffect } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Toast, useToast } from '..';

jest.mock('@ui/components/button', () => ({
  Button: (props: object) => jest.requireActual('react').createElement('Action', props),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardStickyView: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 16, top: 24 }),
}));
jest.mock('@ui/motion-preferences', () => ({ useLiveReducedMotion: () => true }));

let toast: ReturnType<typeof useToast>['toast'];

function Probe() {
  const current = useToast();
  useLayoutEffect(() => {
    toast = current.toast;
  });
  return null;
}

describe('Toast', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('an action dismisses its own toast before invoking the selected action, without touching others', () => {
    const calls: string[] = [];
    const enable = jest.fn(() => calls.push('enable'));
    const ignore = jest.fn();

    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <Toast.Provider>
            <Probe />
          </Toast.Provider>
        </Portal.Provider>,
      );
    });

    let id!: string;
    act(() => {
      id = toast.show({
        label: 'Hint',
        actions: [
          { label: 'Enable', onPress: enable },
          { label: 'Ignore', onPress: ignore },
        ],
      });
    });

    expect(id).toBeTruthy();
    const actions = tree.root.findAllByType('Action' as any);
    expect(actions).toHaveLength(2);
    expect(actions[0]?.props.shape).toBe('pill');

    act(() => actions[0]?.props.onPress());
    calls.push('after');
    expect(enable).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['enable', 'after']);
    expect(ignore).not.toHaveBeenCalled();
    expect(tree.root.findAllByType('Action' as any)).toHaveLength(0);

    act(() => tree.unmount());
  });

  test('auto-dismisses after duration and supports explicit hide', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <Toast.Provider>
            <Probe />
          </Toast.Provider>
        </Portal.Provider>,
      );
    });

    act(() => {
      toast.show({ duration: 1500, label: 'Copied' });
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Copied')).toBe(
      true,
    );

    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Copied')).toBe(
      false,
    );

    let persistentId = '';
    act(() => {
      persistentId = toast.show({ duration: 0, label: 'Syncing' });
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Syncing')).toBe(
      true,
    );

    act(() => {
      toast.hide(persistentId);
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Syncing')).toBe(
      false,
    );

    act(() => tree.unmount());
  });
});
