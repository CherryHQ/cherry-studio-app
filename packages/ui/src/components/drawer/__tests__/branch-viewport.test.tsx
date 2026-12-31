import { useScrollInteraction } from '@ui/components/scroll-interaction/scroll-interaction-context';
import { createElement, type ReactElement, type ReactNode, type Ref } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerBranchScrollView, useDrawerBranchRow } from '../branch-viewport';

jest.mock('@legendapp/list/reanimated', () => ({
  AnimatedLegendList: ({
    ListHeaderComponent,
    refScrollView,
    ...props
  }: {
    ListHeaderComponent: ReactNode;
    refScrollView: Ref<unknown>;
  }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('ScrollHost', { ...props, ref: refScrollView }, ListHeaderComponent);
  },
}));

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { ScrollView: 'ScrollHost' },
    useAnimatedReaction: jest.fn(),
    useAnimatedScrollHandler: (handler: unknown) => handler,
    useDerivedValue: (get: () => unknown) => ({ get }),
    useSharedValue: <T,>(initial: T) => {
      const [value] = useState(() => {
        let current = initial;
        return {
          get: () => current,
          set: (next: T) => {
            current = next;
          },
        };
      });
      return value;
    },
  };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));

function Row({ depth }: { depth?: number }) {
  const { ref } = useDrawerBranchRow(depth);
  return createElement('BranchRowHost', {
    ref,
    testID: depth === undefined ? 'flat' : `depth-${depth}`,
  });
}

function Harness({ expanded, virtual }: { expanded: boolean; virtual: boolean }) {
  return (
    <DrawerBranchScrollView
      topInset={0}
      onEndReached={() => {}}
      list={virtual ? { data: [], renderItem: () => null } : undefined}
    >
      <Row />
      <Row depth={0} />
      {expanded ? <Row depth={1} /> : null}
    </DrawerBranchScrollView>
  );
}

describe('sidebar branch measurement', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => jest.useFakeTimers());

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.useRealTimers();
  });

  it.each([false, true])(
    'measures only positioned rows while a branch is expanded (virtual=%s)',
    (virtual) => {
      const measure = jest.fn();
      const content = {};
      const getInnerViewRef = jest.fn(() => content);
      const createWithNodeMock = create as (
        element: ReactElement,
        options: { createNodeMock: (element: ReactElement<{ testID?: string }>) => unknown },
      ) => ReactTestRenderer;
      act(() => {
        renderer = createWithNodeMock(<Harness expanded={false} virtual={virtual} />, {
          createNodeMock(element) {
            if (element.type === 'ScrollHost') return { getInnerViewRef };
            const { testID } = element.props;
            return {
              measureLayout: (
                relativeTo: unknown,
                onSuccess: (x: number, y: number, width: number, height: number) => void,
              ) => {
                measure(testID, relativeTo);
                onSuccess(0, testID === 'depth-1' ? 44 : 0, 200, 44);
              },
            };
          },
        });
      });
      expect(jest.getTimerCount()).toBe(0);

      act(() => renderer!.update(<Harness expanded virtual={virtual} />));
      expect(jest.getTimerCount()).toBe(1);
      act(() => jest.advanceTimersByTime(32));
      expect(getInnerViewRef).toHaveBeenCalledTimes(1);
      expect(measure.mock.calls).toEqual([
        ['depth-0', content],
        ['depth-1', content],
      ]);

      act(() => renderer!.update(<Harness expanded={false} virtual={virtual} />));
      expect(jest.getTimerCount()).toBe(0);
      expect(getInnerViewRef).toHaveBeenCalledTimes(1);
    },
  );

  test('resets scroll interaction ownership when switching scroll hosts or remounting', () => {
    const observed: { current: ReturnType<typeof useScrollInteraction> } = { current: null };
    function InteractionProbe() {
      observed.current = useScrollInteraction();
      return null;
    }
    const renderViewport = (virtual: boolean, sourceKey: string) => (
      <DrawerBranchScrollView
        key={sourceKey}
        topInset={0}
        onEndReached={() => {}}
        list={virtual ? { data: [], renderItem: () => null } : undefined}
      >
        <InteractionProbe />
      </DrawerBranchScrollView>
    );

    act(() => {
      renderer = create(renderViewport(true, 'remote'));
    });

    const remoteScrollHost = renderer!.root.findByType('ScrollHost' as never);
    act(() => {
      remoteScrollHost.props.onMomentumScrollBegin({});
    });
    expect(observed.current?.isActive()).toBe(true);
    expect(observed.current?.isRecognitionBlocked()).toBe(true);

    // Remounting the same list mode for a different drawer source (remote list -> local list) starts clean.
    act(() => {
      renderer!.update(renderViewport(true, 'local'));
    });
    expect(observed.current?.isActive()).toBe(false);
    expect(observed.current?.isRecognitionBlocked()).toBe(false);

    const localListHost = renderer!.root.findByType('ScrollHost' as never);
    act(() => {
      localListHost.props.onMomentumScrollBegin({});
    });
    expect(observed.current?.isActive()).toBe(true);
    expect(observed.current?.isRecognitionBlocked()).toBe(true);

    // Switching from virtual list to ScrollView resets interaction state for the new scroll host.
    act(() => {
      renderer!.update(renderViewport(false, 'local'));
    });
    expect(observed.current?.isActive()).toBe(false);
    expect(observed.current?.isRecognitionBlocked()).toBe(false);

    const fallbackScrollHost = renderer!.root.findByType('ScrollHost' as never);
    act(() => {
      fallbackScrollHost.props.onScrollBeginDrag({});
    });
    expect(observed.current?.isActive()).toBe(true);
    expect(observed.current?.isRecognitionBlocked()).toBe(true);

    // Switching back from ScrollView to virtual list resets drag state cleanly.
    act(() => {
      renderer!.update(renderViewport(true, 'local'));
    });
    expect(observed.current?.isActive()).toBe(false);
    expect(observed.current?.isRecognitionBlocked()).toBe(false);
  });
});
