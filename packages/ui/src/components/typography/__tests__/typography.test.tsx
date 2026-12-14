import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Typography } from '../typography';

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

describe('Typography', () => {
  let renderer: ReactTestRenderer;

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it.each([
    ['Body', 'text-base text-foreground'],
    ['Compact', 'text-sm text-foreground'],
    ['Heading', 'text-lg font-semibold text-foreground'],
    ['SubsectionTitle', 'text-xl font-semibold text-foreground'],
    ['Title', 'text-3xl font-semibold text-foreground'],
    ['Description', 'text-sm text-muted-foreground'],
    ['Caption', 'text-xs text-muted-foreground'],
    ['SectionTitle', 'text-2xl font-semibold text-foreground'],
  ] as const)('renders %s as one scalable text node', (role, className) => {
    const Role = Typography[role];
    act(() => {
      renderer = create(<Role>Content</Role>);
    });
    const text = renderer.root.findByType(Text);
    expect(text.parent).toBe(renderer.root);
    expect(text.props.className).toBe(className);
    expect(text.props.allowFontScaling).toBeUndefined();
    expect(text.props.maxFontSizeMultiplier).toBeUndefined();
    expect(text.props.numberOfLines).toBeUndefined();
  });

  it('keeps semantic modifiers off the native text props', () => {
    act(() => {
      renderer = create(
        <Typography.Caption
          align="right"
          emphasis="medium"
          fit="fixed"
          format="numeric"
          tone="error"
        >
          4.50
        </Typography.Caption>,
      );
    });
    const { props } = renderer.root.findByType(Text);
    expect(props.className).toBe('text-xs text-error font-medium tabular-nums text-right shrink-0');
    for (const key of ['align', 'emphasis', 'fit', 'format', 'tone']) {
      expect(props).not.toHaveProperty(key);
    }
  });

  it('merges caller styles while keeping native reading and selection options', () => {
    act(() => {
      renderer = create(
        <Typography.Description
          accessibilityLabel="Full description"
          accessibilityRole="text"
          allowFontScaling
          className="shrink text-foreground"
          ellipsizeMode="middle"
          maxFontSizeMultiplier={2}
          numberOfLines={2}
          selectable
        >
          Description
        </Typography.Description>,
      );
    });
    expect(renderer.root.findByType(Text).props).toMatchObject({
      accessibilityLabel: 'Full description',
      accessibilityRole: 'text',
      allowFontScaling: true,
      children: 'Description',
      className: 'text-sm shrink text-foreground',
      ellipsizeMode: 'middle',
      maxFontSizeMultiplier: 2,
      numberOfLines: 2,
      selectable: true,
    });
  });
});
