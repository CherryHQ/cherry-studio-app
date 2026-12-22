import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TextField } from '../text-field';

describe('TextField', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('provides disabled, invalid, and required context state and renders children', () => {
    act(() => {
      renderer = create(
        <TextField disabled invalid required testID="field">
          <View testID="content" />
          <TextField.Label testID="label">API key</TextField.Label>
          <TextField.Description testID="description">Used to authenticate.</TextField.Description>
          <TextField.Error testID="error">API key is required.</TextField.Error>
        </TextField>,
      );
    });

    expect(
      renderer!.root.find((node) => node.type === View && node.props.testID === 'field').props
        .className,
    ).toBe('gap-1.5');
    expect(renderer!.root.findByProps({ testID: 'content' })).toBeDefined();

    const label = renderer!.root.find(
      (node) => node.type === Text && node.props.testID === 'label',
    );
    expect(label.props.className).toContain('text-foreground');
    expect(label.props.className).toContain('opacity-40');
    expect(renderer!.root.findAllByType(Text).some((node) => node.props.children === ' *')).toBe(
      true,
    );

    expect(
      renderer!.root.findAll((node) => node.type === Text && node.props.testID === 'description'),
    ).toHaveLength(0);
    const error = renderer!.root.find(
      (node) => node.type === Text && node.props.testID === 'error',
    );
    expect(error.props.accessibilityRole).toBe('alert');
    expect(error.props.className).toContain('text-error');
  });

  it('accepts a plain label without requiring a separate label slot', () => {
    act(() => {
      renderer = create(
        <TextField label="Limit">
          <View />
        </TextField>,
      );
    });

    const texts = renderer!.root.findAllByType(Text);
    expect(
      texts.some((node) =>
        Array.isArray(node.props.children)
          ? node.props.children.includes('Limit')
          : node.props.children === 'Limit',
      ),
    ).toBe(true);
  });

  it('shows description when valid and keeps label contrast defaults', () => {
    act(() => {
      renderer = create(
        <TextField>
          <TextField.Label testID="label">API key</TextField.Label>
          <TextField.Description testID="description">Used to authenticate.</TextField.Description>
          <TextField.Error testID="error">API key is required.</TextField.Error>
        </TextField>,
      );
    });

    expect(
      renderer!.root.find((node) => node.type === Text && node.props.testID === 'label').props
        .className,
    ).toBe('text-sm font-medium text-foreground');
    expect(
      renderer!.root.find((node) => node.type === Text && node.props.testID === 'description').props
        .className,
    ).toBe('text-xs text-muted-foreground');
    expect(
      renderer!.root.find((node) => node.type === Text && node.props.testID === 'error').props
        .accessibilityRole,
    ).toBe('alert');
  });
});
