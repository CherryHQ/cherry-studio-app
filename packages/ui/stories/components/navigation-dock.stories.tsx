import BotIcon from '@cherrystudio/app-icons/icons/bot';
import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import { NavigationDock, type NavigationDockItem } from '@cherrystudio/ui/components';
import { LAUNCHPAD_ICONS } from '@cherrystudio/ui/icons/launchpad';
import type { Meta, StoryObj } from '@storybook/react-native';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/NavigationDock' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const items: NavigationDockItem<string>[] = ['First', 'Second', 'Third'].map((value) => ({
  accessibilityLabel: value,
  value,
  renderIcon: ({ color, size }) => <BotIcon color={color} size={size} />,
}));
const dock = {
  atRoot: true,
  visible: true,
  value: 'First',
  onBoundsChange: fn(),
  onValueChange: fn(),
};

export const Drop: Story = {
  render: () => (
    <View className="h-64">
      <NavigationDock.Bottom
        {...dock}
        enabled
        items={items.map((item, index) => (index === 1 ? { ...item, state: 'insert' } : item))}
        drag={{ tray: 'accepted', status: { label: 'Release to pin' } }}
        onHeightChange={fn()}
      />
    </View>
  ),
};
export const Rail: Story = {
  render: () => (
    <View className="h-80">
      <NavigationDock.Rail {...dock} items={items} />
    </View>
  ),
};
export const Wide: Story = {
  render: () => (
    <View className="h-80">
      <NavigationDock.Wide items={items} value="First" onValueChange={fn()}>
        <NavigationDock.Action
          accessibilityLabel="Settings"
          icon={SettingsIcon}
          selected={false}
          onPress={fn()}
        />
      </NavigationDock.Wide>
    </View>
  ),
};
export const Actions: Story = {
  render: () => (
    <View className="h-64">
      <NavigationDock.Badge source={LAUNCHPAD_ICONS.drawings} />
      <NavigationDock.Menu
        target={{ id: 'second', x: 120, y: 150 }}
        closeLabel="Close"
        onClose={fn()}
        moveLeft={{ label: 'Move left', onPress: fn() }}
        unpin={{ label: 'Unpin', onPress: fn() }}
      />
    </View>
  ),
};
