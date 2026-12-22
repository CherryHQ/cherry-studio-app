import { Button, type ButtonStatusValue } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

const states: readonly ButtonStatusValue[] = ['idle', 'pending', 'success', 'error'];

function StatusPreview({ theme }: { theme: 'light' | 'dark' }) {
  const [status, setStatus] = useState<ButtonStatusValue>('idle');

  const triggerCycle = () => {
    setStatus('pending');
    setTimeout(() => {
      setStatus('success');
    }, 900);
  };

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-4 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
        <Text className="font-semibold text-base text-foreground capitalize">{theme}</Text>
        <View className="items-start">
          <Button.Status
            labels={{
              error: 'Retry connection',
              idle: 'Test connection',
              pending: 'Checking...',
              success: 'Connected',
            }}
            onPress={triggerCycle}
            shape="pill"
            status={status}
          />
        </View>
        <View className="flex-row flex-wrap gap-2">
          {states.map((entry) => (
            <Button
              key={entry}
              onPress={() => setStatus(entry)}
              size="xs"
              variant={status === entry ? 'default' : 'secondary'}
            >
              {entry}
            </Button>
          ))}
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Button Status',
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
      <StatusPreview theme="light" />
      <StatusPreview theme="dark" />
    </View>
  ),
};
