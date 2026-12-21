import { Button, RollingNumber } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

function RollingPreview({ theme }: { theme: 'light' | 'dark' }) {
  const [count, setCount] = useState(999);

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-4 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
        <Text className="font-semibold text-base text-foreground capitalize">{theme}</Text>
        <RollingNumber className="font-semibold text-3xl text-foreground" value={count} />
        <View className="flex-row flex-wrap gap-2">
          <Button onPress={() => setCount(9)} size="xs" variant="secondary">
            9
          </Button>
          <Button onPress={() => setCount(10)} size="xs" variant="secondary">
            10
          </Button>
          <Button onPress={() => setCount(999)} size="xs" variant="secondary">
            999
          </Button>
          <Button onPress={() => setCount(1000)} size="xs" variant="secondary">
            1,000
          </Button>
          <Button onPress={() => setCount((c) => c + 127)} size="xs" variant="default">
            +127
          </Button>
          <Button onPress={() => setCount((c) => c - 42)} size="xs" variant="secondary">
            -42
          </Button>
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Rolling Number',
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
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Interactive: Story = {
  render: () => (
    <View className="gap-4">
      <RollingPreview theme="light" />
      <RollingPreview theme="dark" />
    </View>
  ),
};
