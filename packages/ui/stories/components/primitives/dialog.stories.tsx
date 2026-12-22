import { Button, Dialog, Typography } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

const themes = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
] as const;

function ThemePreview({
  label,
  theme,
}: {
  label: string;
  theme: (typeof themes)[number]['value'];
}) {
  const [open, setOpen] = useState(false);

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-4 border border-border bg-background p-4">
        <Text className="text-lg font-semibold text-foreground">{label}</Text>
        <Button onPress={() => setOpen(true)} shape="pill" size="lg">
          Open dialog
        </Button>
        <Dialog onOpenChange={setOpen} open={open} title="Disconnect provider?">
          <Dialog.Body gap="compact">
            <Typography.Body tone="muted">
              Existing conversations keep their model history, while new turns will use your
              fallback provider.
            </Typography.Body>
          </Dialog.Body>
          <Dialog.Actions>
            <Button onPress={() => setOpen(false)} shape="pill" size="lg" variant="destructive">
              Disconnect
            </Button>
            <Button onPress={() => setOpen(false)} shape="pill" size="lg" variant="secondary">
              Cancel
            </Button>
          </Dialog.Actions>
        </Dialog>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Dialog',
  component: Dialog,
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
} satisfies Meta<typeof Dialog>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  args: {
    children: null,
    onOpenChange: () => undefined,
    open: false,
    title: 'Disconnect provider?',
  },
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
};
