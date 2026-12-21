import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Avatar, AvatarMirror, AvatarNamePill } from '@cherrystudio/ui/components';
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
          <Text className="text-sm font-medium text-muted-foreground">Sizes & Fallback</Text>
          <View className="flex-row items-center gap-4">
            <Avatar accessibilityLabel="Small assistant" size={28}>
              <Avatar.Fallback>CS</Avatar.Fallback>
            </Avatar>
            <Avatar accessibilityLabel="Medium assistant" size={40}>
              <Avatar.Fallback>AI</Avatar.Fallback>
              <Avatar.Badge placement="bottom-end">
                <SparklesIcon className="size-3 text-primary" />
              </Avatar.Badge>
            </Avatar>
            <Avatar accessibilityLabel="Large rounded workspace" shape="rounded" size={56}>
              <Avatar.Fallback>WS</Avatar.Fallback>
            </Avatar>
          </View>
        </View>

        <View className="gap-3">
          <Text className="text-sm font-medium text-muted-foreground">Floating Name Pill</Text>
          <View className="items-center rounded-2xl bg-secondary p-4">
            <AvatarNamePill.Stack avatar={<AvatarMirror accessibilityLabel="Today" emoji="🧢" />}>
              <AvatarNamePill name="Today" />
            </AvatarNamePill.Stack>
          </View>
          <View className="flex-row flex-wrap items-center gap-3">
            <AvatarNamePill name="A" />
            <AvatarNamePill name="默认助手" />
            <AvatarNamePill name="Very Long Assistant Name That Ellipsizes Cleanly" />
          </View>
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Avatar',
  component: Avatar,
  args: {
    accessibilityLabel: 'Avatar preview',
    children: null,
    size: 40,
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
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
} satisfies Meta<typeof Avatar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {};
