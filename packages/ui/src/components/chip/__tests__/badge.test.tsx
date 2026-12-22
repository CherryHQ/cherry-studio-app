import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Badge } from '../badge';

function MockIcon({ className }: { className?: string }) {
  return <View className={className} testID="badge-icon" />;
}

describe('Badge', () => {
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

  test('renders inline neutral, positive, and warning badges with rounded-md continuous geometry', () => {
    const neutral = render(<Badge label="Local" testID="neutral-badge" />);
    const neutralView = neutral.root.find(
      (node) => node.type === View && node.props.testID === 'neutral-badge',
    );
    expect(neutralView.props.accessibilityElementsHidden).toBe(true);
    expect(neutralView.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(neutralView.props.className).toContain('rounded-md border-continuous bg-secondary');
    expect(neutralView.props.className).toContain('shrink-0');

    const truncated = render(<Badge label="Very long local badge" testID="trunc-badge" truncate />);
    const truncView = truncated.root.find(
      (node) => node.type === View && node.props.testID === 'trunc-badge',
    );
    expect(truncView.props.className).toContain('shrink');
    expect(truncView.props.className).not.toContain('shrink-0');

    const positive = render(
      <Badge accessible label="Connected" testID="pos-badge" tone="positive" />,
    );
    const posView = positive.root.find(
      (node) => node.type === View && node.props.testID === 'pos-badge',
    );
    expect(posView.props.accessibilityElementsHidden).toBeUndefined();
    expect(posView.props.className).toContain('rounded-md border-continuous bg-tag-green');

    const warning = render(
      <Badge icon={MockIcon} label="Rate limit" testID="warn-badge" tone="warning" />,
    );
    const warnView = warning.root.find(
      (node) => node.type === View && node.props.testID === 'warn-badge',
    );
    expect(warnView.props.className).toContain('rounded-md border-continuous bg-tag-amber');
    expect(warning.root.findByProps({ testID: 'badge-icon' }).props.className).toContain(
      'text-tag-amber-foreground',
    );
  });

  test('renders Icon, Status, Action, and Slot subcomponents with unified geometry', () => {
    const tree = render(
      <View>
        <Badge.Icon icon={MockIcon} testID="icon-badge" variant="filled" />
        <Badge.Status label="Verified" />
        <Badge.Action>New</Badge.Action>
        <Badge.Slot>
          <View testID="slot-child" />
        </Badge.Slot>
      </View>,
    );

    expect(
      tree.root.find((node) => node.type === View && node.props.testID === 'icon-badge').props
        .className,
    ).toContain('rounded-md border-continuous bg-tag-blue');
    expect(
      tree.root
        .findAllByType(View)
        .some(
          (node) =>
            typeof node.props.className === 'string' &&
            node.props.className.includes('rounded-full bg-success-subtle'),
        ),
    ).toBe(true);
    expect(
      tree.root
        .findAllByType(View)
        .some(
          (node) =>
            typeof node.props.className === 'string' &&
            node.props.className.includes('rounded-full bg-foreground'),
        ),
    ).toBe(true);
    expect(tree.root.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Verified',
      'New',
    ]);
    expect(tree.root.findByProps({ testID: 'slot-child' })).toBeDefined();
  });
});
