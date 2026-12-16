import {
  Button,
  SlideToConfirm,
  type SlideToConfirmProps,
  type SlideToConfirmState,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

function InteractiveSlider({
  theme,
  tone = 'default',
}: {
  theme: 'light' | 'dark';
  tone?: SlideToConfirmProps['tone'];
}) {
  const [state, setState] = useState<SlideToConfirmState>('idle');

  const handleConfirm = () => {
    setState('pending');
    setTimeout(() => {
      setState(tone === 'destructive' ? 'error' : 'success');
    }, 900);
  };

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-3 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
        <Text className="font-semibold text-base text-foreground capitalize">
          {theme} · {tone}
        </Text>
        <SlideToConfirm
          confirmAccessibilityLabel={
            tone === 'destructive' ? 'Erase local cache' : 'Confirm deploy'
          }
          errorLabel="Slide to retry"
          label={tone === 'destructive' ? 'Slide to erase local cache' : 'Slide to confirm deploy'}
          onConfirm={handleConfirm}
          pendingLabel="Processing..."
          retryAccessibilityLabel={
            tone === 'destructive' ? 'Retry erasing local cache' : 'Retry confirming deploy'
          }
          state={state}
          successLabel="Confirmed"
          tone={tone}
        />
        <View className="flex-row gap-2">
          <Button onPress={() => setState('idle')} size="xs" variant="secondary">
            Idle
          </Button>
          <Button onPress={() => setState('pending')} size="xs" variant="secondary">
            Pending
          </Button>
          <Button onPress={() => setState('success')} size="xs" variant="secondary">
            Success
          </Button>
          <Button onPress={() => setState('error')} size="xs" variant="secondary">
            Error
          </Button>
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Slide To Confirm',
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
      <InteractiveSlider theme="light" />
      <InteractiveSlider theme="light" tone="destructive" />
      <InteractiveSlider theme="dark" />
      <InteractiveSlider theme="dark" tone="destructive" />
    </View>
  ),
};
