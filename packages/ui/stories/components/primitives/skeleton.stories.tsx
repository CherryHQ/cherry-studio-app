import { Skeleton } from '@cherrystudio/ui/components';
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

        <View className="flex-row items-center gap-3">
          <Skeleton className="size-11 rounded-full" />
          <View className="flex-1 gap-2">
            <Skeleton className="h-4 w-3/4 rounded-md" />
            <Skeleton className="h-3.5 w-1/2 rounded-md" />
          </View>
        </View>

        <Skeleton className="h-24 w-full rounded-2xl" />

        <View className="gap-2">
          <Text className="text-sm font-medium text-muted-foreground">Static (no animation)</Text>
          <Skeleton animation="none" className="h-11 w-full rounded-xl" />
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Skeleton',
  component: Skeleton,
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
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
} satisfies Meta<typeof Skeleton>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {};
