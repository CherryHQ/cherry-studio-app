import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { BottomTabBar, type BottomTabBarItem } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

type DemoTab = 'chat' | 'agents' | 'library' | 'more';

const dockItems: readonly BottomTabBarItem<DemoTab>[] = [
  {
    accessibilityLabel: 'Chat',
    renderIcon: ({ isActive }) => (
      <SparklesIcon
        className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'}
      />
    ),
    value: 'chat',
  },
  {
    accessibilityLabel: 'Agents',
    renderIcon: ({ isActive }) => (
      <CopyIcon className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'} />
    ),
    value: 'agents',
  },
  {
    accessibilityLabel: 'Library',
    renderIcon: ({ isActive }) => (
      <ShareIcon className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'} />
    ),
    value: 'library',
  },
  {
    accessibilityLabel: 'More',
    renderIcon: ({ isActive }) => (
      <EllipsisIcon
        className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'}
      />
    ),
    value: 'more',
  },
];

function BottomTabBarPreview({ theme }: { theme: 'light' | 'dark' }) {
  const [value, setValue] = useState<DemoTab>('chat');

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-3 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
        <Text className="font-semibold text-base text-foreground capitalize">
          {theme} · active: {value}
        </Text>
        <View className="rounded-full border border-border bg-card py-1">
          <BottomTabBar
            accessibilityLabel="Bottom navigation demo"
            items={dockItems}
            onValueChange={setValue}
            value={value}
          />
        </View>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Bottom Tab Bar',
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
      <BottomTabBarPreview theme="light" />
      <BottomTabBarPreview theme="dark" />
    </View>
  ),
};
