import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessagePartStreamingContext } from '../components/message-part-streaming-context';
import { MessagePartTextBody } from '../components/message-part-text-body';

let mockReducedMotion = false;
const mockScrollToEnd = jest.fn(() => Promise.resolve());

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock(
  '@cherrystudio/app-icons/icons/circle-alert',
  () => jest.requireActual('react-native').View,
);

// Exercise every row's native text boundary. Viewport mounting and gesture arbitration belong
// to LegendList/native device acceptance, not this renderer substitute.
jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    LegendList: React.forwardRef(function MockLegendList(
      {
        data,
        extraData,
        keyExtractor,
        renderItem,
        ...props
      }: {
        data: string[];
        extraData?: unknown;
        keyExtractor: (item: string, index: number) => string;
        renderItem: (item: LegendListRenderItemProps<string>) => ReactNode;
      },
      ref: React.Ref<{ scrollToEnd: typeof mockScrollToEnd }>,
    ) {
      React.useImperativeHandle(ref, () => ({ scrollToEnd: mockScrollToEnd }));
      return (
        <MockView {...props} testID="text-viewport">
          {data.map((item, index) => (
            <MockView key={keyExtractor(item, index)}>
              {renderItem({ data, extraData, index, item, type: undefined })}
            </MockView>
          ))}
        </MockView>
      );
    }),
  };
});

let renderer: ReactTestRenderer;
beforeEach(() => {
  mockReducedMotion = false;
  mockScrollToEnd.mockClear();
});
afterEach(() => act(() => renderer?.unmount()));

it('keeps short prose selectable at its natural height', () => {
  const value = 'First line\r\n第二行 😀';
  act(() => {
    renderer = create(<MessagePartTextBody value={value} />);
  });

  expect(renderedText()).toEqual([value]);
  expect(renderer.root.findAllByType(Text)[0].props.selectable).toBe(true);
  expect(renderer.root.findAllByProps({ testID: 'text-viewport' })).toHaveLength(0);
});

it('keeps thousands of lines out of a single native text view without losing the tail', () => {
  const value = `${'log entry\n'.repeat(5_000)}last line\n`;
  act(() => {
    renderer = create(<MessagePartTextBody value={value} />);
  });

  const blocks = renderedText();
  expect(blocks.length).toBeGreaterThan(1);
  expect(blocks.join('\n')).toBe(value);
  for (const block of blocks) {
    expect(block.length).toBeLessThanOrEqual(1000);
    expect(block.split('\n').length).toBeLessThanOrEqual(20);
  }
  const viewport = renderer.root
    .findAllByType(View)
    .find((view) => view.props.testID === 'text-viewport');
  const { style, contentContainerStyle } = viewport!.props;
  expect(StyleSheet.flatten(style)).toMatchObject({ height: 192, marginHorizontal: -12 });
  expect(StyleSheet.flatten(contentContainerStyle)?.paddingHorizontal).toBe(12);
});

it('bounds an unbroken result and replaces it with the current short value', () => {
  const value = `${'x'.repeat(999)}😀${'字'.repeat(5_000)}tail`;
  act(() => {
    renderer = create(<MessagePartTextBody value={value} />);
  });
  const blocks = renderedText();
  expect(blocks.every((block) => block.length <= 1000)).toBe(true);
  expect(blocks.join('')).toBe(value);

  act(() => renderer.update(<MessagePartTextBody value="Updated result" />));
  expect(renderedText()).toEqual(['Updated result']);
  expect(renderer.root.findAllByProps({ testID: 'text-viewport' })).toHaveLength(0);
});

it('keeps even a short preview in a non-selectable viewport and restores ordinary reading', () => {
  const value = 'Thinking line';
  act(() => {
    renderer = create(<MessagePartTextBody value={value} variant="preview" />);
  });
  expect(renderer.root.findAllByProps({ testID: 'text-viewport' }).length).toBeGreaterThan(0);
  expect(renderer.root.findAllByType(Text).every((text) => text.props.selectable === false)).toBe(
    true,
  );
  act(() => renderer.update(<MessagePartTextBody value={value} />));
  expect(renderer.root.findAllByProps({ testID: 'text-viewport' })).toHaveLength(0);
  expect(renderer.root.findAllByType(Text).every((text) => text.props.selectable === true)).toBe(
    true,
  );
});

it('disables selection on every block of a long preview', () => {
  act(() => {
    renderer = create(
      <MessagePartTextBody value={'Thinking line\n'.repeat(100)} variant="preview" />,
    );
  });
  const text = renderer.root.findAllByType(Text);
  expect(text.length).toBeGreaterThan(1);
  expect(text.every((block) => block.props.selectable === false)).toBe(true);
});

