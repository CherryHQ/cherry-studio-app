import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { LockedAppearanceProvider, LockedGroup } from '@ui/components/locked';
import { haptics } from '@ui/haptics';
import { Text, View } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Section, type SectionItemPressProps } from '..';

jest.mock('@ui/haptics', () => ({
  haptics: { selection: jest.fn() },
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return function MockCheckIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'section-radio-check' });
  };
});
jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return function MockChevronDownIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'section-select-chevron' });
  };
});
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return function MockChevronRightIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'section-chevron' });
  };
});

jest.mock('@cherrystudio/app-icons/icons/lock', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return function MockLockIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'locked-mark-icon' });
  };
});
jest.mock('@ui/components/info-popover', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    InfoPopover: ({ children, ...props }: { children: React.ReactNode }) =>
      React.createElement(View, { ...props, mockComponent: 'info-popover' }, children),
  };
});

jest.mock('@ui/components/switch/switch-control', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    SwitchControl: (props: object) =>
      React.createElement(MockView, { ...props, mockComponent: 'switch-control' }),
  };
});

describe('Section', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function render(node: React.ReactElement) {
    act(() => {
      renderer = create(node);
    });

    return renderer!;
  }

  test('announces identity details once and follows adjacent presses', () => {
    const tree = render(
      <Section>
        <Section.IdentityItem
          label="Remote"
          description="Connected"
          onPress={jest.fn()}
          testID="remote"
        />
        <Section.IdentityItem label="Local" onPress={jest.fn()} />
      </Section>,
    );

    const row = tree.root.find((node) => node.props.testID === 'remote' && node.props.onPressIn);
    const separator = () => tree.root.findByProps({ testID: 'section-separator' });
    expect(row.props.accessibilityLabel).toBe('Remote, Connected');
    act(() => row.props.onPressIn());
    expect(separator().props.className).toContain('opacity-0');
    act(() => row.props.onPressOut());
    expect(separator().props.className).not.toContain('opacity-0');
  });

  test('renders grouped rows with a title, footer, and inset separators', () => {
    const tree = render(
      <Section footer="Changes apply immediately." title="General">
        <Section.Item label="Appearance" />
        <Section.Item label="Language" />
        <Section.Item label="Storage" />
      </Section>,
    );

    expect(
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-separator'),
    ).toHaveLength(2);
    expect(tree.root.findAllByType(Text).map((node) => node.props.children)).toEqual(
      expect.arrayContaining([
        'General',
        'Appearance',
        'Language',
        'Storage',
        'Changes apply immediately.',
      ]),
    );
    expect(
      tree.root.findAll(
        (node) =>
          typeof node.props.className === 'string' && node.props.className.includes('bg-card'),
      ).length,
    ).toBeGreaterThan(0);
    expect(
      tree.root.findAll(
        (node) =>
          typeof node.props.className === 'string' &&
          node.props.className.includes('min-h-10 flex-row items-center gap-3 px-4 py-3'),
      ).length,
    ).toBeGreaterThan(0);
    expect(tree.root.findByProps({ children: 'General' }).props.className).toContain(
      'text-foreground',
    );
    expect(
      tree.root.findByProps({ children: 'Changes apply immediately.' }).props.className,
    ).toContain('mt-2');
  });

  test('treats a marked wrapper as its own row and passes it the press state', () => {
    const received: SectionItemPressProps['onPressedChange'][] = [];
    const Wrapper = Object.assign(
      function Wrapper(props: { label: string } & SectionItemPressProps) {
        received.push(props.onPressedChange);
        return <Section.Item label={props.label} onPressedChange={props.onPressedChange} />;
      },
      { sectionItem: true as const },
    );
    const Unmarked = ({ label }: { label: string }) => <Section.Item label={label} />;

    render(
      <Section>
        <Section.Item label="First" />
        <Wrapper label="Wrapped" />
        <Unmarked label="Plain" />
      </Section>,
    );

    expect(received.at(-1)).toEqual(expect.any(Function));
  });

  test.each([
    { leading: <View />, expectedInset: 'ml-11 mr-3', unexpectedInset: 'mx-3' },
    { leading: undefined, expectedInset: 'mx-3', unexpectedInset: 'ml-11' },
  ])(
    'uses $expectedInset separators for a marked wrapper',
    ({ leading, expectedInset, unexpectedInset }) => {
      const Wrapper = Object.assign(
        function Wrapper({ children }: { children: React.ReactNode }) {
          return <>{children}</>;
        },
        { sectionItem: true as const },
      );
      const tree = render(
        <Section>
          <Wrapper>
            <Section.Item label="Wrapped" leading={leading} />
          </Wrapper>
          <Section.Item label="Plain" />
        </Section>,
      );
      const separator = tree.root.find(
        (node) => node.type === View && node.props.testID === 'section-separator',
      );

      expect(separator.props.className).toContain(expectedInset);
      expect(separator.props.className).not.toContain(unexpectedInset);
    },
  );

  test('renders plain rows without a grouped surface or separators', () => {
    const tree = render(
      <Section footer="Choose one option." variant="plain">
        <Section.RadioItem label="Automatic" onPress={jest.fn()} selected />
        <Section.RadioItem label="Manual" onPress={jest.fn()} selected={false} />
      </Section>,
    );

    expect(
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-separator'),
    ).toHaveLength(0);
    expect(
      tree.root.find(
        (node) =>
          node.type === View &&
          typeof node.props.className === 'string' &&
          node.props.className.includes('bg-transparent'),
      ).props.className,
    ).not.toContain('bg-card');
    expect(tree.root.findByProps({ children: 'Choose one option.' }).props.className).toContain(
      'px-4',
    );
  });

  // A trailing value is usually a variable-length string, so the slot that holds
  // it is the side that gives: it shrinks, and past a share of the row it stops
  // growing so the label keeps a column to itself. Callers used to cap it one by
  // one, and the ones that forgot rendered their label a character per line.
  test('caps trailing content and lets it shrink rather than squeeze the label', () => {
    const tree = render(
      <Section>
        <Section.Item
          label="Model"
          trailing={<Text testID="row-value">a-very-long-model-id</Text>}
        />
      </Section>,
    );

    const slots = tree.root.findAll(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('items-center justify-center') &&
        node.findAllByProps({ testID: 'row-value' }).length > 0,
    );

    expect(slots).toHaveLength(1);
    expect(slots[0].props.className).toContain('min-w-0');
    expect(slots[0].props.className).toContain('max-w-[62%]');
    expect(slots[0].props.className).toContain('shrink');
    expect(slots[0].props.className).not.toContain('shrink-0');
  });

  test('renders a standalone header with optional trailing content', () => {
    const tree = render(
      <Section.Header title="Models" testID="section-header">
        <Text testID="header-action">Add all</Text>
      </Section.Header>,
    );

    const header = tree.root.find(
      (node) => node.type === View && node.props.testID === 'section-header',
    );
    const title = tree.root.findByProps({ children: 'Models' });

    expect(header.props.className).toContain('min-h-10 flex-row items-center gap-3');
    expect(header.props.className).not.toContain('px-3');
    expect(title.props.className).toContain('text-base font-semibold text-foreground');
    expect(tree.root.findByProps({ testID: 'header-action' })).toBeDefined();
  });

  test('keeps a nested header outside the grouped card and separator rows', () => {
    const tree = render(
      <Section>
        <Section.Header title="Models" testID="section-header" />
        <Section.Item label="Model A" />
        <Section.Item label="Model B" />
      </Section>,
    );
    const groupedCard = tree.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('bg-card'),
    );

    expect(groupedCard.findAllByProps({ testID: 'section-header' })).toHaveLength(0);
    expect(
      tree.root.find(
        (node) =>
          node.type === View &&
          node.props.className === 'px-3' &&
          node.findAllByProps({ testID: 'section-header' }).length > 0,
      ),
    ).toBeDefined();
    expect(
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-separator'),
    ).toHaveLength(1);
  });

  test('makes the full row pressable without adding a chevron by default', () => {
    const onPress = jest.fn();
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    const tree = render(
      <Section>
        <Section.Item
          label="Models"
          onPress={onPress}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          testID="interactive-row"
        />
        <Section.Item label="Version" testID="static-row" trailing={<Text>1.0</Text>} />
      </Section>,
    );

    const interactiveRow = tree.root.find(
      (node) =>
        node.props.accessibilityRole === 'button' &&
        typeof node.props.className === 'string' &&
        node.props.testID === 'interactive-row',
    );
    const staticRow = tree.root.find(
      (node) =>
        node.props.accessibilityRole === undefined &&
        typeof node.props.className === 'string' &&
        node.props.testID === 'static-row',
    );

    expect(interactiveRow.props.accessibilityLabel).toBe('Models');
    expect(tree.root.findAllByType(ChevronRightIcon)).toHaveLength(0);
    expect(staticRow.props.accessibilityRole).toBeUndefined();
    const separators = () =>
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-separator');
    expect(separators()).toHaveLength(1);
    expect(separators()[0].props.className).not.toContain('opacity-0');

    act(() => interactiveRow.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    act(() => interactiveRow.props.onPressIn());
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(separators()).toHaveLength(1);
    expect(separators()[0].props.className).toContain('opacity-0');
    act(() => interactiveRow.props.onPressOut());
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(separators()).toHaveLength(1);
    expect(separators()[0].props.className).not.toContain('opacity-0');
  });

  test('only an actionable row that requests a chevron gets one beside its value', () => {
    const tree = render(
      <Section>
        <Section.Item
          label="Font size"
          onPress={jest.fn()}
          showChevron
          trailing={<Text>Large</Text>}
        />
        <Section.Item label="Version" showChevron trailing={<Text>1.0</Text>} />
        <Section.IdentityItem label="Device" onPress={jest.fn()} />
      </Section>,
    );
    expect(tree.root.findAllByType(ChevronRightIcon)).toHaveLength(1);
    const chevron = tree.root
      .findByProps({ accessibilityLabel: 'Font size' })
      .findByType(ChevronRightIcon);
    expect(chevron.props.className).toBe('size-4 text-foreground-tertiary');
  });

  test('supports disabled, destructive, description, and custom trailing content', () => {
    const onPress = jest.fn();
    const tree = render(
      <Section>
        <Section.Item
          description="This cannot be undone."
          destructive
          disabled
          label="Delete account"
          onPress={onPress}
          testID="delete-row"
          trailing={<Text testID="custom-trailing">Locked</Text>}
        />
      </Section>,
    );
    const row = tree.root.find(
      (node) =>
        node.props.accessibilityRole === 'button' &&
        typeof node.props.className === 'string' &&
        node.props.testID === 'delete-row',
    );
    const label = tree.root.findByProps({ children: 'Delete account' });

    expect(row.props.disabled).toBe(true);
    expect(row.props.className).toContain('opacity-40');
    expect(label.props.className).toContain('text-destructive');
    expect(tree.root.findByProps({ testID: 'custom-trailing' })).toBeDefined();
    expect(
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-chevron'),
    ).toHaveLength(0);
  });

  test.each([
    { className: 'py-2', density: 'compact' },
    { className: 'py-3', density: 'default' },
    { className: 'py-4', density: 'comfortable' },
  ] as const)('renders $density item density', ({ className, density }) => {
    const tree = render(
      <Section>
        <Section.Item density={density} label="Density" testID="density-row" />
      </Section>,
    );

    const row = tree.root.find(
      (node) => node.props.testID === 'density-row' && typeof node.props.className === 'string',
    );

    expect(row.props.className).toContain(className);
  });

  test('supports non-button accessibility roles and states', () => {
    const tree = render(
      <Section>
        <Section.Item
          accessibilityRole="radio"
          accessibilityState={{ checked: true }}
          label="Always"
          onPress={jest.fn()}
          showChevron={false}
          testID="radio-row"
        />
      </Section>,
    );
    const row = tree.root.find(
      (node) =>
        node.props.testID === 'radio-row' &&
        node.props.accessibilityRole === 'radio' &&
        typeof node.props.className === 'string',
    );

    expect(row.props.accessibilityState).toEqual({ checked: true, disabled: undefined });
  });

  test('composes radio semantics, selection indicator, and grouped-row behavior', () => {
    const onPress = jest.fn();
    const tree = render(
      <Section>
        <Section.RadioItem label="Automatic" onPress={jest.fn()} selected={false} />
        <Section.RadioItem
          disabled
          label="Always"
          leading={<View testID="radio-leading" />}
          onPress={onPress}
          selected
          testID="selected-radio"
        />
      </Section>,
    );
    const row = tree.root.find(
      (node) =>
        node.props.testID === 'selected-radio' &&
        node.props.accessibilityRole === 'radio' &&
        typeof node.props.className === 'string',
    );

    expect(row.props.accessibilityState).toEqual({ checked: true, disabled: true });
    expect(row.props.disabled).toBe(true);
    expect(
      tree.root.findAll(
        (node) => node.type === View && node.props.testID === 'section-radio-check',
      ),
    ).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: 'section-chevron' })).toHaveLength(0);
    expect(tree.root.findByProps({ testID: 'section-separator' }).props.className).toContain(
      'ml-11',
    );
  });

  test('exposes explicit values on editable, read-only and policy-locked rows', () => {
    const tree = render(
      <LockedAppearanceProvider value={{ icon: () => null, reason: 'Managed by Acme' }}>
        <Section>
          <Section.Item
            label="Device"
            accessibilityValue={{ text: 'Laptop' }}
            onPress={jest.fn()}
          />
          <Section.Item label="Progress" accessibilityValue={{ min: 0, now: 8, max: 10 }} />
          <Section.SelectItem
            label="Model"
            value="Short"
            accessibilityValue={{ text: 'Full model name' }}
            locked
            onPress={jest.fn()}
          />
        </Section>
      </LockedAppearanceProvider>,
    );
    const row = (label: string) =>
      tree.root.find(
        (node) => typeof node.type === 'string' && node.props.accessibilityLabel === label,
      ).props;
    expect(row('Device').accessibilityValue).toEqual({ text: 'Laptop' });
    expect(row('Progress')).toMatchObject({
      accessible: true,
      accessibilityValue: { min: 0, now: 8, max: 10 },
    });
    expect(row('Model, Managed by Acme').accessibilityValue).toEqual({ text: 'Full model name' });
  });

  test('composes a current value and down indicator for selection rows', () => {
    const onPress = jest.fn();
    const tree = render(
      <Section>
        <Section.SelectItem
          label="Language"
          leading={<View testID="language-icon" />}
          onPress={onPress}
          testID="language-row"
          value="English"
          valueLeading={<View testID="language-value-icon" />}
        />
      </Section>,
    );
    const row = tree.root.find(
      (node) => node.props.testID === 'language-row' && node.props.accessibilityRole === 'button',
    );
    const value = tree.root.findByProps({ children: 'English' });

    expect(row.props.accessibilityLabel).toBe('Language');
    expect(row.props.accessibilityValue).toEqual({ text: 'English' });
    expect(value.props.className).toContain('text-right text-base text-foreground');
    expect(tree.root.findByProps({ testID: 'language-value-icon' })).toBeDefined();
    const chevron = tree.root.find(
      (node) => node.type === View && node.props.testID === 'section-select-chevron',
    );
    expect(chevron.props.className).toBe('size-4 shrink-0 text-foreground-tertiary');
    expect(tree.root.findAllByProps({ testID: 'section-chevron' })).toHaveLength(0);

    act(() => row.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('makes a switch row the only interaction and accessibility owner', () => {
    const onValueChange = jest.fn();
    const tree = render(
      <Section>
        <Section.SwitchItem
          description="Allow background updates"
          label="Notifications"
          leading={<View testID="switch-leading" />}
          onValueChange={onValueChange}
          testID="switch-row"
          value
        />
        <Section.SwitchItem
          disabled
          label="Disabled setting"
          onValueChange={jest.fn()}
          value={false}
        />
      </Section>,
    );
    const row = tree.root.find(
      (node) =>
        node.props.testID === 'switch-row' &&
        node.props.accessibilityRole === 'switch' &&
        typeof node.props.className === 'string',
    );
    const indicators = tree.root.findAll(
      (node) => node.props.mockComponent === 'switch-control' && typeof node.type === 'string',
    );
    const indicator = indicators[0];
    const disabledRow = tree.root.find(
      (node) =>
        node.props.accessibilityLabel === 'Disabled setting' &&
        node.props.accessibilityRole === 'switch' &&
        typeof node.props.className === 'string',
    );

    expect(row.props.accessibilityLabel).toBe('Notifications');
    expect(row.props.accessibilityState).toEqual({ checked: true, disabled: undefined });
    expect(indicator?.props).toMatchObject({
      accessibilityElementsHidden: true,
      disabled: false,
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
      value: true,
    });
    expect(indicator?.props.onValueChange).toBeUndefined();
    expect(disabledRow.props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(indicators[1]?.props.disabled).toBe(true);
    expect(tree.root.findAllByProps({ testID: 'section-chevron' })).toHaveLength(0);
    expect(tree.root.findByProps({ children: 'Allow background updates' })).toBeDefined();
    const separator = () => tree.root.findByProps({ testID: 'section-separator' });
    expect(separator().props.className).toContain('ml-11');

    act(() => row.props.onPressIn({}));
    expect(separator().props.className).toContain('opacity-0');
    act(() => row.props.onPressOut({}));
    expect(separator().props.className).not.toContain('opacity-0');

    act(() => row.props.onPress());
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(false);
  });

  test('shows a locked switch at full contrast, explaining instead of toggling', () => {
    const onValueChange = jest.fn();
    const tree = render(
      <LockedAppearanceProvider value={{ icon: () => null, reason: 'Managed by Acme' }}>
        <Section>
          <Section.SwitchItem label="Reasoning" locked onValueChange={onValueChange} value />
        </Section>
      </LockedAppearanceProvider>,
    );
    const host = (match: (node: ReactTestInstance) => boolean) =>
      tree.root.findAll((node) => typeof node.type === 'string' && match(node));

    expect(host((node) => node.props.mockComponent === 'info-popover')[0]?.props).toMatchObject({
      accessibilityLabel: 'Reasoning, Managed by Acme',
      text: 'Managed by Acme',
    });
    expect(host((node) => node.props.mockComponent === 'switch-control')).toHaveLength(0);
    expect(host((node) => String(node.props.className ?? '').includes('opacity-40'))).toHaveLength(
      0,
    );
    expect(host((node) => typeof node.props.onPress === 'function')).toHaveLength(0);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  test('marks a locked row on its own in place of its chevron', () => {
    const tree = render(
      <Section>
        <Section.Item label="Import" locked onPress={jest.fn()} showChevron />
      </Section>,
    );
    const host = (match: (node: ReactTestInstance) => boolean) =>
      tree.root.findAll((node) => typeof node.type === 'string' && match(node));

    expect(host((node) => node.props.testID === 'section-locked-mark')).toHaveLength(1);
    expect(host((node) => node.props.testID === 'section-chevron')).toHaveLength(0);
  });

  test('locks the editing rows of a locked group and flattens its sections', () => {
    const onEdit = jest.fn();
    const onCopy = jest.fn();
    const tree = render(
      <LockedGroup>
        <Section footer="Footer" title="Address">
          <Section.Item label="Base URL" onPress={onEdit} trailing="api.example" />
          <Section.Item label="Protocol" trailing="OpenAI" />
          <Section.Item label="Model ID" locked={false} onPress={onCopy} showChevron={false} />
          <Section.SelectItem label="Model" onPress={onEdit} value="GPT" />
        </Section>
      </LockedGroup>,
    );
    const host = (match: (node: ReactTestInstance) => boolean) =>
      tree.root.findAll((node) => typeof node.type === 'string' && match(node));

    expect(
      host((node) => node.props.accessibilityLabel === 'Model')[0]?.props.accessibilityValue,
    ).toEqual({ text: 'GPT' });
    // Only the group header carries the mark; its rows just lose their edit affordances.
    expect(host((node) => node.props.testID === 'locked-mark-icon')).toHaveLength(1);
    expect(host((node) => node.props.testID === 'section-locked-mark')).toHaveLength(0);
    expect(host((node) => node.props.testID === 'section-chevron')).toHaveLength(0);
    expect(host((node) => node.props.testID === 'section-select-chevron')).toHaveLength(0);
    const pressables = tree.root.findAll((node) => typeof node.props.className === 'string');
    expect(pressables.filter((node) => node.props.onPress === onCopy)).toHaveLength(1);
    expect(pressables.filter((node) => node.props.onPress === onEdit)).toHaveLength(0);
    expect(host((node) => node.props.children === 'Footer')).toHaveLength(0);
    expect(
      host((node) => String(node.props.className ?? '').includes('rounded-2xl bg-card')),
    ).toHaveLength(0);
  });

  test('supports custom row content while preserving item layout', () => {
    const tree = render(
      <Section>
        <Section.Item testID="custom-row">
          <View testID="custom-content" />
        </Section.Item>
      </Section>,
    );
    const row = tree.root.find(
      (node) =>
        node.props.testID === 'custom-row' &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('px-4 py-3'),
    );
    const contentContainer = tree.root.find(
      (node) =>
        typeof node.props.className === 'string' &&
        node.props.className.includes('min-w-0 flex-1') &&
        node.findAllByProps({ testID: 'custom-content' }).length > 0,
    );

    expect(row).toBeDefined();
    expect(contentContainer).toBeDefined();
  });

  test('omits separators inside grouped section when separators={false}', () => {
    const tree = render(
      <Section separators={false}>
        <Section.Item label="First" />
        <Section.Item label="Second" />
      </Section>,
    );

    expect(
      tree.root.findAll((node) => node.type === View && node.props.testID === 'section-separator'),
    ).toHaveLength(0);
    expect(
      tree.root.findAll(
        (node) =>
          typeof node.props.className === 'string' && node.props.className.includes('bg-card'),
      ).length,
    ).toBeGreaterThan(0);
  });

  test('renders concentric rounded press surfaces in grouped and plain sections without square fills', () => {
    const groupedTree = render(
      <Section>
        <Section.Item label="Theme" onPress={jest.fn()} testID="grouped-row" />
      </Section>,
    );
    const groupedPressable = groupedTree.root.find(
      (node) => node.props.testID === 'grouped-row' && typeof node.props.children === 'function',
    );
    expect(groupedPressable.props.className).toContain('px-1.5 py-0.5');
    expect(groupedPressable.props.children({ pressed: false }).props.collapsable).toBe(false);
    const groupedPressed = groupedPressable.props.children({ pressed: true });
    expect(groupedPressed.props.collapsable).toBe(false);
    expect(groupedPressed.props.className).toContain('min-h-9');
    expect(groupedPressed.props.className).toContain('rounded-lg');
    expect(groupedPressed.props.className).toContain('border-continuous');
    expect(groupedPressed.props.className).toContain('bg-secondary');

    const plainTree = render(
      <Section variant="plain">
        <Section.RadioItem label="Auto" onPress={jest.fn()} selected testID="plain-row" />
      </Section>,
    );
    const plainPressable = plainTree.root.find(
      (node) => node.props.testID === 'plain-row' && typeof node.props.children === 'function',
    );
    expect(plainPressable.props.className).toContain('px-2 py-0.5');
    const plainPressed = plainPressable.props.children({ pressed: true });
    expect(plainPressed.props.className).toContain('rounded-xl');
    expect(plainPressed.props.className).toContain('border-continuous');
    expect(plainPressed.props.className).toContain('bg-secondary');

    const standaloneTree = render(
      <Section.Item label="Folder" onPress={jest.fn()} testID="standalone-row" />,
    );
    const standalonePressable = standaloneTree.root.find(
      (node) => node.props.testID === 'standalone-row' && typeof node.props.children === 'function',
    );
    expect(standalonePressable.props.className).toContain('px-2 py-0.5');
    const standalonePressed = standalonePressable.props.children({ pressed: true });
    expect(standalonePressed.props.className).toContain('rounded-xl');
    expect(standalonePressed.props.className).toContain('border-continuous');

    const sliceTree = render(
      <Section.Slice first last>
        <Section.Item label="Provider" onPress={jest.fn()} testID="slice-row" />
      </Section.Slice>,
    );
    const slicePressable = sliceTree.root.find(
      (node) => node.props.testID === 'slice-row' && typeof node.props.children === 'function',
    );
    expect(slicePressable.props.className).toContain('px-1.5 py-0.5');
    const slicePressed = slicePressable.props.children({ pressed: true });
    expect(slicePressed.props.className).toContain('rounded-lg');
    expect(slicePressed.props.className).toContain('border-continuous');

    const overlayTree = render(
      <Section.Slice first last overlay>
        <Section.Item label="Provider" onPress={jest.fn()} testID="overlay-row" />
      </Section.Slice>,
    );
    const overlayWrapper = overlayTree.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('pt-1'),
    );
    expect(overlayWrapper.props.className).toContain('pb-1');
    expect(overlayWrapper.props.className).not.toContain('bg-card');
    expect(overlayWrapper.props.className).not.toContain('rounded-t-2xl');
    const overlayPressable = overlayTree.root.find(
      (node) => node.props.testID === 'overlay-row' && typeof node.props.children === 'function',
    );
    expect(overlayPressable.props.className).toContain('px-1.5 py-0.5');
  });

  test('triggers selection haptics once when toggling Section.SwitchItem', () => {
    jest.mocked(haptics.selection).mockClear();
    const onValueChange = jest.fn();
    const tree = render(
      <Section>
        <Section.SwitchItem
          label="Haptic feedback"
          onValueChange={onValueChange}
          testID="haptics-switch-row"
          value={false}
        />
      </Section>,
    );

    const row = tree.root.find(
      (node) =>
        node.props.testID === 'haptics-switch-row' && typeof node.props.onPress === 'function',
    );
    act(() => row.props.onPress());
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });
});
