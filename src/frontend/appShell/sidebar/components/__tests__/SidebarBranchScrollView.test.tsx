import { createElement, type ReactElement, type ReactNode, type Ref } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarBranchScrollView, useSidebarBranchRow } from '../SidebarBranchScrollView';

jest.mock('@legendapp/list/reanimated', () => ({
  AnimatedLegendList: ({
    ListHeaderComponent,
    refScrollView,
  }: {
    ListHeaderComponent: ReactNode;
    refScrollView: Ref<unknown>;
  }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('ScrollHost', { ref: refScrollView }, ListHeaderComponent);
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
  const { ref } = useSidebarBranchRow(depth);
  return createElement('BranchRowHost', {
    ref,
    testID: depth === undefined ? 'flat' : `depth-${depth}`,
  });
}

function Harness({ expanded, virtual }: { expanded: boolean; virtual: boolean }) {
  return (
    <SidebarBranchScrollView
      topInset={0}
      onEndReached={() => {}}
      list={virtual ? { data: [], renderItem: () => null } : undefined}
    >
      <Row />
      <Row depth={0} />
      {expanded ? <Row depth={1} /> : null}
    </SidebarBranchScrollView>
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
});
