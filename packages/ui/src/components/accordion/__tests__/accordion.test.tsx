import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Accordion } from '..';

const mockSelectionHaptic = jest.fn();

jest.mock('@ui/motion-preferences', () => ({
  useLiveReducedMotion: () => false,
}));

jest.mock('@ui/haptics', () => ({
  haptics: {
    selection: () => mockSelectionHaptic(),
  },
}));

jest.mock('@ui/components/button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => false,
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef(null) as {
      current: { get: () => number; set: (next: number) => void; value: number } | null;
    };
    ref.current ??= {
      get() {
        return this.value;
      },
      set(next: number) {
        this.value = next;
      },
      value: initialValue,
    };
    return ref.current;
  };

  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

jest.mock('@ui/components/disclosure/disclosure-chevron', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    DisclosureChevron: ({ expanded }: { expanded: boolean }) =>
      React.createElement(NativeView, { expanded, testID: 'accordion-chevron' }),
  };
});

jest.mock('@ui/components/disclosure/disclosure-content', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    DisclosureContent: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
      children ? React.createElement(NativeView, { testID }, children) : null,
  };
});

describe('Accordion', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('supports single-expand tiles and toggles expanded state cleanly', () => {
    act(() => {
      renderer = create(
        <Accordion defaultValue="first" type="single" variant="tiles">
          <Accordion.Item testID="item-1" value="first">
            <Accordion.Trigger subtitle="Details" testID="trigger-1">
              First section
            </Accordion.Trigger>
            <Accordion.Content testID="content-1">
              <Text>First body</Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item testID="item-2" value="second">
            <Accordion.Trigger testID="trigger-2">Second section</Accordion.Trigger>
            <Accordion.Content testID="content-2">
              <Text>Second body</Text>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>,
      );
    });

    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'content-1'),
    ).toHaveLength(1);
    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'content-2'),
    ).toHaveLength(0);

    const trigger2 = renderer!.root.find(
      (node) =>
        node.type !== Accordion.Trigger &&
        node.props.testID === 'trigger-2' &&
        typeof node.props.onPress === 'function',
    );
    act(() => {
      trigger2.props.onPress();
    });

    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'content-1'),
    ).toHaveLength(0);
    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'content-2'),
    ).toHaveLength(1);
  });

  it('supports multiple-expand pills variant and disabled items', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <Accordion onValueChange={onValueChange} type="multiple" value={['a']} variant="pills">
          <Accordion.Item value="a">
            <Accordion.Trigger testID="trigger-a">Alpha</Accordion.Trigger>
            <Accordion.Content testID="content-a">
              <Text>Body A</Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item disabled value="b">
            <Accordion.Trigger testID="trigger-b">Beta</Accordion.Trigger>
            <Accordion.Content testID="content-b">
              <Text>Body B</Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item value="c">
            <Accordion.Trigger testID="trigger-c">Gamma</Accordion.Trigger>
            <Accordion.Content testID="content-c">
              <Text>Body C</Text>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>,
      );
    });

    const triggerB = renderer!.root.find(
      (node) =>
        node.type !== Accordion.Trigger &&
        node.props.testID === 'trigger-b' &&
        node.props.accessibilityRole === 'button',
    );
    expect(triggerB.props.disabled).toBe(true);

    const triggerC = renderer!.root.find(
      (node) =>
        node.type !== Accordion.Trigger &&
        node.props.testID === 'trigger-c' &&
        node.props.accessibilityRole === 'button',
    );
    act(() => {
      triggerC.props.onPress();
    });

    expect(onValueChange).toHaveBeenCalledWith(['a', 'c']);
  });

  it('keeps pills child subtree mounted across expand/collapse without haptics on non-collapsible open item', () => {
    const { useState } = jest.requireActual<typeof import('react')>('react');
    let mountCount = 0;

    function StatefulLabel() {
      const [id] = useState(() => ++mountCount);
      return <Text testID="stateful-label">{`mount:${id}`}</Text>;
    }

    act(() => {
      renderer = create(
        <Accordion collapsible={false} defaultValue="a" type="single" variant="pills">
          <Accordion.Item testID="item-a" value="a">
            <Accordion.Trigger testID="trigger-a">
              <StatefulLabel />
            </Accordion.Trigger>
            <Accordion.Content testID="content-a">
              <Text>Body A</Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item testID="item-b" value="b">
            <Accordion.Trigger testID="trigger-b">Beta</Accordion.Trigger>
            <Accordion.Content testID="content-b">
              <Text>Body B</Text>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>,
      );
    });

    const triggerA = () =>
      renderer!.root.find(
        (node) =>
          node.type !== Accordion.Trigger &&
          node.props.testID === 'trigger-a' &&
          typeof node.props.onPress === 'function',
      );
    const triggerB = () =>
      renderer!.root.find(
        (node) =>
          node.type !== Accordion.Trigger &&
          node.props.testID === 'trigger-b' &&
          typeof node.props.onPress === 'function',
      );

    // Tapping open item with collapsible={false} is a no-op with zero haptic.
    act(() => {
      triggerA().props.onPress();
    });
    expect(mockSelectionHaptic).not.toHaveBeenCalled();

    // Switching to item B collapses item A while preserving trigger mount identity and card styling without chrome surfaces.
    act(() => {
      triggerB().props.onPress();
    });
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findByProps({ testID: 'stateful-label' }).props.children).toBe('mount:1');
    expect(mountCount).toBe(1);
    const itemA = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'item-a',
    );
    expect(itemA.findAll((node) => node.props.tone === 'chrome')).toHaveLength(0);
    expect(itemA.props.className).toContain('bg-card');
    expect(itemA.props.className).toContain('rounded-2xl');
    expect(itemA.props.className).toContain('shadow-xs');
    expect(itemA.props.className).not.toContain('overflow-hidden');
    expect(
      itemA.findAll(
        (node) =>
          node.type === View &&
          node !== itemA &&
          typeof node.props.className === 'string' &&
          node.props.className.includes('overflow-hidden'),
      ),
    ).toHaveLength(1);

    const collapsedHighlight = triggerA().props.children({ pressed: true });
    expect(triggerA().props.className).toContain('p-1.5');
    expect(collapsedHighlight.props.className).toContain('rounded-lg');
    expect(collapsedHighlight.props.className).toContain('border-continuous');
    expect(collapsedHighlight.props.className).toContain('bg-secondary/60');

    const expandedHighlight = triggerB().props.children({ pressed: true });
    expect(expandedHighlight.props.className).toContain('rounded-xl');
    expect(expandedHighlight.props.className).toContain('border-continuous');
    expect(expandedHighlight.props.className).toContain('bg-secondary/60');
  });
});
