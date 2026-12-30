import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Badge } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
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
  return (
    <ScopedTheme theme={theme}>
      <View className="gap-5 border border-border bg-background p-4">
        <Text className="text-lg font-semibold text-foreground">{label}</Text>

        <View className="gap-2">
          <Text className="text-sm font-medium text-muted-foreground">Inline metadata</Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <Badge label="GPT-5.6" />
            <Badge label="Local" />
            <Badge label="Scheduled" tone="info" />
            <Badge label="Connected" tone="positive" />
            <Badge icon={TriangleAlertIcon} label="Rate limit" tone="warning" />
            <Badge label="Offline" tone="error" />
          </View>
          <View className="max-w-48">
            <Badge label="Truncated enterprise workspace environment label" truncate />
          </View>
        </View>

        <View className="gap-2">
          <Text className="text-sm font-medium text-muted-foreground">Status & Action</Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <Badge.Status label="Verified" />
            <Badge.Action>PRO</Badge.Action>
            <Badge.Icon icon={SparklesIcon} variant="filled" />
            <Badge.Icon icon={SparklesIcon} variant="muted" />
            <Badge.Icon icon={SparklesIcon} variant="plain" />
          </View>
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Badge',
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

export const Playground: Story = {
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
};