it('auto-scrolls streaming thinking preview as content grows and yields to manual scroll-up', () => {
  act(() => {
    renderer = create(
      <MessagePartStreamingContext value={true}>
        <MessagePartTextBody value="First thinking step" variant="preview" />
      </MessagePartStreamingContext>,
    );
  });

  const viewport = () =>
    renderer.root.findAllByType(View).find((view) => view.props.testID === 'text-viewport')!;

  expect(viewport().props.initialScrollAtEnd).toBe(true);
  expect(viewport().props.maintainScrollAtEnd).toMatchObject({ animated: true });

  act(() => viewport().props.onContentSizeChange(320, 260));
  expect(mockScrollToEnd).toHaveBeenCalledTimes(1);
  expect(mockScrollToEnd).toHaveBeenLastCalledWith({ animated: true });

  // User scrolls up away from the bottom: auto-scroll must pause.
  act(() => {
    viewport().props.onScrollBeginDrag();
    viewport().props.onScroll({
      nativeEvent: {
        contentOffset: { x: 0, y: 20 },
        contentSize: { height: 400, width: 320 },
        layoutMeasurement: { height: 192, width: 320 },
      },
    });
    viewport().props.onScrollEndDrag();
  });
  act(() => viewport().props.onContentSizeChange(320, 480));
  expect(mockScrollToEnd).toHaveBeenCalledTimes(1);

  // User scrolls back near the bottom: auto-scroll resumes.
  act(() => {
    viewport().props.onScrollBeginDrag();
    viewport().props.onScroll({
      nativeEvent: {
        contentOffset: { x: 0, y: 280 },
        contentSize: { height: 480, width: 320 },
        layoutMeasurement: { height: 192, width: 320 },
      },
    });
    viewport().props.onScrollEndDrag();
  });
  act(() => viewport().props.onContentSizeChange(320, 560));
  expect(mockScrollToEnd).toHaveBeenCalledTimes(2);
});

it('disables auto-scroll once a thinking preview has settled and respects reduced motion', () => {
  mockReducedMotion = true;
  act(() => {
    renderer = create(
      <MessagePartStreamingContext value={true}>
        <MessagePartTextBody value="Streaming line" variant="preview" />
      </MessagePartStreamingContext>,
    );
  });

  const viewport = () =>
    renderer.root.findAllByType(View).find((view) => view.props.testID === 'text-viewport')!;

  expect(viewport().props.maintainScrollAtEnd).toMatchObject({ animated: false });
  act(() => viewport().props.onContentSizeChange(320, 300));
  expect(mockScrollToEnd).toHaveBeenLastCalledWith({ animated: false });

  mockScrollToEnd.mockClear();
  act(() => {
    renderer.update(
      <MessagePartStreamingContext value={false}>
        <MessagePartTextBody value="Final thought" variant="preview" />
      </MessagePartStreamingContext>,
    );
  });

  expect(viewport().props.maintainScrollAtEnd).toBe(false);
  act(() => viewport().props.onContentSizeChange(320, 360));
  expect(mockScrollToEnd).not.toHaveBeenCalled();
});

it('does not auto-scroll a standalone preview outside a running streaming context', () => {
  act(() => {
    renderer = create(<MessagePartTextBody value="Static preview" variant="preview" />);
  });

  const viewport = renderer.root
    .findAllByType(View)
    .find((view) => view.props.testID === 'text-viewport')!;
  expect(viewport.props.initialScrollAtEnd).toBe(false);
  expect(viewport.props.maintainScrollAtEnd).toBe(false);
  act(() => viewport.props.onContentSizeChange(320, 300));
  expect(mockScrollToEnd).not.toHaveBeenCalled();
});

it('unpins auto-scroll when an upward flick continues during momentum scroll', () => {
  act(() => {
    renderer = create(
      <MessagePartStreamingContext value={true}>
        <MessagePartTextBody value="Streaming line" variant="preview" />
      </MessagePartStreamingContext>,
    );
  });

  const viewport = () =>
    renderer.root.findAllByType(View).find((view) => view.props.testID === 'text-viewport')!;

  act(() => viewport().props.onContentSizeChange(320, 300));
  expect(mockScrollToEnd).toHaveBeenCalledTimes(1);

  // Fast upward flick: finger lifts while still within 24px of bottom, then momentum scrolls away.
  act(() => {
    viewport().props.onScrollBeginDrag();
    viewport().props.onScrollEndDrag();
    viewport().props.onMomentumScrollBegin();
    viewport().props.onScroll({
      nativeEvent: {
        contentOffset: { x: 0, y: 10 },
        contentSize: { height: 400, width: 320 },
        layoutMeasurement: { height: 192, width: 320 },
      },
    });
    viewport().props.onMomentumScrollEnd();
  });

  act(() => viewport().props.onContentSizeChange(320, 480));
  expect(mockScrollToEnd).toHaveBeenCalledTimes(1);
});

function renderedText(): string[] {
  return renderer.root.findAllByType(Text).map((text) => text.props.children);
}
