import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  Button,
  type ButtonProps,
  type ButtonShape,
  type ButtonSize,
  type ButtonVariant,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { fn } from 'storybook/test';
import { ScopedTheme } from 'uniwind';

const themes = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
] as const;

const variants: ButtonVariant[] = ['default', 'secondary', 'ghost', 'link', 'destructive'];
const shapes: ButtonShape[] = ['rounded', 'pill'];
const sizes: ButtonSize[] = ['xs', 'sm', 'inline', 'default', 'lg'];

type ThemePreviewProps = {
  args: ButtonProps;
  label: string;
  theme: (typeof themes)[number]['value'];
};

function ThemePreview({ args, label, theme }: ThemePreviewProps) {
  return (
    <ScopedTheme theme={theme}>
      <View className="gap-4 border border-border bg-background p-4">
        <Text className="text-lg font-semibold text-foreground">{label}</Text>
        {variants.map((variant) => (
          <View className="items-start gap-3" key={variant}>
            <Text className="text-sm font-medium capitalize text-muted-foreground">{variant}</Text>
            <Button
              {...args}
              disabled={false}
              icon={<PlusIcon />}
              loading={false}
              variant={variant}
            >
              Label
            </Button>
            <Button
              {...args}
              accessibilityLabel={`Add (${variant})`}
              disabled={false}
              icon={<PlusIcon />}
              loading={false}
              variant={variant}
            >
              {null}
            </Button>
            <Button {...args} disabled loading={false} variant={variant}>
              Disabled
            </Button>
            <Button {...args} disabled={false} loading variant={variant}>
              Loading
            </Button>
          </View>
        ))}
        <Text className="text-lg font-semibold text-foreground">Sizes</Text>
        {sizes.map((size) => {
          const { shape: _shape, ...sizeArgs } = args;
          return (
            <View className="items-start gap-3" key={size}>
              <Text className="text-sm font-medium text-muted-foreground">{size}</Text>
              <Button
                {...sizeArgs}
                icon={<PlusIcon />}
                loading={false}
                size={size}
                variant="default"
              >
                Label
              </Button>
              <Button
                {...sizeArgs}
                accessibilityLabel={`Add (${size})`}
                icon={<PlusIcon />}
                loading={false}
                size={size}
                variant="default"
              >
                {null}
              </Button>
            </View>
          );
        })}
        <Text className="text-lg font-semibold text-foreground">Shapes</Text>
        {shapes.map((shape) => (
          <Button {...args} key={shape} shape={shape}>
            {shape}
          </Button>
        ))}
      </View>
    </ScopedTheme>
  );
}

function VariantTransitionPreview({ label, theme }: Omit<ThemePreviewProps, 'args'>) {
  const [isComplete, setIsComplete] = useState(false);

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-4 bg-background p-4">
        <Text className="text-lg font-semibold text-foreground">{label}</Text>
        <Text className="text-sm text-muted-foreground">
          Toggle repeatedly. The label must stay visible when the border is removed.
        </Text>
        <View className="flex-row flex-wrap items-center justify-center gap-3">
          <Button size="sm" variant={isComplete ? 'default' : 'secondary'}>
            {isComplete ? '完成' : '取消'}
          </Button>
        </View>
        <Button onPress={() => setIsComplete((value) => !value)} variant="link">
          Toggle completion
        </Button>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Button',
  component: Button,
  args: {
    children: 'Continue',
    disabled: false,
    loading: false,
    onPress: fn(),
    size: 'default',
    variant: 'default',
  },
  argTypes: {
    children: { control: 'text' },
    disabled: { control: 'boolean' },
    loading: { control: 'boolean' },
    shape: { control: 'select', options: shapes },
    size: { control: 'select', options: sizes },
    variant: { control: 'select', options: variants },
  },
  decorators: [
    (Story) => (
      <ScrollView
        className="flex-1"
        contentContainerClassName="flex-grow gap-4 p-4"
        contentInsetAdjustmentBehavior="automatic"
      >
        <Story />
      </ScrollView>
    ),
  ],
  render: (args) => <Button {...args} />,
} satisfies Meta<typeof Button>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TouchTargets: Story = {
  render: () => (
    <View className="items-start gap-6">
      <Button onPress={fn()} size="sm" touchTarget="control">
        Retry
      </Button>
      <Button accessibilityLabel="Add" icon={<PlusIcon />} onPress={fn()} touchTarget="control" />
      <Button onPress={fn()} size="inline" touchTarget="compact" variant="ghost">
        More details
      </Button>
    </View>
  ),
};

export const Playground: Story = {
  render: (args) => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview args={args} key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
};

// Reuse the same button instance, as the pairing screen does when pairing completes.
export const VariantTransition: Story = {
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <VariantTransitionPreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
};
