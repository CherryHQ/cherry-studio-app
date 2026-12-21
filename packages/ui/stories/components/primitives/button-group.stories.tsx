import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { ButtonGroup, type ButtonGroupProps } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

const themes = ['light', 'dark'] as const;

const meta = {
  title: 'Components/Primitives/Button Group',
  component: ButtonGroup,
  args: {
    shape: 'pill',
    size: 'default',
  },
  argTypes: {
    shape: { control: 'select', options: ['pill', 'rounded'] },
    size: { control: 'select', options: ['sm', 'default', 'lg'] },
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
} satisfies Meta<ButtonGroupProps>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: (args) => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ScopedTheme key={theme} theme={theme}>
          <View className="gap-4 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
            <Text className="font-semibold text-base text-foreground capitalize">{theme}</Text>
            <ButtonGroup {...args} accessibilityLabel="Primary actions">
              <ButtonGroup.Item icon={<CopyIcon />} onPress={() => undefined}>
                Copy
              </ButtonGroup.Item>
              <ButtonGroup.Separator />
              <ButtonGroup.Item
                accessibilityLabel="Share"
                icon={<ShareIcon />}
                onPress={() => undefined}
              />
              <ButtonGroup.Separator />
              <ButtonGroup.Item
                accessibilityLabel="More"
                icon={<EllipsisIcon />}
                onPress={() => undefined}
              />
            </ButtonGroup>

            <ButtonGroup {...args} accessibilityLabel="States">
              <ButtonGroup.Item icon={<SparklesIcon />} loading onPress={() => undefined}>
                Running
              </ButtonGroup.Item>
              <ButtonGroup.Separator />
              <ButtonGroup.Item disabled icon={<CheckIcon />} onPress={() => undefined}>
                Locked
              </ButtonGroup.Item>
            </ButtonGroup>
          </View>
        </ScopedTheme>
      ))}
    </View>
  ),
};
