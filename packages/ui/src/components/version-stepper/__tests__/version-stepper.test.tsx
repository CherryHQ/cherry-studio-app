import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VersionStepper } from '../version-stepper';

const mockSelectionHaptic = jest.fn();

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: () => mockSelectionHaptic(),
  },
}));

jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => {
  const { createElement } = jest.requireActual('react');
  return function MockChevronLeftIcon(props: object) {
    return createElement('ChevronLeftIcon', props);
  };
});

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const { createElement } = jest.requireActual('react');
  return function MockChevronRightIcon(props: object) {
    return createElement('ChevronRightIcon', props);
  };
});

jest.mock('../../tactile-pressable', () => {
  const { createElement } = jest.requireActual('react');
  return {
    TactilePressable: ({
      children,
      ...props
    }: {
      children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    }) =>
      createElement(
        'TactilePressable',
        props,
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

describe('VersionStepper', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test.each([0, 1, -2, Number.NaN])('renders nothing when total=%s (Rest = Silent)', (total) => {
    act(() => {
      renderer = create(
        <VersionStepper
          current={1}
          nextLabel="Next version"
          onNext={jest.fn()}
          onPrevious={jest.fn()}
          pageLabel="Version 1 of 1"
          previousLabel="Previous version"
          testID="version"
          total={total}
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
  });

  test('renders restrained monochrome stepper with 32dp hit targets and mono counter', () => {
    const onPrevious = jest.fn();
    const onNext = jest.fn();
    act(() => {
      renderer = create(
        <VersionStepper
          current={2}
          nextLabel="Next version"
          onNext={onNext}
          onPrevious={onPrevious}
          pageLabel="Version 2 of 3"
          previousLabel="Previous version"
          testID="assistant-version"
          total={3}
        />,
      );
    });

    const nav = renderer!.root.findByProps({ testID: 'assistant-version-navigation' });
    expect(nav).toBeTruthy();

    const count = renderer!.root.findByProps({ testID: 'assistant-version-count' });
    expect(count.type).toBe(Text);
    expect(count.props.children).toBe('2/3');
    expect(count.props.className).toContain('font-mono');
    expect(count.props.className).toContain('text-xs');
    expect(count.props.className).toContain('text-muted-foreground');
    expect(count.props.accessibilityLabel).toBe('Version 2 of 3');
    expect(count.props.accessibilityLiveRegion).toBe('polite');

    const prev = renderer!.root.findByProps({ testID: 'assistant-version-previous' });
    const next = renderer!.root.findByProps({ testID: 'assistant-version-next' });
    expect(prev.props.disabled).toBe(false);
    expect(next.props.disabled).toBe(false);
    expect(prev.props.hitSlop).toBe(6);
    expect(next.props.hitSlop).toBe(6);
    expect(prev.findByType(View).props.className).toContain('size-8');
    expect(next.findByType(View).props.className).toContain('size-8');

    act(() => prev.props.onPress());
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    expect(onPrevious).toHaveBeenCalledTimes(1);

    act(() => next.props.onPress());
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(2);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  test('disables boundary arrows and suppresses haptics at edges or when disabled', () => {
    const onPrevious = jest.fn();
    const onNext = jest.fn();
    act(() => {
      renderer = create(
        <VersionStepper
          current={1}
          nextLabel="Next version"
          onNext={onNext}
          onPrevious={onPrevious}
          pageLabel="Version 1 of 3"
          previousLabel="Previous version"
          testID="question-version"
          total={3}
        />,
      );
    });

    const prev = renderer!.root.findByProps({ testID: 'question-version-previous' });
    const next = renderer!.root.findByProps({ testID: 'question-version-next' });
    expect(prev.props.disabled).toBe(true);
    expect(next.props.disabled).toBe(false);

    act(() => prev.props.onPress());
    expect(mockSelectionHaptic).not.toHaveBeenCalled();
    expect(onPrevious).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        <VersionStepper
          current={3}
          nextLabel="Next version"
          onNext={onNext}
          onPrevious={onPrevious}
          pageLabel="Version 3 of 3"
          previousLabel="Previous version"
          testID="question-version"
          total={3}
        />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'question-version-previous' }).props.disabled).toBe(
      false,
    );
    expect(renderer!.root.findByProps({ testID: 'question-version-next' }).props.disabled).toBe(
      true,
    );

    act(() => {
      renderer!.update(
        <VersionStepper
          current={2}
          disabled
          nextLabel="Next version"
          onNext={onNext}
          onPrevious={onPrevious}
          pageLabel="Version 2 of 3"
          previousLabel="Previous version"
          testID="question-version"
          total={3}
        />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'question-version-previous' }).props.disabled).toBe(
      true,
    );
    expect(renderer!.root.findByProps({ testID: 'question-version-next' }).props.disabled).toBe(
      true,
    );
  });

  test('clamps out-of-range current indices and honors locale-formatted countLabel', () => {
    act(() => {
      renderer = create(
        <VersionStepper
          countLabel="٢/٣"
          current={99}
          nextLabel="Next"
          onNext={jest.fn()}
          onPrevious={jest.fn()}
          pageLabel="Version 3 of 3"
          previousLabel="Previous"
          testID="version"
          total={3}
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'version-count' }).props.children).toBe('٢/٣');
    expect(renderer!.root.findByProps({ testID: 'version-next' }).props.disabled).toBe(true);
    expect(renderer!.root.findByProps({ testID: 'version-previous' }).props.disabled).toBe(false);
  });
});
